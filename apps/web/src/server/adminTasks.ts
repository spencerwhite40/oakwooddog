import 'server-only'
import { addLocalDays, localDate, weekdayOf, zonedToUtc } from '@opc/core'
import { withUser, type Tx } from '@/lib/db'

/**
 * D-11 task board. Tasks come from the system (unclaimed walks, failed payments, no-shows, short walks,
 * incidents, weather holds, walker injuries) and from admins (manual). A task sits in the bucket for when it
 * is next due: its snooze time if snoozed, otherwise its due time. Due today includes anything overdue; this
 * week runs to the end of Sunday, Oakwood time.
 */

export type TaskBucket = 'today' | 'week' | 'later'

export const TASK_KIND_LABELS: Record<string, string> = {
  manual: 'Task',
  incident: 'Incident',
  incident_follow_up: 'Incident follow up',
  weather_hold: 'Weather hold',
  book_replacement: 'Find another walker',
  unclaimed_cancelled: 'Unclaimed walk cancelled',
  payment_failed: 'Payment failed',
  short_walk: 'Short walk',
  expiring_document: 'Expiring document',
  new_application: 'New walker application',
  address_check: 'Confirm address',
}
export const taskKindLabel = (k: string) => TASK_KIND_LABELS[k] ?? k.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase())

export type TaskRow = {
  id: string
  kind: string
  title: string
  note: string | null
  status: 'open' | 'done' | 'dismissed'
  dueAt: string
  snoozedUntil: string | null
  assignedTo: string | null
  assignee: string | null
  shiftId: string | null
  householdId: string | null
  incidentId: string | null
  weatherHoldId: string | null
  createdAt: string
  createdBy: string | null
  resolvedAt: string | null
  resolvedBy: string | null
}

/** The end of today and of this week (Sunday), Oakwood time. */
export function bucketEdges(now: Date, tz: string): { endOfToday: Date; endOfWeek: Date } {
  const today = localDate(now, tz)
  const wd = weekdayOf(today)
  const daysToMonday = wd === 0 ? 1 : 8 - wd
  return { endOfToday: zonedToUtc(addLocalDays(today, 1), '00:00', tz), endOfWeek: zonedToUtc(addLocalDays(today, daysToMonday), '00:00', tz) }
}

export function bucketOf(t: Pick<TaskRow, 'dueAt' | 'snoozedUntil'>, now: Date, tz: string): TaskBucket {
  const { endOfToday, endOfWeek } = bucketEdges(now, tz)
  const at = new Date(t.snoozedUntil && new Date(t.snoozedUntil) > now ? t.snoozedUntil : t.dueAt)
  if (at < endOfToday) return 'today'
  if (at < endOfWeek) return 'week'
  return 'later'
}

const TASK_SELECT = `select t.*, nullif(trim(concat_ws(' ', a.first_name, a.last_name)), '') as assignee,
    nullif(trim(concat_ws(' ', c.first_name, c.last_name)), '') as creator, nullif(trim(concat_ws(' ', r.first_name, r.last_name)), '') as resolver
  from public.admin_tasks t left join public.profiles a on a.id = t.assigned_to left join public.profiles c on c.id = t.created_by
  left join public.profiles r on r.id = t.resolved_by`

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null)
const toTask = (r: Record<string, any>): TaskRow => ({
  id: r.id,
  kind: r.kind,
  title: r.title ?? taskKindLabel(r.kind),
  note: r.note,
  status: r.status,
  dueAt: iso(r.due_at)!,
  snoozedUntil: iso(r.snoozed_until),
  assignedTo: r.assigned_to,
  assignee: r.assignee,
  shiftId: r.shift_id,
  householdId: r.household_id,
  incidentId: r.incident_id,
  weatherHoldId: r.weather_hold_id,
  createdAt: iso(r.created_at)!,
  createdBy: r.creator,
  resolvedAt: iso(r.resolved_at),
  resolvedBy: r.resolver,
})

export type TaskBoard = { today: TaskRow[]; week: TaskRow[]; later: TaskRow[]; admins: { id: string; name: string }[] }

export async function loadTaskBoard(adminId: string, tz: string, filter: { mine?: boolean } = {}, now = new Date()): Promise<TaskBoard> {
  return withUser(adminId, async (c) => {
    const rows = (
      await c.query(`${TASK_SELECT} where t.status = 'open' and ($1::uuid is null or t.assigned_to = $1::uuid) order by coalesce(t.snoozed_until, t.due_at), t.created_at limit 500`, [
        filter.mine ? adminId : null,
      ])
    ).rows.map(toTask)
    const board: TaskBoard = { today: [], week: [], later: [], admins: await loadAdmins(c) }
    for (const t of rows) board[bucketOf(t, now, tz)].push(t)
    // A snoozed task sorts by when it comes back.
    const key = (t: TaskRow) => new Date(t.snoozedUntil && new Date(t.snoozedUntil) > now ? t.snoozedUntil : t.dueAt).getTime()
    for (const b of ['today', 'week', 'later'] as const) board[b].sort((x, y) => key(x) - key(y))
    return board
  })
}

async function loadAdmins(c: Tx) {
  return (
    await c.query(
      `select id, coalesce(nullif(trim(concat_ws(' ', first_name, last_name)), ''), email) as name from public.profiles where role = 'admin' and status = 'active' and deleted_at is null order by name`,
    )
  ).rows.map((r) => ({ id: r.id as string, name: r.name as string }))
}

export async function loadTask(adminId: string, id: string): Promise<{ task: TaskRow; admins: { id: string; name: string }[]; history: { action: string; at: string; by: string | null; reason: string | null }[] } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  return withUser(adminId, async (c) => {
    const r = (await c.query(`${TASK_SELECT} where t.id = $1`, [id])).rows[0]
    if (!r) return null
    const history = (
      await c.query(
        `select l.action, l.created_at, l.reason, nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') as by_name
         from public.audit_log l left join public.profiles p on p.id = l.actor_id where l.entity = 'admin_task' and l.entity_id = $1 order by l.id desc limit 50`,
        [id],
      )
    ).rows
    return {
      task: toTask(r),
      admins: await loadAdmins(c),
      history: history.map((h) => ({ action: h.action, at: new Date(h.created_at).toISOString(), by: h.by_name, reason: h.reason })),
    }
  })
}

/** Open tasks due by the end of today, for the dashboard. */
export async function tasksDueToday(adminId: string, tz: string, now = new Date(), limit = 8): Promise<TaskRow[]> {
  const { endOfToday } = bucketEdges(now, tz)
  return withUser(adminId, async (c) =>
    (
      await c.query(`${TASK_SELECT} where t.status = 'open' and (case when t.snoozed_until > now() then t.snoozed_until else t.due_at end) < $1 order by t.due_at limit $2`, [endOfToday, limit])
    ).rows.map(toTask),
  )
}
