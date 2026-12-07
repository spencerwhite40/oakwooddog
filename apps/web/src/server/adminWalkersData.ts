import 'server-only'
import type { Config } from '@opc/config'
import { withUser } from '@/lib/db'

/**
 * D-06 reads for the walker pages. Everything runs as the admin under row-level security. Applications are the
 * rows the public form at /work-with-us writes (walker_interest); walkers are profiles with the walker role.
 */

export type ApplicationRow = {
  id: string
  name: string
  email: string
  phone: string
  address: string | null
  oakwoodResident: boolean
  distanceMiles: number | null
  notes: string | null
  status: 'new' | 'interview' | 'approved' | 'declined'
  interviewAt: string | null
  decidedAt: string | null
  decisionReason: string | null
  userId: string | null
  createdAt: string
}

export type WalkerListRow = {
  id: string
  name: string
  email: string | null
  phone: string | null
  status: 'active' | 'pending' | 'deactivated'
  approved: boolean
  deactivationReason: string | null
  claimBlock: string | null
  activeStrikes: number
  walks: number
  joinedAt: string
}

export type WalkersTab = 'applications' | 'active' | 'inactive'

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null)
const fullName = (first: string | null, last: string | null, email: string | null) => [first, last].filter(Boolean).join(' ') || email || 'No name'

function application(r: Record<string, unknown>): ApplicationRow {
  return {
    id: r.id as string,
    name: r.name as string,
    email: r.email as string,
    phone: r.phone as string,
    address: (r.address as string | null) ?? null,
    oakwoodResident: r.is_oakwood_resident as boolean,
    distanceMiles: r.distance_miles == null ? null : Number(r.distance_miles),
    notes: (r.notes as string | null) ?? null,
    status: r.status as ApplicationRow['status'],
    interviewAt: iso(r.interview_at as Date | null),
    decidedAt: iso(r.decided_at as Date | null),
    decisionReason: (r.decision_reason as string | null) ?? null,
    userId: (r.user_id as string | null) ?? null,
    createdAt: iso(r.created_at as Date)!,
  }
}

/** Open applications first (new, then interview), then the 50 most recent decisions. */
export async function listApplications(adminId: string): Promise<{ open: ApplicationRow[]; decided: ApplicationRow[] }> {
  return withUser(adminId, async (c) => {
    const open = (await c.query(`select * from public.walker_interest where status in ('new', 'interview') order by status = 'interview' desc, created_at limit 200`)).rows
    const decided = (await c.query(`select * from public.walker_interest where status in ('approved', 'declined') order by decided_at desc nulls last limit 50`)).rows
    return { open: open.map(application), decided: decided.map(application) }
  })
}

export async function loadApplication(adminId: string, id: string): Promise<ApplicationRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const r = await withUser(adminId, async (c) => (await c.query(`select * from public.walker_interest where id = $1`, [id])).rows[0])
  return r ? application(r) : null
}

/** Walker accounts by tab: pending accounts sit with applications, active and inactive by profile status. */
export async function listWalkers(adminId: string, tab: WalkersTab, q = ''): Promise<WalkerListRow[]> {
  const status = tab === 'applications' ? 'pending' : tab === 'active' ? 'active' : 'deactivated'
  const term = q.trim().slice(0, 100)
  return withUser(adminId, async (c) => {
    const rows = (
      await c.query(
        `select p.id, p.first_name, p.last_name, p.email, p.phone, p.status::text, p.deactivation_reason, p.created_at,
                w.approved_at is not null as approved, public.walker_claim_block(p.id) as claim_block,
                (select count(*)::int from public.strikes s where s.walker_id = p.id and s.voided_at is null and s.expires_at > now()) as active_strikes,
                (select count(*)::int from public.shifts sh where sh.walker_id = p.id and sh.state = 'complete') as walks
           from public.profiles p join public.walker_profiles w on w.user_id = p.id
          where public.is_walker_account(p.id) and p.status = $1::public.profile_status and p.deleted_at is null
            and ($2 = '' or concat_ws(' ', p.first_name, p.last_name, p.email, p.phone) ilike '%' || $2 || '%')
          order by p.first_name nulls last, p.created_at
          limit 300`,
        [status, term],
      )
    ).rows
    return rows.map((r) => ({
      id: r.id,
      name: fullName(r.first_name, r.last_name, r.email),
      email: r.email,
      phone: r.phone,
      status: r.status,
      approved: r.approved,
      deactivationReason: r.deactivation_reason,
      claimBlock: r.claim_block,
      activeStrikes: r.active_strikes,
      walks: r.walks,
      joinedAt: iso(r.created_at)!,
    }))
  })
}

export type WalkerDetail = {
  id: string
  name: string
  firstName: string | null
  email: string | null
  phone: string | null
  status: 'active' | 'pending' | 'deactivated'
  deactivatedAt: string | null
  deactivationReason: string | null
  joinedAt: string
  approvedAt: string | null
  claimBlock: string | null
  bio: string | null
  oakwoodResident: boolean
  maxDogs: number
  maxSizeClass: string
  paused: boolean
  homeSet: boolean
  documents: {
    agreementVersion: number | null
    agreementRequired: number
    agreementSignedAt: string | null
    agreementSignedName: string | null
    backgroundCheckDate: string | null
    backgroundCheckResult: string | null
    payoutsEnabled: boolean
    stripeConnected: boolean
  }
  training: {
    requiredVersion: number
    version: number | null
    completedAt: string | null
    current: boolean
    modulesRead: string[]
    attempts: { scorePct: number; passed: boolean; version: number; at: string }[]
  }
  shifts: { id: string; start: string; service: string; state: string; payCents: number | null }[]
  pay: {
    earned30Cents: number
    lines: { id: string; kind: string; payCents: number; deductionCents: number; earnedOn: string }[]
    deductions: { id: string; amountCents: number; reason: string; waived: boolean; at: string }[]
  }
  strikes: { id: string; kind: string; createdAt: string; expiresAt: string; voidedAt: string | null; voidReason: string | null; shiftStart: string | null }[]
  availability: { weekday: number; start: string; end: string }[]
  offers: { sent: number; accepted: number }
  ratings: { avg: number | null; count: number }
  tickets: { id: string; subject: string; topic: string; status: string; createdAt: string }[]
  application: ApplicationRow | null
  notes: string
}

export async function loadWalker(adminId: string, id: string, cfg: Config): Promise<WalkerDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  return withUser(adminId, async (c) => {
    const p = (
      await c.query(
        `select p.*, w.bio, w.approved_at, w.agreement_version, w.agreement_signed_at, w.agreement_signed_name, w.background_check_date::text as bg_date,
                w.background_check_result, w.payouts_enabled, w.stripe_connect_id is not null as stripe_connected, w.is_oakwood_resident, w.max_dogs,
                w.max_size_class, w.paused, w.home_lat is not null as home_set, w.training_completed_at, w.training_version,
                public.walker_claim_block(p.id) as claim_block
           from public.profiles p join public.walker_profiles w on w.user_id = p.id
          where p.id = $1 and public.is_walker_account(p.id)`,
        [id],
      )
    ).rows[0]
    if (!p) return null
    const progress = (await c.query(`select modules_read from public.training_progress where walker_id = $1 and version = $2`, [id, cfg.training.version])).rows[0]
    const attempts = (await c.query(`select score_pct, passed, version, created_at from public.training_attempts where walker_id = $1 order by created_at desc limit 20`, [id])).rows
    const shifts = (
      await c.query(
        `select s.id, s.scheduled_start, sv.name as service, s.state::text, coalesce(s.locked_pay_cents, s.pay_override_cents, s.posted_pay_cents) as pay
           from public.shifts s join public.services sv on sv.id = s.service_id where s.walker_id = $1 order by s.scheduled_start desc limit 30`,
        [id],
      )
    ).rows
    const lines = (await c.query(`select id, kind::text, pay_cents, deduction_cents, earned_on::text from public.payout_lines where walker_id = $1 order by earned_on desc, created_at desc limit 30`, [id])).rows
    const earned = (
      await c.query(`select coalesce(sum(pay_cents - deduction_cents), 0)::int as n from public.payout_lines where walker_id = $1 and earned_on > current_date - 30`, [id])
    ).rows[0].n
    const deductions = (await c.query(`select id, amount_cents, reason, waived_at, created_at from public.deductions where walker_id = $1 order by created_at desc limit 30`, [id])).rows
    const strikes = (
      await c.query(
        `select st.id, st.kind::text, st.created_at, st.expires_at, st.voided_at, st.void_reason, sh.scheduled_start
           from public.strikes st left join public.shifts sh on sh.id = st.shift_id where st.walker_id = $1 order by st.created_at desc`,
        [id],
      )
    ).rows
    const avail = (
      await c.query(`select weekday, to_char(start_local_time, 'HH24:MI') s, to_char(end_local_time, 'HH24:MI') e from public.availability where walker_id = $1 order by weekday, start_local_time`, [id])
    ).rows
    const offers = (await c.query(`select count(*)::int sent, count(*) filter (where status = 'accepted')::int accepted from public.offers where walker_id = $1`, [id])).rows[0]
    const ratings = (await c.query(`select round(avg(stars)::numeric, 1) avg, count(*)::int n from public.walker_ratings where walker_id = $1`, [id])).rows[0]
    const tickets = (
      await c.query(`select id, subject, topic, status::text, created_at from public.support_tickets where user_id = $1 order by created_at desc limit 20`, [id])
    ).rows
    const app = (await c.query(`select * from public.walker_interest where user_id = $1 or lower(email) = lower($2) order by (user_id = $1) desc nulls last, created_at desc limit 1`, [id, p.email ?? ''])).rows[0]
    const notes = (await c.query(`select notes from public.walker_admin_notes where walker_id = $1`, [id])).rows[0]?.notes ?? ''
    const required = await c.query(`select coalesce(public.cfg_int('legal', 'walkerAgreementVersion'), 1) v`)
    return {
      id,
      name: fullName(p.first_name, p.last_name, p.email),
      firstName: p.first_name,
      email: p.email,
      phone: p.phone,
      status: p.status,
      deactivatedAt: iso(p.deactivated_at),
      deactivationReason: p.deactivation_reason,
      joinedAt: iso(p.created_at)!,
      approvedAt: iso(p.approved_at),
      claimBlock: p.claim_block,
      bio: p.bio,
      oakwoodResident: p.is_oakwood_resident,
      maxDogs: p.max_dogs,
      maxSizeClass: p.max_size_class,
      paused: p.paused,
      homeSet: p.home_set,
      documents: {
        agreementVersion: p.agreement_version,
        agreementRequired: required.rows[0].v,
        agreementSignedAt: iso(p.agreement_signed_at),
        agreementSignedName: p.agreement_signed_name,
        backgroundCheckDate: p.bg_date,
        backgroundCheckResult: p.background_check_result,
        payoutsEnabled: p.payouts_enabled,
        stripeConnected: p.stripe_connected,
      },
      training: {
        requiredVersion: cfg.training.version,
        version: p.training_version,
        completedAt: iso(p.training_completed_at),
        current: p.training_completed_at != null && (p.training_version ?? 0) >= cfg.training.version,
        modulesRead: progress?.modules_read ?? [],
        attempts: attempts.map((a) => ({ scorePct: a.score_pct, passed: a.passed, version: a.version, at: iso(a.created_at)! })),
      },
      shifts: shifts.map((s) => ({ id: s.id, start: iso(s.scheduled_start)!, service: s.service, state: s.state, payCents: s.pay })),
      pay: {
        earned30Cents: earned,
        lines: lines.map((l) => ({ id: l.id, kind: l.kind, payCents: l.pay_cents, deductionCents: l.deduction_cents, earnedOn: l.earned_on })),
        deductions: deductions.map((d) => ({ id: d.id, amountCents: d.amount_cents, reason: d.reason, waived: d.waived_at != null, at: iso(d.created_at)! })),
      },
      strikes: strikes.map((s) => ({
        id: s.id,
        kind: s.kind,
        createdAt: iso(s.created_at)!,
        expiresAt: iso(s.expires_at)!,
        voidedAt: iso(s.voided_at),
        voidReason: s.void_reason,
        shiftStart: iso(s.scheduled_start),
      })),
      availability: avail.map((a) => ({ weekday: a.weekday, start: a.s, end: a.e })),
      offers: { sent: offers.sent, accepted: offers.accepted },
      ratings: { avg: ratings.avg == null ? null : Number(ratings.avg), count: ratings.n },
      tickets: tickets.map((t) => ({ id: t.id, subject: t.subject, topic: t.topic, status: t.status, createdAt: iso(t.created_at)! })),
      application: app ? application(app) : null,
      notes,
    }
  })
}
