'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth'
import { rpc, withUser } from '@/lib/db'
import { INCIDENT_OUTCOMES } from '@/lib/incidentTypes'
import { fail, issuesToFields, type ActionResult } from './adminTypes'

/**
 * D-03 and P-24 actions. Each goes through its SQL function, which checks the admin, refuses any change once
 * the incident is resolved (RESOLVED_IMMUTABLE), logs the step on the incident's timeline and writes the audit row.
 */

const id = z.string().uuid()
const refresh = (incident: string) => {
  revalidatePath('/admin/incidents')
  revalidatePath(`/admin/incidents/${incident}`)
  revalidatePath('/admin')
}

export async function acknowledgeIncident(incidentId: string): Promise<ActionResult> {
  const s = await requireAdmin()
  if (!id.safeParse(incidentId).success) return fail('Incident not found.')
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_acknowledge_incident', [incidentId]))
  if (!r.ok) return fail(r.message)
  refresh(incidentId)
  return { ok: true }
}

const actionInput = z.object({
  incidentId: id,
  kind: z.enum(['note', 'checklist', 'owner_message', 'walker_message', 'call_owner', 'call_walker']),
  body: z.string().trim().max(2000).optional(),
  item: z.string().trim().max(200).optional(),
  done: z.boolean().optional(),
})
export type IncidentActionInput = z.input<typeof actionInput>

export async function recordIncidentAction(input: IncidentActionInput): Promise<ActionResult> {
  const s = await requireAdmin()
  const v = actionInput.safeParse(input)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  const { incidentId, kind, body, item, done } = v.data
  if ((kind === 'note' || kind === 'owner_message' || kind === 'walker_message') && !body) return fail('Write the message first.', { body: 'Write the message first' })
  if (kind === 'checklist' && !item) return fail('Pick a checklist step.')
  const data = kind === 'checklist' ? { item, done: done ?? true } : {}
  const text = kind === 'checklist' ? item : body
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_incident_action', [incidentId, kind, text ?? null, data]))
  if (!r.ok) return fail(r.message, kind === 'checklist' ? undefined : { body: r.message })
  refresh(incidentId)
  return { ok: true }
}

export async function linkIncidentTicket(incidentId: string, ticketId: string | null): Promise<ActionResult> {
  const s = await requireAdmin()
  if (!id.safeParse(incidentId).success || (ticketId !== null && !id.safeParse(ticketId).success)) return fail('Pick a ticket.')
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_link_incident_ticket', [incidentId, ticketId]))
  if (!r.ok) return fail(r.message)
  refresh(incidentId)
  return { ok: true }
}

const resolveInput = z.object({
  incidentId: id,
  outcome: z.enum(INCIDENT_OUTCOMES.map((o) => o.value) as [string, ...string[]], { message: 'Pick the outcome' }),
  note: z.string().trim().min(3, 'Add a resolution note').max(2000),
  followUp: z.boolean().default(false),
  notify: z.boolean().default(false),
})
export type ResolveIncidentInput = z.input<typeof resolveInput>

/** P-24. After this the incident cannot change. */
export async function resolveIncident(input: ResolveIncidentInput): Promise<ActionResult<{ followUpTaskId: string | null }>> {
  const s = await requireAdmin()
  const v = resolveInput.safeParse(input)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  const d = v.data
  const r = await withUser(s.userId, (c) => rpc<{ follow_up_task_id: string | null }>(c, 'admin_resolve_incident', [d.incidentId, d.outcome, d.note, d.followUp, d.notify]))
  if (!r.ok) return fail(r.message, r.code === 'REASON_REQUIRED' ? { note: r.message } : undefined)
  refresh(d.incidentId)
  revalidatePath('/admin/tasks')
  return { ok: true, data: { followUpTaskId: r.data.follow_up_task_id } }
}
