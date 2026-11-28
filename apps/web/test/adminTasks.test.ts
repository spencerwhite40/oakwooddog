import { beforeAll, describe, expect, it } from 'vitest'
import { at, audits, claimAs, dayFromToday, newAdmin, newOwner, newWalker, q, redirectOf, shiftAt, signIn, TZ } from './ops.fixtures'

// D-11 admin tasks: Due today, This week, Later; auto and manual tasks; assign, snooze, complete.

const { bucketOf, bucketEdges, loadTaskBoard, loadTask, tasksDueToday } = await import('@/server/adminTasks')
const { createTask, updateTask } = await import('@/server/adminTaskActions')
const { declareWeatherHold } = await import('@/server/adminWeatherActions')
const { withUser, rpc } = await import('@/lib/db')
const { zonedToUtc } = await import('@opc/core')

let admin: string
let other: string

beforeAll(async () => {
  admin = await newAdmin()
  other = await newAdmin()
  await q(`update public.profiles set first_name = 'Pat', last_name = 'Lee' where id = $1`, [other])
})

describe('buckets', () => {
  // Wednesday 2 December 2026, 10:00 in Oakwood.
  const now = zonedToUtc('2026-12-02', '10:00', TZ)
  const task = (due: Date, snoozedUntil: Date | null = null) => ({ dueAt: due.toISOString(), snoozedUntil: snoozedUntil?.toISOString() ?? null })

  it('overdue and later today are due today; the rest of the week to Sunday is this week; after that is later', () => {
    expect(bucketOf(task(zonedToUtc('2026-11-30', '09:00', TZ)), now, TZ)).toBe('today')
    expect(bucketOf(task(zonedToUtc('2026-12-02', '23:59', TZ)), now, TZ)).toBe('today')
    expect(bucketOf(task(zonedToUtc('2026-12-03', '00:00', TZ)), now, TZ)).toBe('week')
    expect(bucketOf(task(zonedToUtc('2026-12-06', '23:30', TZ)), now, TZ)).toBe('week')
    expect(bucketOf(task(zonedToUtc('2026-12-07', '00:00', TZ)), now, TZ)).toBe('later')
  })

  it('a snoozed task moves to when it comes back, and returns once the snooze passes', () => {
    const due = zonedToUtc('2026-12-02', '08:00', TZ)
    expect(bucketOf(task(due, zonedToUtc('2026-12-09', '08:00', TZ)), now, TZ)).toBe('later')
    expect(bucketOf(task(due, zonedToUtc('2026-12-02', '09:00', TZ)), now, TZ)).toBe('today')
  })

  it('on a Sunday this week ends at midnight', () => {
    const sunday = zonedToUtc('2026-12-06', '12:00', TZ)
    const e = bucketEdges(sunday, TZ)
    expect(e.endOfWeek.toISOString()).toBe(zonedToUtc('2026-12-07', '00:00', TZ).toISOString())
    expect(e.endOfToday.toISOString()).toBe(e.endOfWeek.toISOString())
  })
})

describe('the board', () => {
  it('refuses anyone but an admin', async () => {
    const o = await newOwner()
    signIn(o.owner)
    expect(await redirectOf(createTask({ title: 'Sneaky' }))).toBe('/app')
    const w = await newWalker()
    expect(await withUser(w, (c) => rpc(c, 'admin_create_task', ['Sneaky', null, null, null, null, null]))).toMatchObject({ ok: false, code: 'FORBIDDEN' })
  })

  it('creates a manual task with a due time and assignee, and puts it in the right bucket', async () => {
    signIn(admin)
    expect(await createTask({ title: 'ab' })).toMatchObject({ ok: false, fields: { title: expect.any(String) } })
    const later = dayFromToday(20)
    const r = await createTask({ title: 'Call the vet about the key box', note: 'Ask for the new code', due: `${later}T09:00`, assignee: other })
    expect(r.ok).toBe(true)
    const id = r.ok ? r.data!.taskId : ''
    const today = await createTask({ title: 'Check the walker documents' })
    const todayId = today.ok ? today.data!.taskId : ''
    const board = await loadTaskBoard(admin, TZ)
    expect(board.later.find((t) => t.id === id)).toMatchObject({ kind: 'manual', assignedTo: other, assignee: 'Pat Lee', note: 'Ask for the new code' })
    expect(board.today.map((t) => t.id)).toContain(todayId)
    expect(board.admins.map((a) => a.id)).toEqual(expect.arrayContaining([admin, other]))
    expect((await loadTaskBoard(admin, TZ, { mine: true })).later.map((t) => t.id)).not.toContain(id)
    expect((await audits('admin_task', id))[0]).toMatchObject({ actor_id: admin, action: 'task_create' })
    expect((await tasksDueToday(admin, TZ)).map((t) => t.id)).toContain(todayId)
  })

  it('assigns, snoozes, completes and reopens, with an audit row for each', async () => {
    signIn(admin)
    const r = await createTask({ title: 'Follow up with the Smith household' })
    const id = r.ok ? r.data!.taskId : ''
    expect(await updateTask({ taskId: id, action: 'assign', assignee: admin })).toEqual({ ok: true })
    expect(await updateTask({ taskId: id, action: 'snooze', until: 'nonsense' })).toMatchObject({ ok: false })
    expect(await updateTask({ taskId: id, action: 'snooze', until: '72h' })).toEqual({ ok: true })
    let board = await loadTaskBoard(admin, TZ)
    expect(board.today.map((t) => t.id)).not.toContain(id)
    expect((await tasksDueToday(admin, TZ)).map((t) => t.id)).not.toContain(id)
    expect([...board.week, ...board.later].find((t) => t.id === id)?.assignedTo).toBe(admin)

    expect(await updateTask({ taskId: id, action: 'complete', note: 'Spoke to them' })).toEqual({ ok: true })
    board = await loadTaskBoard(admin, TZ)
    expect([...board.today, ...board.week, ...board.later].map((t) => t.id)).not.toContain(id)
    expect(await updateTask({ taskId: id, action: 'complete' })).toMatchObject({ ok: false })
    expect(await updateTask({ taskId: id, action: 'reopen' })).toEqual({ ok: true })

    const detail = await loadTask(admin, id)
    expect(detail!.task.status).toBe('open')
    expect(detail!.history.map((h) => h.action)).toEqual(['task_reopen', 'task_complete', 'task_snooze', 'task_assign', 'task_create'])
    expect((await audits('admin_task', id)).every((a) => a.actor_id === admin)).toBe(true)
    expect(await loadTask(admin, 'not-a-task')).toBeNull()
  })

  it('incidents and weather holds create their own tasks, linked back', async () => {
    const o = await newOwner('45419', 'Tia')
    const w = await newWalker({ first: 'Tom' })
    const d = dayFromToday(9)
    const s = await shiftAt(o.hh, o.dog, at(d, '15:00'))
    expect((await claimAs(w, s)).ok).toBe(true)
    const inc = await withUser(w, (c) => rpc<{ incident_id: string }>(c, 'file_incident', [s, 'access_problem', 'urgent', 'The lockbox code does not work', [], null, null, null, null]))
    if (!inc.ok) throw new Error(inc.message)
    const incId = inc.data.incident_id
    signIn(admin)
    const hold = await declareWeatherHold({ starts: `${d}T06:00`, ends: `${d}T07:00`, reason: 'Freezing rain' })
    const holdId = hold.ok ? hold.data!.holdId : ''
    const board = await loadTaskBoard(admin, TZ)
    const all = [...board.today, ...board.week, ...board.later]
    expect(all.find((t) => t.incidentId === incId)).toMatchObject({ kind: 'incident' })
    expect(all.find((t) => t.weatherHoldId === holdId)).toMatchObject({ kind: 'weather_hold' })
  })
})
