import 'server-only'
import { randomBytes } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { buildIcs, mergeBusy, parseBusy, type BusyBlock, type IcsEvent } from '@opc/core'
import { withService, type Tx } from '@/lib/db'
import { env } from '@/lib/env'

/**
 * Calendar sync, both ways.
 *
 * Out: every account has a private feed URL (webcal://…/api/cal/<token>.ics). Google Calendar, Apple
 * Calendar, Outlook and the rest subscribe to it and refresh on their own; visits appear, move and
 * disappear as they change here. Owners get their household's visits; walkers get the visits they hold;
 * the business owner also gets walks still waiting for a walker. No door codes or lockbox details ever.
 *
 * In: a walker pastes their own calendar's private iCal address. Its events become busy blocks the
 * booking guard respects, refreshed every 15 minutes, so a dentist appointment never gets booked over.
 */

const TZ = 'America/New_York'
const SERVICE: Record<string, string> = { walk30: '30-minute walk', walk60: '60-minute walk', checkin15: '15-minute check-in', dropin30: 'Drop-in visit', overnight: 'Overnight stay' }
const siteUrl = () => (env().SITE_URL ?? 'http://localhost:3000').replace(/\/$/, '')

// ---------- feed tokens ----------

const newToken = () => randomBytes(24).toString('base64url')

export async function feedToken(userId: string): Promise<string> {
  return withService(async (c) => {
    const r = await c.query(
      `insert into public.calendar_feeds (user_id, token) values ($1, $2)
       on conflict (user_id) do update set token = public.calendar_feeds.token returning token`,
      [userId, newToken()],
    )
    return r.rows[0].token as string
  })
}

export async function rotateFeedToken(userId: string): Promise<string> {
  return withService(async (c) => {
    const r = await c.query(
      `insert into public.calendar_feeds (user_id, token) values ($1, $2)
       on conflict (user_id) do update set token = excluded.token, rotated_at = now() returning token`,
      [userId, newToken()],
    )
    return r.rows[0].token as string
  })
}

export type FeedLinks = { https: string; webcal: string; google: string; outlook: string }

export function feedLinks(token: string): FeedLinks {
  const https = `${siteUrl()}/api/cal/${token}.ics`
  const webcal = https.replace(/^https?:/, 'webcal:')
  return {
    https,
    webcal,
    google: `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`,
    outlook: `https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(https)}&name=${encodeURIComponent('Oakwood Pet Care')}`,
  }
}

// ---------- the feed ----------

type FeedRow = {
  id: string
  scheduled_start: string
  duration_min: number
  state: string
  version: number
  updated_at: string | null
  code: string
  name: string
  dog_names: string[]
  walker_name: string | null
  owner_name: string | null
  address: string | null
  lat: number | null
  lng: number | null
}

const FEED_SELECT = `
  select s.id, s.scheduled_start, s.duration_min, s.state, s.version, coalesce(s.cancelled_at, s.claimed_at) as updated_at, sv.code, sv.name,
         (select coalesce(array_agg(d.name order by d.name), '{}') from public.dogs d where d.id = any (s.dog_ids)) as dog_names,
         wp.first_name as walker_name, op.first_name as owner_name,
         concat_ws(', ', nullif(h.address1, ''), nullif(h.address2, ''), nullif(h.city, ''), nullif(h.zip, '')) as address, h.lat, h.lng
    from public.shifts s
    join public.services sv on sv.id = s.service_id
    join public.households h on h.id = s.household_id
    left join public.profiles wp on wp.id = s.walker_id
    left join public.profiles op on op.id = h.owner_id`

/** Visits from 30 days back (so history stays) to 120 days ahead. Recently cancelled ones go out as CANCELLED. */
async function feedRows(c: Tx, userId: string, role: string): Promise<{ rows: FeedRow[]; kind: 'owner' | 'walker' | 'admin' }> {
  const window = `s.scheduled_start > now() - interval '30 days' and s.scheduled_start < now() + interval '120 days'`
  if (role === 'owner') {
    const rows = (await c.query(`${FEED_SELECT} where h.owner_id = $1 and ${window} order by s.scheduled_start`, [userId])).rows
    return { rows, kind: 'owner' }
  }
  const admin = role === 'admin'
  const rows = (
    await c.query(
      `${FEED_SELECT} where (s.walker_id = $1 or ($2 and s.state = 'open' and s.walker_id is null))
          and (s.state <> 'cancelled' or s.walker_id = $1) and ${window} order by s.scheduled_start`,
      [userId, admin],
    )
  ).rows
  return { rows, kind: admin ? 'admin' : 'walker' }
}

function toEvent(r: FeedRow, kind: 'owner' | 'walker' | 'admin', host: string): IcsEvent {
  const start = new Date(r.scheduled_start)
  const end = new Date(start.getTime() + r.duration_min * 60_000)
  const service = SERVICE[r.code] ?? r.name
  const dogs = r.dog_names.join(' and ')
  const cancelled = r.state === 'cancelled' || r.state === 'no_show'
  const base = { uid: `${r.id}@oakwoodpetcare`, start, end, sequence: Math.max(0, (r.version ?? 1) - 1) + (cancelled ? 1 : 0), updated: r.updated_at ? new Date(r.updated_at) : undefined }
  if (kind === 'owner') {
    return {
      ...base,
      summary: `${service}${dogs ? `: ${dogs}` : ''}`,
      description: [
        r.walker_name ? `Your walker: ${r.walker_name}` : r.state === 'open' ? 'We are confirming your walker.' : null,
        `Change or cancel: ${host}/app/walks/${r.id}`,
      ]
        .filter(Boolean)
        .join('\n'),
      status: cancelled ? 'CANCELLED' : 'CONFIRMED',
      alarmMin: undefined,
    }
  }
  const open = r.state === 'open'
  return {
    ...base,
    summary: `${open ? 'Needs a walker: ' : ''}${service}${dogs ? ` with ${dogs}` : ''}${r.owner_name ? ` (${r.owner_name})` : ''}`,
    location: r.address ?? undefined,
    geo: r.lat != null && r.lng != null ? { lat: Number(r.lat), lng: Number(r.lng) } : undefined,
    description: [`Open the visit: ${host}${open ? '/admin/schedule' : `/walker/shifts/${r.id}`}`, 'Entry details are in the app, never in your calendar.'].join('\n'),
    status: cancelled ? 'CANCELLED' : open ? 'TENTATIVE' : 'CONFIRMED',
    alarmMin: open || cancelled ? undefined : 30,
  }
}

/** The iCalendar text for a feed token, or null when the token is unknown. */
export async function feedIcs(token: string, now = new Date()): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null
  return withService(async (c) => {
    const f = (
      await c.query(
        `update public.calendar_feeds f set last_fetched_at = now() from public.profiles p
          where f.token = $1 and p.id = f.user_id and p.deleted_at is null returning f.user_id, p.role`,
        [token],
      )
    ).rows[0]
    if (!f) return null
    const { rows, kind } = await feedRows(c, f.user_id, f.role)
    const host = siteUrl()
    return buildIcs({
      name: kind === 'owner' ? 'Oakwood Pet Care visits' : 'Oakwood Pet Care schedule',
      description: kind === 'owner' ? 'Your dog walks and pet sitting visits' : 'The visits you hold',
      events: rows.map((r) => toEvent(r, kind, host)),
      now,
    })
  })
}

/** A single visit as an .ics download, for the people who want one event and not a subscription. */
export async function visitIcs(userId: string, role: string, shiftId: string): Promise<string | null> {
  return withService(async (c) => {
    const { rows, kind } = await feedRows(c, userId, role)
    const r = rows.find((x) => x.id === shiftId)
    if (!r) return null
    return buildIcs({ name: 'Oakwood Pet Care', events: [toEvent(r, kind, siteUrl())] })
  })
}

// ---------- importing a busy calendar ----------

export const MAX_EXTERNAL_CALENDARS = 3
const MAX_BYTES = 3_000_000
const LOOKAHEAD_DAYS = 70

export type CalendarError = { ok: false; message: string }

/** webcal:// and http(s):// iCal addresses only, to a public host. Stops the server being pointed at itself. */
export async function checkCalendarUrl(raw: string): Promise<{ ok: true; url: URL } | CalendarError> {
  let url: URL
  try {
    url = new URL(raw.trim().replace(/^webcals?:\/\//i, 'https://'))
  } catch {
    return { ok: false, message: 'That does not look like a calendar address. It usually starts with https:// or webcal://.' }
  }
  if (url.protocol !== 'https:') return { ok: false, message: 'Use the https:// (or webcal://) address of your calendar.' }
  if (url.username || url.password || (url.port && url.port !== '443')) return { ok: false, message: 'That calendar address is not supported.' }
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.')) return { ok: false, message: 'That calendar address is not supported.' }
  try {
    const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true })
    if (!addrs.length || addrs.some((a) => privateAddress(a.address))) return { ok: false, message: 'That calendar address is not supported.' }
  } catch {
    return { ok: false, message: 'We could not reach that calendar. Check the address.' }
  }
  return { ok: true, url }
}

export function privateAddress(ip: string): boolean {
  if (ip.includes(':')) {
    const v = ip.toLowerCase()
    if (v.startsWith('::ffff:')) return privateAddress(v.slice(7))
    return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80')
  }
  const [a, b] = ip.split('.').map(Number) as [number, number]
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
}

async function fetchCalendar(url: URL, fetcher: typeof fetch): Promise<string> {
  const res = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { accept: 'text/calendar, text/plain;q=0.5' } })
  if (!res.ok) throw new Error(res.status === 404 || res.status === 401 || res.status === 403 ? 'The calendar address no longer works. Copy it again from your calendar app.' : `The calendar would not load (error ${res.status}).`)
  const len = Number(res.headers.get('content-length') ?? 0)
  if (len > MAX_BYTES) throw new Error('That calendar is too big to read.')
  const text = await res.text()
  if (text.length > MAX_BYTES) throw new Error('That calendar is too big to read.')
  if (!text.includes('BEGIN:VCALENDAR')) throw new Error('That address is not a calendar file. Use the iCal (.ics) address.')
  return text
}

async function storeBusy(c: Tx, calendarId: string, walkerId: string, blocks: BusyBlock[]) {
  await c.query(`delete from public.external_busy where calendar_id = $1`, [calendarId])
  if (blocks.length) {
    await c.query(
      `insert into public.external_busy (calendar_id, walker_id, starts_at, ends_at)
       select $1, $2, x.s, x.e from unnest($3::timestamptz[], $4::timestamptz[]) as x(s, e)`,
      [calendarId, walkerId, blocks.map((b) => b.start), blocks.map((b) => b.end)],
    )
  }
}

function readBusy(text: string, now: Date): BusyBlock[] {
  return mergeBusy(parseBusy(text, { from: new Date(now.getTime() - 86_400_000), to: new Date(now.getTime() + LOOKAHEAD_DAYS * 86_400_000), tz: TZ }))
}

export async function addExternalCalendar(walkerId: string, rawUrl: string, label: string, opts: { fetcher?: typeof fetch; now?: Date } = {}): Promise<{ ok: true; events: number } | CalendarError> {
  const now = opts.now ?? new Date()
  const checked = await checkCalendarUrl(rawUrl)
  if (!checked.ok) return checked
  const count = await withService(async (c) => (await c.query(`select count(*)::int n from public.external_calendars where walker_id = $1`, [walkerId])).rows[0].n as number)
  if (count >= MAX_EXTERNAL_CALENDARS) return { ok: false, message: `You can connect up to ${MAX_EXTERNAL_CALENDARS} calendars. Remove one first.` }
  let blocks: BusyBlock[]
  try {
    blocks = readBusy(await fetchCalendar(checked.url, opts.fetcher ?? fetch), now)
  } catch (e) {
    return { ok: false, message: (e as Error).message.startsWith('The') || (e as Error).message.startsWith('That') ? (e as Error).message : 'We could not load that calendar. Check the address.' }
  }
  await withService(async (c) => {
    const id = (
      await c.query(
        `insert into public.external_calendars (walker_id, label, url, last_synced_at, event_count) values ($1, $2, $3, $4, $5) returning id`,
        [walkerId, label.trim().slice(0, 60) || 'My calendar', checked.url.toString(), now, blocks.length],
      )
    ).rows[0].id
    await storeBusy(c, id, walkerId, blocks)
  })
  return { ok: true, events: blocks.length }
}

export async function removeExternalCalendar(walkerId: string, id: string): Promise<boolean> {
  return withService(async (c) => ((await c.query(`delete from public.external_calendars where id = $1 and walker_id = $2`, [id, walkerId])).rowCount ?? 0) > 0)
}

export type ExternalCalendarView = { id: string; label: string; host: string; lastSyncedAt: Date | null; lastError: string | null; eventCount: number; nextBusy: BusyBlock[] }

export async function listExternalCalendars(walkerId: string, now = new Date()): Promise<ExternalCalendarView[]> {
  return withService(async (c) => {
    const cals = (await c.query(`select id, label, url, last_synced_at, last_error, event_count from public.external_calendars where walker_id = $1 order by created_at`, [walkerId])).rows
    const busy = (
      await c.query(
        `select calendar_id, starts_at, ends_at from public.external_busy where walker_id = $1 and ends_at > $2 order by starts_at limit 200`,
        [walkerId, now],
      )
    ).rows
    return cals.map((x) => ({
      id: x.id,
      label: x.label,
      host: (() => {
        try {
          return new URL(x.url).hostname
        } catch {
          return 'calendar'
        }
      })(),
      lastSyncedAt: x.last_synced_at ? new Date(x.last_synced_at) : null,
      lastError: x.last_error,
      eventCount: x.event_count,
      nextBusy: busy.filter((b) => b.calendar_id === x.id).slice(0, 5).map((b) => ({ start: new Date(b.starts_at), end: new Date(b.ends_at) })),
    }))
  })
}

/** Cron, every 15 minutes: refresh every connected calendar. A failure keeps the last good busy times. */
export async function syncExternalCalendars(now = new Date(), fetcher: typeof fetch = fetch): Promise<{ synced: number; failed: number }> {
  const cals = await withService(async (c) => (await c.query(`select id, walker_id, url from public.external_calendars order by last_synced_at nulls first limit 200`)).rows)
  let synced = 0
  let failed = 0
  for (const cal of cals) {
    try {
      const checked = await checkCalendarUrl(cal.url)
      if (!checked.ok) throw new Error(checked.message)
      const blocks = readBusy(await fetchCalendar(checked.url, fetcher), now)
      await withService(async (c) => {
        await storeBusy(c, cal.id, cal.walker_id, blocks)
        await c.query(`update public.external_calendars set last_synced_at = $2, last_error = null, event_count = $3 where id = $1`, [cal.id, now, blocks.length])
      })
      synced++
    } catch (e) {
      failed++
      await withService((c) => c.query(`update public.external_calendars set last_error = $2 where id = $1`, [cal.id, (e as Error).message.slice(0, 300)]))
    }
  }
  return { synced, failed }
}

/** Busy blocks per walker in a time range, for the booking guard. */
export async function readExternalBusy(c: Tx, walkerIds: string[], from: Date, to: Date): Promise<Record<string, BusyBlock[]>> {
  const out: Record<string, BusyBlock[]> = {}
  if (!walkerIds.length) return out
  const rows = (
    await c.query(`select walker_id, starts_at, ends_at from public.external_busy where walker_id = any ($1::uuid[]) and ends_at > $2 and starts_at < $3`, [walkerIds, from, to])
  ).rows
  for (const r of rows) (out[r.walker_id] ??= []).push({ start: new Date(r.starts_at), end: new Date(r.ends_at) })
  return out
}
