import { beforeEach, describe, expect, it } from 'vitest'
import { clearDevOutbox, devOutbox } from '@/lib/mail'
import { db } from '@/lib/db'
import { submitMeetGreet, submitWalkerInterest } from '@/server/publicForms'

const form = (o: Record<string, string>) => {
  const fd = new FormData()
  for (const [k, v] of Object.entries(o)) fd.set(k, v)
  return fd
}
const good = {
  name: 'Test Person',
  email: 'person@example.test',
  phone: '937-555-0100',
  address: '112 Far Hills Ave, Oakwood, OH 45419',
  dogCount: '1',
  dogsText: 'One friendly beagle',
  preferredTimes: 'Weekday mornings',
}

beforeEach(() => clearDevOutbox())

describe('meet-and-greet request (WP-1.4)', () => {
  it('stores the request and sends two emails', async () => {
    const r = await submitMeetGreet(form(good), '10.0.0.1')
    expect(r.status).toBe('done')
    const rows = (await db().query(`select name, dog_count from public.meet_greet_requests where email = $1`, [good.email])).rows
    expect(rows).toEqual([{ name: 'Test Person', dog_count: 1 }])
    expect(devOutbox().map((m) => m.to)).toEqual([good.email, 'admin@example.test'])
  })

  it('shows field errors for bad input', async () => {
    const r = await submitMeetGreet(form({ ...good, email: 'nope', phone: '12', dogsText: '' }), '10.0.0.2')
    expect(r.status).toBe('error')
    if (r.status !== 'error') return
    expect(Object.keys(r.fields).sort()).toEqual(['dogsText', 'email', 'phone'])
    expect(r.values.name).toBe('Test Person')
    expect(devOutbox()).toHaveLength(0)
  })

  it('drops honeypot submissions silently', async () => {
    const r = await submitMeetGreet(form({ ...good, email: 'bot@example.test', website: 'http://spam' }), '10.0.0.3')
    expect(r.status).toBe('done')
    expect((await db().query(`select count(*)::int n from public.meet_greet_requests where email = 'bot@example.test'`)).rows[0].n).toBe(0)
    expect(devOutbox()).toHaveLength(0)
  })

  it('allows 5 per hour per IP', async () => {
    const results = []
    for (let i = 0; i < 6; i++) results.push((await submitMeetGreet(form({ ...good, email: `rl${i}@example.test` }), '10.0.0.9')).status)
    expect(results).toEqual(['done', 'done', 'done', 'done', 'done', 'error'])
  })
})

describe('walker interest (WP-1.5)', () => {
  it('stores the interest and alerts admin; unlocated addresses are not flagged as residents', async () => {
    const r = await submitWalkerInterest(form({ name: 'Test Walker', email: 'w@example.test', phone: '9375550101', address: '1 Main St, Dayton OH', notes: 'Free mornings' }), '10.0.1.1')
    expect(r.status).toBe('done')
    expect((await db().query(`select is_oakwood_resident from public.walker_interest where email = 'w@example.test'`)).rows).toEqual([{ is_oakwood_resident: false }])
    expect(devOutbox()).toHaveLength(1)
  })
})
