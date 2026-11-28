'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { rpc, withUser } from '@/lib/db'
import { localInputToUtc } from './weatherHolds'
import { fail, issuesToFields, type ActionResult } from './adminTypes'

const refresh = (id?: string) => {
  revalidatePath('/admin/tasks')
  if (id) revalidatePath(`/admin/tasks/${id}`)
  revalidatePath('/admin')
}

const createInput = z.object({
  title: z.string().trim().min(3, 'Give the task a title').max(200),
  note: z.string().trim().max(2000).optional(),
  due: z.string().trim().optional(),
  assignee: z.string().uuid().or(z.literal('')).optional(),
})
export type CreateTaskInput = z.input<typeof createInput>

/** D-11 manual task. */
export async function createTask(input: CreateTaskInput): Promise<ActionResult<{ taskId: string }>> {
  const s = await requireAdmin()
  const v = createInput.safeParse(input)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  const tz = (await getConfig()).timezone
  const due = v.data.due ? localInputToUtc(v.data.due, tz) : null
  if (v.data.due && !due) return fail('Check the highlighted fields.', { due: 'Pick a date and time' })
  const r = await withUser(s.userId, (c) => rpc<{ task_id: string }>(c, 'admin_create_task', [v.data.title, v.data.note || null, due, v.data.assignee || null, null, null]))
  if (!r.ok) return fail(r.message)
  refresh()
  return { ok: true, data: { taskId: r.data.task_id } }
}

const updateInput = z.discriminatedUnion('action', [
  z.object({ taskId: z.string().uuid(), action: z.literal('complete'), note: z.string().trim().max(2000).optional() }),
  z.object({ taskId: z.string().uuid(), action: z.literal('dismiss'), note: z.string().trim().max(2000).optional() }),
  z.object({ taskId: z.string().uuid(), action: z.literal('reopen') }),
  z.object({ taskId: z.string().uuid(), action: z.literal('snooze'), until: z.string().trim().min(1, 'Pick when it comes back') }),
  z.object({ taskId: z.string().uuid(), action: z.literal('assign'), assignee: z.string().uuid().or(z.literal('')) }),
])
export type UpdateTaskInput = z.input<typeof updateInput>

/** Complete, dismiss, reopen, snooze or assign. Each writes an audit row in the SQL function. */
export async function updateTask(input: UpdateTaskInput): Promise<ActionResult> {
  const s = await requireAdmin()
  const v = updateInput.safeParse(input)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  const d = v.data
  let until: Date | null = null
  if (d.action === 'snooze') {
    until = /^\d+h$/.test(d.until) ? new Date(Date.now() + Number(d.until.slice(0, -1)) * 3_600_000) : localInputToUtc(d.until, (await getConfig()).timezone)
    if (!until) return fail('Check the highlighted fields.', { until: 'Pick a date and time' })
  }
  const note = 'note' in d ? d.note || null : null
  const assignee = d.action === 'assign' ? d.assignee || null : null
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_update_task', [d.taskId, d.action, until, assignee, note]))
  if (!r.ok) return fail(r.message, d.action === 'snooze' ? { until: r.message } : undefined)
  refresh(d.taskId)
  return { ok: true }
}
