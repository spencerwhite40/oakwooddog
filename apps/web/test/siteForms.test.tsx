import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { formatCents } from '@opc/core'
import { clearDevOutbox, devOutbox } from '@/lib/mail'
import { db } from '@/lib/db'
import { resetEnv } from '@/lib/env'
import { clearConfigCache, getConfig } from '@/lib/config'
import { contactAction, meetGreetAction } from '@/server/actions'
import { FormResult } from '@/components/site/FormKit'

const form = (o: Record<string, string>) => {
  const fd = new FormData()
  for (const [k, v] of Object.entries(o)) fd.set(k, v)
  return fd
}
const idle = { status: 'idle' } as const
const meet = (email: string, address: string) => ({
  name: 'Area Test',
  email,
  phone: '937-555-0123',
  address,
  dogCount: '1',
  dogsText: 'One calm lab',
  preferredTimes: 'Saturday mornings',
})

/** Geocoding answers with these coordinates (a fake Mapbox response; no network). */
function geocodeTo(lng: number, lat: number) {
  process.env.MAPBOX_TOKEN = 'test-token'
  resetEnv()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ features: [{ geometry: { coordinates: [lng, lat] }, properties: { full_address: 'Somewhere, OH' } }] }), { status: 200 })),
  )
}

beforeEach(() => clearDevOutbox())
afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.MAPBOX_TOKEN
  resetEnv()
})

describe('meet-and-greet form result (WP-1.4)', () => {
  it('a home outside Oakwood gets a polite no, with the answers kept', async () => {
    const r = await meetGreetAction(idle, form(meet('far@example.test', '100 Far Away Rd, Centerville OH')))
    expect(r.status).toBe('error')
    if (r.status !== 'error') return
    expect(r.message).toMatch(/City of Oakwood only/)
    expect(r.fields.address).toBeTruthy()
    expect(r.values.address).toBe('100 Far Away Rd, Centerville OH')
    expect((await db().query(`select count(*)::int n from public.meet_greet_requests where email = 'far@example.test'`)).rows[0].n).toBe(0)
  })

  it('an Oakwood home says so, and is saved in the city list spelling', async () => {
    const r = await meetGreetAction(idle, form(meet('near@example.test', '112 far hills avenue, dayton oh')))
    expect(r.status === 'done' && r.body).toContain('in Oakwood')
    const row = (await db().query(`select address, in_service_area, lat from public.meet_greet_requests where email = 'near@example.test'`)).rows[0]
    expect(row).toEqual({ address: '112 Far Hills Ave, Oakwood, OH 45409', in_service_area: true, lat: 39.731423 })
  })

  it('with Oakwood-only off, a far address gets the out-of-area fee stated, never a rejection', async () => {
    await db().query(
      `insert into public.config (key, value) values ('service', '{"centerLat":null,"centerLng":null,"oakwoodRadiusMiles":1.5,"oakwoodOnly":false}')
       on conflict (key) do update set value = excluded.value`,
    )
    clearConfigCache()
    try {
      geocodeTo(-84.1594, 39.6284) // Centerville, several miles out
      const cfg = await getConfig()
      const r = await meetGreetAction(idle, form(meet('far2@example.test', '100 Far Away Rd, Centerville OH')))
      expect(r.status).toBe('done')
      if (r.status !== 'done') return
      const fee = formatCents(cfg.surcharges.outOfAreaCents)
      expect(r.body).toContain(`${fee} out-of-area fee`)
      expect(r.body).not.toMatch(/can't|cannot|sorry|not served/i)
      const html = renderToStaticMarkup(<FormResult state={r} />)
      expect(html).toContain(fee)
      const row = (await db().query(`select in_service_area from public.meet_greet_requests where email = 'far2@example.test'`)).rows[0]
      expect(row.in_service_area).toBe(false)
    } finally {
      await db().query(`delete from public.config where key = 'service'`)
      clearConfigCache()
    }
  })

  it('keeps every answer on a validation error', async () => {
    const bad = { ...meet('not-an-email', '1 Oakwood Ave'), email: 'not-an-email' }
    const r = await meetGreetAction(idle, form(bad))
    expect(r.status).toBe('error')
    if (r.status !== 'error') return
    expect(r.fields.email).toBeTruthy()
    expect(r.values).toMatchObject({ name: bad.name, address: bad.address, dogsText: bad.dogsText, preferredTimes: bad.preferredTimes })
  })
})

describe('contact form (M-11, G4)', () => {
  it('creates a support ticket with the message and emails admin', async () => {
    const r = await contactAction(idle, form({ name: 'Pat Contact', email: 'pat@example.test', topic: 'billing', message: 'Question about my plan.\nThanks' }))
    expect(r.status).toBe('done')
    const t = (await db().query(`select id, topic, subject, status, role from public.support_tickets where email = 'pat@example.test'`)).rows
    expect(t).toHaveLength(1)
    expect(t[0]).toMatchObject({ topic: 'billing', subject: 'Question about my plan.', status: 'open', role: 'guest' })
    const m = (await db().query(`select sender, body from public.support_messages where ticket_id = $1`, [t[0].id])).rows
    expect(m).toEqual([{ sender: 'user', body: 'Question about my plan.\nThanks' }])
    expect(devOutbox().map((x) => x.to)).toEqual(['admin@example.test', 'pat@example.test'])
  })

  it('shows field errors and keeps input', async () => {
    const r = await contactAction(idle, form({ name: 'Pat', email: 'pat2@example.test', topic: '', message: 'Hello' }))
    expect(r.status).toBe('error')
    if (r.status !== 'error') return
    expect(r.fields.topic).toBe('Choose a topic')
    expect(r.values.message).toBe('Hello')
    expect(devOutbox()).toHaveLength(0)
  })

  it('drops honeypot submissions silently', async () => {
    const r = await contactAction(idle, form({ name: 'Bot', email: 'bot2@example.test', topic: 'other', message: 'spam', website: 'http://x' }))
    expect(r.status).toBe('done')
    expect((await db().query(`select count(*)::int n from public.support_tickets where email = 'bot2@example.test'`)).rows[0].n).toBe(0)
  })
})
