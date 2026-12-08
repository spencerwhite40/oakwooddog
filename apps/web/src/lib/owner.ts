import 'server-only'
import { INTAKE_FLOW } from '@opc/core/schemas'
import type { Session } from './auth'
import { withUser, type Tx } from './db'
import { walkPhotoUrl } from './walkPhotos'

/** Steps in the sign-up wizard; completed counts only those (retired steps may still be stored). */
export const INTAKE_STEPS = INTAKE_FLOW.length
export const intakeDoneCount = (completed: readonly number[]) => completed.filter((n) => (INTAKE_FLOW as readonly number[]).includes(n)).length

export type OwnerHome = {
  householdId: string
  inServiceArea: boolean
  meetGreetStatus: 'none' | 'requested' | 'scheduled' | 'done'
  intake: { step: number; completed: number[]; completedAt: string | null }
  dogCount: number
  creditCents: number
  nextWalk: {
    id: string
    start: string
    state: string
    dogNames: string[]
    walkerFirstName: string | null
    serviceName: string
  } | null
  plan: { id: string; status: string; nextChargeOn: string | null; visitsPerWeek: number } | null
  /** Photos from recent walks and visits, newest first. */
  gallery: { shiftId: string; kind: 'halfway' | 'dropoff'; note: string; url: string; at: string; dogNames: string[] }[]
}

/** The owner's own household (one per owner), read as the owner under row-level security. */
export async function householdId(c: Tx): Promise<string | null> {
  return (
    (await c.query(`select id from public.households where owner_id = (select auth.uid()) limit 1`))
      .rows[0]?.id ?? null
  )
}

/** O-01 home data in one round trip per item, all under the owner's own role. */
export async function loadOwnerHome(s: Session): Promise<OwnerHome | null> {
  return withUser(s.userId, async (c) => {
    const h = (
      await c.query(
        `select id, in_service_area, meet_greet_status from public.households where owner_id = $1 limit 1`,
        [s.userId],
      )
    ).rows[0]
    if (!h) return null
    // One client runs one query at a time, so these go in order.
    const intake = await c.query(
      `select step, completed_steps, completed_at from public.intake_progress where household_id = $1`,
      [h.id],
    )
    const dogs = await c.query(
      `select count(*)::int n from public.dogs where household_id = $1 and not archived`,
      [h.id],
    )
    const credit = await c.query(`select public.credit_balance($1) as cents`, [h.id])
    const next = await c.query(
      `select s.id, s.scheduled_start, s.state, sv.name as service_name,
                (select array_agg(d.name order by d.name) from public.dogs d where d.id = any(s.dog_ids)) as dog_names,
                p.first_name as walker_first_name
           from public.shifts s
           join public.services sv on sv.id = s.service_id
           left join public.profiles p on p.id = s.walker_id
          where s.household_id = $1 and s.state in ('open','claimed','arrived','walking','dropping_off') and s.scheduled_start > now() - interval '3 hours'
          order by s.scheduled_start limit 1`,
      [h.id],
    )
    const plan = await c.query(
      `select pl.id, pl.status, pl.paid_through, (select count(*)::int from public.plan_visits v where v.plan_id = pl.id and v.active) as visits
           from public.plans pl where pl.household_id = $1 and pl.status <> 'ended' order by pl.started_at desc limit 1`,
      [h.id],
    )
    const upd = await c.query(
      `select u.shift_id, u.kind, u.note, u.photo_path, u.submitted_at,
              (select array_agg(d.name order by d.name) from public.dogs d where d.id = any(s.dog_ids)) as dog_names
         from public.walk_updates u join public.shifts s on s.id = u.shift_id
        where s.household_id = $1 and u.photo_path is not null order by u.submitted_at desc limit 12`,
      [h.id],
    )
    const i = intake.rows[0]
    const n = next.rows[0]
    const p = plan.rows[0]
    return {
      householdId: h.id,
      inServiceArea: h.in_service_area,
      meetGreetStatus: h.meet_greet_status,
      intake: {
        step: i?.step ?? 1,
        completed: i?.completed_steps ?? [],
        completedAt: i?.completed_at ? new Date(i.completed_at).toISOString() : null,
      },
      dogCount: dogs.rows[0].n,
      creditCents: Number(credit.rows[0].cents ?? 0),
      nextWalk: n
        ? {
            id: n.id,
            start: new Date(n.scheduled_start).toISOString(),
            state: n.state,
            dogNames: n.dog_names ?? [],
            walkerFirstName: n.walker_first_name,
            serviceName: n.service_name,
          }
        : null,
      plan: p
        ? {
            id: p.id,
            status: p.status,
            nextChargeOn: p.paid_through ? String(p.paid_through) : null,
            visitsPerWeek: p.visits,
          }
        : null,
      gallery: upd.rows.flatMap((u) => {
        const url = walkPhotoUrl(u.photo_path)
        return url ? [{ shiftId: u.shift_id, kind: u.kind, note: u.note ?? '', url, at: new Date(u.submitted_at).toISOString(), dogNames: u.dog_names ?? [] }] : []
      }),
    }
  })
}
