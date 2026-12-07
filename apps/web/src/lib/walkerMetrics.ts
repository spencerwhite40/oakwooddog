import 'server-only'
import type { Config } from '@opc/config'
import { addLocalDays, localDate, scorecardFlags, weekStartMonday, type Flag, type ScorecardInputs } from '@opc/core'
import { rpc, withService, withUser, type Tx } from './db'

/**
 * WP-6.4 walker metrics and WP-6.5 scorecard. One SQL definition (walker_metrics) serves the walker's own
 * screen, the admin scorecard and the nightly walker_stats_daily rollup, so the numbers always agree.
 */

export type WalkerMetrics = {
  from: string
  to: string
  volume: { walks: number; dog_visits: number; dogs_cared_for: number; miles: number; hours: number }
  reliability: { arrivals: number; on_time: number; on_time_pct: number | null; cancellations: number; no_shows: number; strikes: number }
  quality: { ratings: number; avg_rating: number | null; distribution: Record<'1' | '2' | '3' | '4' | '5', number>; top_tags: string[] }
  integrity: { gps_complete: number; gps_complete_pct: number | null; manual_arrivals: number; short_walks: number }
  earnings: { earned_cents: number; deduction_cents: number; net_cents: number; per_hour_cents: number | null; per_shift_cents: number | null }
  tenure: { approved_at?: string | null; days?: number | null }
}

export type MetricRange = 'week' | 'month' | 'all'
export const METRIC_RANGES: { key: MetricRange; label: string }[] = [
  { key: 'week', label: 'This week' },
  { key: 'month', label: 'This month' },
  { key: 'all', label: 'All time' },
]

/** Local date bounds for a range. All time starts at an early fixed date so it covers every walk. */
export function rangeDates(range: MetricRange, now: Date, tz: string): { from: string; to: string } {
  const today = localDate(now, tz)
  if (range === 'week') return { from: weekStartMonday(today), to: today }
  if (range === 'month') return { from: `${today.slice(0, 7)}-01`, to: today }
  return { from: '2020-01-01', to: today }
}

const num = (v: unknown) => (v == null ? null : Number(v))

function normalize(m: Record<string, any>): WalkerMetrics {
  return {
    ...m,
    volume: { ...m.volume, miles: Number(m.volume.miles), hours: Number(m.volume.hours) },
    reliability: { ...m.reliability, on_time_pct: num(m.reliability.on_time_pct), cancellations: Number(m.reliability.cancellations), no_shows: Number(m.reliability.no_shows), strikes: Number(m.reliability.strikes) },
    quality: { ...m.quality, ratings: Number(m.quality.ratings), avg_rating: num(m.quality.avg_rating) },
    integrity: { ...m.integrity, gps_complete_pct: num(m.integrity.gps_complete_pct) },
  } as WalkerMetrics
}

export async function readMetrics(c: Tx, walkerId: string, from: string, to: string): Promise<WalkerMetrics | null> {
  const r = await rpc<Record<string, any>>(c, 'walker_metrics', [walkerId, from, to])
  return r.ok ? normalize(r.data) : null
}

/** The walker's own numbers, under their session. */
export async function loadMyMetrics(uid: string, range: MetricRange, cfg: Config, now = new Date()) {
  const { from, to } = rangeDates(range, now, cfg.timezone)
  return withUser(uid, (c) => readMetrics(c, uid, from, to))
}

/** Nightly: yesterday's numbers for every walker who did something, into walker_stats_daily. */
export async function fillWalkerStats(now: Date, cfg: Config): Promise<{ date: string; walkers: number }> {
  const date = addLocalDays(localDate(now, cfg.timezone), -1)
  const n = await withService(async (c) => (await c.query(`select public.system_fill_walker_stats($1::date) as n`, [date])).rows[0].n as number)
  return { date, walkers: n }
}

// ---------- WP-6.5 scorecard (admin) ----------

export type Scorecard = {
  walkerId: string
  name: string
  status: string
  inputs: ScorecardInputs
  flags: Flag[]
  last28: WalkerMetrics | null
}

export async function readScorecardInputs(c: Tx, walkerId: string): Promise<ScorecardInputs | null> {
  const r = await rpc<{ last_rated_avg: string | null; last_rated_count: number; cancellations_14d: number; recent: { manual_arrival: boolean; short: boolean; gps_complete: boolean }[] }>(
    c,
    'walker_scorecard_inputs',
    [walkerId],
  )
  if (!r.ok) return null
  return {
    lastRatedAvg: r.data.last_rated_avg == null ? null : Number(r.data.last_rated_avg),
    lastRatedCount: Number(r.data.last_rated_count),
    cancellations14d: Number(r.data.cancellations_14d),
    recent: r.data.recent.map((w) => ({ manualArrival: w.manual_arrival, short: w.short, gpsComplete: w.gps_complete })),
  }
}

/** One walker's scorecard for an admin: the flags and the last 28 days of metrics. */
export async function loadScorecard(adminId: string, walkerId: string, cfg: Config, now = new Date()): Promise<Scorecard | null> {
  return withUser(adminId, async (c) => {
    const p = (await c.query(`select first_name, last_name, status::text as status from public.profiles where id = $1 and public.is_walker_account(id)`, [walkerId])).rows[0]
    if (!p) return null
    const inputs = await readScorecardInputs(c, walkerId)
    if (!inputs) return null
    const to = localDate(now, cfg.timezone)
    const last28 = await readMetrics(c, walkerId, addLocalDays(to, -27), to)
    return { walkerId, name: [p.first_name, p.last_name].filter(Boolean).join(' ') || 'Walker', status: p.status, inputs, flags: scorecardFlags(inputs), last28 }
  })
}

export type ScorecardRow = { walkerId: string; name: string; status: string; flags: Flag[]; walks28: number; avgRating: number | null }

/** Every approved walker with their flags, flagged walkers first. One query at a time on one client. */
export async function loadScorecards(adminId: string, cfg: Config, now = new Date()): Promise<ScorecardRow[]> {
  return withUser(adminId, async (c) => {
    const walkers = (
      await c.query(
        `select p.id, p.first_name, p.last_name, p.status::text as status from public.profiles p join public.walker_profiles w on w.user_id = p.id
          where public.is_walker_account(p.id) and w.approved_at is not null order by p.first_name, p.last_name`,
      )
    ).rows
    const to = localDate(now, cfg.timezone)
    const from = addLocalDays(to, -27)
    const out: ScorecardRow[] = []
    for (const w of walkers) {
      const inputs = await readScorecardInputs(c, w.id)
      const m = await readMetrics(c, w.id, from, to)
      out.push({
        walkerId: w.id,
        name: [w.first_name, w.last_name].filter(Boolean).join(' ') || 'Walker',
        status: w.status,
        flags: inputs ? scorecardFlags(inputs) : [],
        walks28: m?.volume.walks ?? 0,
        avgRating: m?.quality.avg_rating ?? null,
      })
    }
    return out.sort((a, b) => b.flags.length - a.flags.length || a.name.localeCompare(b.name))
  })
}
