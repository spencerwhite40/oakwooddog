import 'server-only'
import type { Config, SizeClass } from '@opc/config'
import { standingSummary, type Standing } from '@opc/core'
import { rpc, withUser, type Tx } from './db'

/**
 * Walker reads for the /walker pages. Everything runs as the signed-in walker under row-level security,
 * through the walker's own rows or the security definer functions that strip owner details.
 * Shift columns are always named, never `*`, so the customer price is never read (docs/decisions.md).
 */

export type ClaimBlock = 'FORBIDDEN' | 'DEACTIVATED' | 'NOT_APPROVED' | 'AGREEMENT_REQUIRED' | 'TRAINING_REQUIRED' | null

export type WalkerStatus = {
  userId: string
  firstName: string | null
  status: 'active' | 'pending' | 'deactivated'
  approved: boolean
  agreementVersion: number | null
  agreementSignedAt: Date | null
  agreementSignedName: string | null
  agreementCurrent: boolean
  trainingCurrent: boolean
  trainingCompletedAt: Date | null
  availabilityCount: number
  autoBookOn: boolean
  payoutsEnabled: boolean
  stripeConnected: boolean
  backgroundCheckDate: string | null
  homeSet: boolean
  maxDogs: number
  maxSizeClass: SizeClass
  paused: boolean
  avatarPath: string | null
  claimBlock: ClaimBlock
  /** The agreement version walkers must sign now (config row legal.walkerAgreementVersion). */
  agreementRequiredVersion: number
}

export async function readStatus(c: Tx, uid: string, cfg: Config): Promise<WalkerStatus | null> {
  const r = (
    await c.query(
      `select p.first_name, p.status, p.avatar_path, w.approved_at, w.agreement_version, w.agreement_signed_at, w.agreement_signed_name,
              w.training_completed_at, w.training_version, w.payouts_enabled, w.stripe_connect_id is not null as stripe_connected,
              w.background_check_date, w.home_lat is not null as home_set, w.max_dogs, w.max_size_class, w.paused,
              (select count(*)::int from public.availability a where a.walker_id = p.id) as availability_count,
              coalesce((select enabled from public.auto_book_rules r where r.walker_id = p.id), false) as auto_book_on,
              public.walker_claim_block(p.id) as claim_block,
              coalesce(public.cfg_int('legal', 'walkerAgreementVersion'), 1) as agreement_required
         from public.profiles p join public.walker_profiles w on w.user_id = p.id
        where p.id = $1`,
      [uid],
    )
  ).rows[0]
  if (!r) return null
  return {
    userId: uid,
    firstName: r.first_name,
    status: r.status,
    approved: r.approved_at != null,
    agreementVersion: r.agreement_version,
    agreementSignedAt: r.agreement_signed_at,
    agreementSignedName: r.agreement_signed_name,
    agreementRequiredVersion: r.agreement_required,
    agreementCurrent: (r.agreement_version ?? 0) >= r.agreement_required,
    trainingCurrent: r.training_completed_at != null && (r.training_version ?? 0) >= cfg.training.version,
    trainingCompletedAt: r.training_completed_at,
    availabilityCount: r.availability_count,
    autoBookOn: r.auto_book_on,
    payoutsEnabled: r.payouts_enabled,
    stripeConnected: r.stripe_connected,
    backgroundCheckDate: r.background_check_date ? String(r.background_check_date) : null,
    homeSet: r.home_set,
    maxDogs: r.max_dogs,
    maxSizeClass: r.max_size_class,
    paused: r.paused,
    avatarPath: r.avatar_path,
    claimBlock: r.claim_block,
  }
}

export const loadWalkerStatus = (uid: string, cfg: Config) => withUser(uid, (c) => readStatus(c, uid, cfg))

// ---------- W-01 onboarding checklist (A-09) ----------

export type ChecklistItem = {
  key: 'approval' | 'agreement' | 'training' | 'availability' | 'payouts'
  title: string
  body: string
  done: boolean
  /** Required before the board unlocks. */
  required: boolean
  href?: string
  action?: string
}

/** The board unlocks when every required item is done; the SQL claim gate checks the same things. */
export function onboardingChecklist(s: WalkerStatus): { items: ChecklistItem[]; done: number; total: number; complete: boolean } {
  const items: ChecklistItem[] = [
    {
      key: 'approval',
      title: 'Approval',
      body: s.approved ? 'You are approved to walk with us.' : 'We are reviewing your application. We will email you when you are approved.',
      done: s.approved && s.status !== 'pending',
      required: true,
    },
    {
      key: 'agreement',
      title: 'Sign the walker agreement',
      body: s.agreementCurrent
        ? 'Signed. Thank you.'
        : s.agreementVersion
          ? 'The agreement changed. Read it and sign the new version.'
          : 'Read how pay, releases and strikes work, then sign.',
      done: s.agreementCurrent,
      required: true,
      href: '/walker/agreement',
      action: s.agreementVersion && !s.agreementCurrent ? 'Sign the new version' : 'Read and sign',
    },
    {
      key: 'training',
      title: 'Training and quiz',
      body: s.trainingCurrent ? 'Passed. You know the rules of the road.' : 'Read the short modules, then pass the 12-question quiz.',
      done: s.trainingCurrent,
      required: true,
      href: '/walker/training',
      action: 'Start training',
    },
    {
      key: 'availability',
      title: 'Set your availability',
      body: s.availabilityCount ? 'Your weekly hours are set.' : 'Tell us when you can walk so owners can book those times.',
      done: s.availabilityCount > 0,
      required: false,
      href: '/walker/availability',
      action: 'Set availability',
    },
    {
      key: 'payouts',
      title: 'Payout account',
      body: s.payoutsEnabled ? 'Your payout account is ready.' : 'We will ask you to connect a bank account before your first payout.',
      done: s.payoutsEnabled,
      required: false,
    },
  ]
  const required = items.filter((i) => i.required)
  return { items, done: items.filter((i) => i.done).length, total: items.length, complete: required.every((i) => i.done) }
}

/** Plain words for why the board is locked. */
export function lockedReason(block: ClaimBlock): string | null {
  switch (block) {
    case null:
      return null
    case 'DEACTIVATED':
      return 'Your account is closed, so the board is locked.'
    case 'NOT_APPROVED':
      return 'The board opens once we approve your account.'
    case 'AGREEMENT_REQUIRED':
      return 'Sign the current walker agreement to open the board.'
    case 'TRAINING_REQUIRED':
      return 'Pass the training quiz to open the board.'
    default:
      return 'The board is for walkers only.'
  }
}

// ---------- my shifts (W-05, W-02) ----------

export type MyShift = {
  id: string
  state: string
  serviceCode: string
  serviceName: string
  start: Date
  durationMin: number
  walkerMinutes: number
  dogCount: number
  maxSizeClass: SizeClass
  dogNames: string[]
  payCents: number | null
  rateCentsPerHr: number | null
  claimSource: string | null
  cancelledBy: string | null
  bonusCents: number
}

export const MY_SHIFT_TABS = ['upcoming', 'completed', 'cancelled'] as const
export type MyShiftTab = (typeof MY_SHIFT_TABS)[number]

const TAB_STATES: Record<MyShiftTab, string[]> = {
  upcoming: ['claimed', 'arrived', 'walking', 'dropping_off'],
  completed: ['complete'],
  cancelled: ['cancelled', 'no_show'],
}

export async function readMyShifts(c: Tx, uid: string, tab: MyShiftTab, limit = 100): Promise<MyShift[]> {
  const rows = (
    await c.query(
      `select s.id, s.state, sv.code, sv.name, s.scheduled_start, s.duration_min, s.walker_minutes, s.dog_count, s.max_size_class,
              coalesce(s.pay_override_cents, s.locked_pay_cents) as pay, s.locked_rate_cents_per_hr as rate, s.claim_source, s.cancelled_by,
              (select coalesce(array_agg(d.name order by d.name), '{}') from public.dogs d where d.id = any (s.dog_ids)) as dog_names,
              (select coalesce(sum(pl.pay_cents), 0)::int from public.payout_lines pl where pl.shift_id = s.id and pl.walker_id = s.walker_id and pl.kind = 'cancellation_pay') as bonus
         from public.shifts s join public.services sv on sv.id = s.service_id
        where s.walker_id = $1 and s.state = any ($2::public.shift_state[])
        order by s.scheduled_start ${tab === 'upcoming' ? 'asc' : 'desc'}
        limit $3`,
      [uid, TAB_STATES[tab], limit],
    )
  ).rows
  return rows.map((r) => ({
    id: r.id,
    state: r.state,
    serviceCode: r.code,
    serviceName: r.name,
    start: new Date(r.scheduled_start),
    durationMin: r.duration_min,
    walkerMinutes: r.walker_minutes,
    dogCount: r.dog_count,
    maxSizeClass: r.max_size_class,
    dogNames: r.dog_names,
    payCents: r.pay,
    rateCentsPerHr: r.rate,
    claimSource: r.claim_source,
    cancelledBy: r.cancelled_by,
    bonusCents: r.bonus,
  }))
}

export const loadMyShifts = (uid: string, tab: MyShiftTab) => withUser(uid, (c) => readMyShifts(c, uid, tab))

// ---------- W-18 standing ----------

export type StandingView = {
  summary: Standing
  strikes: { id: string; kind: 'late_cancel' | 'no_show'; createdAt: Date; expiresAt: Date; voidedAt: Date | null; voidReason: string | null; shiftStart: Date | null }[]
  deductions: { id: string; amountCents: number; reason: string; createdAt: Date; waivedAt: Date | null; shiftStart: Date | null }[]
}

export async function readStanding(c: Tx, uid: string, cfg: Config, now: Date, deactivated: boolean): Promise<StandingView> {
  const strikes = (
    await c.query(
      `select st.id, st.kind, st.created_at, st.expires_at, st.voided_at, st.void_reason, ps.scheduled_start
         from public.strikes st left join public.walker_penalty_shifts() ps on ps.shift_id = st.shift_id
        where st.walker_id = $1 order by st.created_at desc limit 50`,
      [uid],
    )
  ).rows
  const deductions = (
    await c.query(
      `select d.id, d.amount_cents, d.reason, d.created_at, d.waived_at, ps.scheduled_start
         from public.deductions d left join public.walker_penalty_shifts() ps on ps.shift_id = d.shift_id
        where d.walker_id = $1 order by d.created_at desc limit 50`,
      [uid],
    )
  ).rows
  return {
    summary: standingSummary(
      strikes.map((s) => ({ createdAt: new Date(s.created_at), voidedAt: s.voided_at ? new Date(s.voided_at) : null })),
      now,
      cfg,
      deactivated,
    ),
    strikes: strikes.map((s) => ({
      id: s.id,
      kind: s.kind,
      createdAt: new Date(s.created_at),
      expiresAt: new Date(s.expires_at),
      voidedAt: s.voided_at ? new Date(s.voided_at) : null,
      voidReason: s.void_reason,
      shiftStart: s.scheduled_start ? new Date(s.scheduled_start) : null,
    })),
    deductions: deductions.map((d) => ({
      id: d.id,
      amountCents: d.amount_cents,
      reason: d.reason,
      createdAt: new Date(d.created_at),
      waivedAt: d.waived_at ? new Date(d.waived_at) : null,
      shiftStart: d.scheduled_start ? new Date(d.scheduled_start) : null,
    })),
  }
}

export async function loadStanding(uid: string, cfg: Config, now = new Date()) {
  return withUser(uid, async (c) => {
    const st = (await c.query(`select status from public.profiles where id = $1`, [uid])).rows[0]?.status
    return readStanding(c, uid, cfg, now, st === 'deactivated')
  })
}

// ---------- W-11 profile ----------

export type WalkerStats = {
  walk_count: number
  rating_avg: number | null
  rating_count: number
  on_time_pct: number | null
  completion_pct: number | null
  reliability_pct: number | null
}

export async function loadProfile(uid: string, cfg: Config) {
  return withUser(uid, async (c) => {
    const status = await readStatus(c, uid, cfg)
    const r = await rpc<WalkerStats>(c, 'walker_my_stats')
    const stats = r.ok ? { ...r.data, rating_avg: r.data.rating_avg == null ? null : Number(r.data.rating_avg) } : null
    return { status, stats }
  })
}

// ---------- weather holds (G-16) ----------

export async function readActiveHolds(c: Tx, now: Date) {
  return (
    await c.query(
      `select id, starts_at, ends_at, reason from public.weather_holds where lifted_at is null and ends_at > $1 order by starts_at limit 3`,
      [now],
    )
  ).rows.map((h) => ({ id: h.id as string, startsAt: new Date(h.starts_at), endsAt: new Date(h.ends_at), reason: h.reason as string }))
}
