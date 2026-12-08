import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('node:dns/promises', () => ({
  lookup: async (host: string) => (host === 'private.example.com' ? [{ address: '10.0.0.5', family: 4 }] : [{ address: '93.184.216.34', family: 4 }]),
}))

const { at, claimAs, dayFromToday, newOwner, newWalker, q, shiftAt } = await import('./ops.fixtures')
const { withService } = await import('@/lib/db')
const cal = await import('@/server/calendar')
const { loadGuardContext } = await import('@/server/booking')
const { loadDayRoute } = await import('@/server/dayRoute')
const { setHomeBase, loadHomeBase } = await import('@/server/homeBase')
const { getConfig } = await import('@/lib/config')
const { GET: feedRoute } = await import('@/app/api/cal/[token]/route')

const ICS = (start: string, end: string) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:dentist@test', `DTSTART:${start}`, `DTEND:${end}`, 'SUMMARY:Dentist', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
const fakeFetch = (body: string, status = 200) => (async () => new Response(body, { status })) as unknown as typeof fetch
const icsTime = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

let walker: string
let owner: Awaited<ReturnType<typeof newOwner>>
let shiftA: string
let shiftB: string
const day = dayFromToday(5)

beforeAll(async () => {
  walker = await newWalker({ first: 'Robin' })
  owner = await newOwner('45419', 'Olive')
  shiftA = await shiftAt(owner.hh, owner.dog, at(day, '09:00'))
  shiftB = await shiftAt(owner.hh, owner.dog, at(day, '11:00'))
  await claimAs(walker, shiftA)
  await claimAs(walker, shiftB)
})

describe('calendar feeds', () => {
  it('gives each account one private token until it is rotated', async () => {
    const t1 = await cal.feedToken(owner.owner)
    expect(await cal.feedToken(owner.owner)).toBe(t1)
    expect(t1.length).toBeGreaterThanOrEqual(30)
    const links = cal.feedLinks(t1)
    expect(links.webcal.startsWith('webcal://')).toBe(true)
    expect(links.https.endsWith(`/api/cal/${t1}.ics`)).toBe(true)
    expect(new URL(links.google).searchParams.get('cid')).toBe(links.webcal)
  })

  it("an owner's feed has their visits, without door details", async () => {
    const ics = (await cal.feedIcs(await cal.feedToken(owner.owner)))!
    expect(ics).toContain(`UID:${shiftA}@oakwoodpetcare`)
    expect(ics).toContain('SUMMARY:30-minute walk: Biscuit')
    expect(ics).toContain('Your walker: Robin')
    expect(ics).not.toMatch(/lockbox|code/i)
  })

  it("a walker's feed has the address, a reminder, and a link to the visit", async () => {
    const ics = (await cal.feedIcs(await cal.feedToken(walker)))!.replace(/\r\n /g, '')
    expect(ics).toContain(`UID:${shiftB}@oakwoodpetcare`)
    expect(ics).toContain('LOCATION:1 Oak Ave\\, Oakwood\\, 45419')
    expect(ics).toContain('TRIGGER:-PT30M')
    expect(ics).toContain(`/walker/shifts/${shiftA}`)
  })

  it('serves the feed over HTTP and 404s an unknown or rotated token', async () => {
    const old = await cal.feedToken(walker)
    const res = await feedRoute(new Request('http://x/api/cal/x'), { params: Promise.resolve({ token: `${old}.ics` }) })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/calendar')
    const fresh = await cal.rotateFeedToken(walker)
    expect(fresh).not.toBe(old)
    expect(await cal.feedIcs(old)).toBeNull()
    expect((await feedRoute(new Request('http://x'), { params: Promise.resolve({ token: 'nope' }) })).status).toBe(404)
  })

  it('a single visit downloads as an .ics only for someone who can see it', async () => {
    expect(await cal.visitIcs(owner.owner, 'owner', shiftA)).toContain('BEGIN:VEVENT')
    const other = await newOwner('45419', 'Ned')
    expect(await cal.visitIcs(other.owner, 'owner', shiftA)).toBeNull()
  })
})

describe('busy calendars', () => {
  it('refuses addresses that are not public https calendars', async () => {
    for (const u of ['http://calendar.example.com/a.ics', 'https://localhost/a.ics', 'https://10.1.2.3/a.ics', 'https://private.example.com/a.ics', 'not a url']) {
      expect((await cal.checkCalendarUrl(u)).ok, u).toBe(false)
    }
    const ok = await cal.checkCalendarUrl('webcal://calendar.example.com/basic.ics')
    expect(ok.ok && ok.url.protocol).toBe('https:')
  })

  it('imports busy times, and the booking guard treats them as taken', async () => {
    const busyStart = at(day, '14:00')
    const busyEnd = at(day, '15:00')
    const r = await cal.addExternalCalendar(walker, 'https://calendar.example.com/basic.ics', 'Personal', { fetcher: fakeFetch(ICS(icsTime(busyStart), icsTime(busyEnd))) })
    expect(r).toEqual({ ok: true, events: 1 })
    const list = await cal.listExternalCalendars(walker)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ label: 'Personal', host: 'calendar.example.com', eventCount: 1, lastError: null })
    expect(JSON.stringify(list)).not.toContain('Dentist')

    const ctx = await withService((c) => loadGuardContext(c, at(day, '00:00'), at(day, '23:00')))
    const me = ctx.walkers.find((w) => w.id === walker)!
    expect(me.claimed.some((iv) => iv.start.getTime() === busyStart.getTime() && iv.end.getTime() === busyEnd.getTime())).toBe(true)
  })

  it('keeps the last good busy times when a refresh fails', async () => {
    const r = await cal.syncExternalCalendars(new Date(), fakeFetch('gone', 404))
    expect(r.failed).toBeGreaterThanOrEqual(1)
    const [c] = await cal.listExternalCalendars(walker)
    expect(c!.lastError).toMatch(/no longer works/)
    expect((await q(`select count(*)::int n from public.external_busy where walker_id = $1`, [walker]))[0].n).toBe(1)
  })

  it('rejects a page that is not a calendar', async () => {
    const r = await cal.addExternalCalendar(walker, 'https://calendar.example.com/other.ics', 'x', { fetcher: fakeFetch('<html></html>') })
    expect(r.ok).toBe(false)
  })

  it('removes a calendar and its busy times', async () => {
    const [c] = await cal.listExternalCalendars(walker)
    expect(await cal.removeExternalCalendar(walker, c!.id)).toBe(true)
    expect((await q(`select count(*)::int n from public.external_busy where walker_id = $1`, [walker]))[0].n).toBe(0)
  })
})

describe('home base and the day route', () => {
  it('sets a home base from a location and refuses one far from Oakwood', async () => {
    const cfg = await getConfig()
    expect(await setHomeBase(walker, { lat: 39.73, lng: -84.18 }, cfg)).toMatchObject({ ok: true })
    expect((await loadHomeBase(walker)).home).toEqual({ lat: 39.73, lng: -84.18 })
    expect(await setHomeBase(walker, { lat: 41.5, lng: -81.7 }, cfg)).toMatchObject({ ok: false })
    expect(await setHomeBase(walker, { address: '1 Oak Ave' }, cfg)).toMatchObject({ ok: false }) // no geocoder in tests
  })

  it("plans the walker's day with drive times and a Maps link", async () => {
    const r = await loadDayRoute(walker, day)
    expect(r.visits.map((v) => v.id)).toEqual([shiftA, shiftB])
    expect(r.plan.legs).toHaveLength(2)
    expect(r.plan.legs[0]!.from).toBe('home')
    expect(r.plan.legs[1]!.mode).toBe('same') // both visits are at the same house
    expect(r.plan.lateCount).toBe(0)
    expect(r.plan.returnLeg).not.toBeNull()
    expect(r.source).toBe('estimate')
    expect(r.mapsUrl).toContain('google.com/maps/dir')
    expect(r.visits[0]).toMatchObject({ address: '1 Oak Ave, Oakwood', ownerName: 'Olive', dogNames: ['Biscuit'] })
  })

  it('is empty on a day with nothing booked', async () => {
    const r = await loadDayRoute(walker, dayFromToday(9))
    expect(r.visits).toEqual([])
    expect(r.plan.totalDriveMin).toBe(0)
  })
})
