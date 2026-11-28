import 'server-only'
import { z } from 'zod'
import { renderNotification } from '@opc/core'
import { renderEmail } from '@/emails'
import type { Session } from '@/lib/auth'
import { rpc, withService, withUser, type RpcResult, type Tx } from '@/lib/db'
import { env } from '@/lib/env'
import { INCIDENT_SEVERITIES, INCIDENT_TYPES, incidentLabel } from '@/lib/incidentTypes'
import { adminAlertAddress, sendMail } from '@/lib/mail'
import { underLimit } from '@/lib/rateLimit'
import { sendSms } from '@/lib/sms'

/**
 * WP-4.12 server side and the G2 alerts. A walker files a report as themselves (file_incident under their
 * session, so the SQL checks it is their walk). The first alert goes out at once from here, not on the next
 * dispatcher run: SMS to every active admin with a phone (or the on-call phone when none has one) for urgent
 * and emergency reports, and email to the admin alert address for every report. The matching outbox row is
 * then marked sent so the dispatcher does not repeat it. The escalation cron texts the on-call phone for any
 * urgent or emergency report nobody acknowledged in incidents.ackMinutes.
 */

const photoPath = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .regex(/^[A-Za-z0-9/_.-]+$/, 'Photo paths are storage keys')
  .refine((p) => !p.includes('..') && !p.startsWith('/'), 'Photo paths are storage keys')

export const reportInput = z.object({
  shiftId: z.string().uuid().nullable().optional(),
  type: z.enum(INCIDENT_TYPES),
  severity: z.enum(INCIDENT_SEVERITIES),
  note: z.string().trim().min(1, 'Say what happened').max(4000),
  photos: z.array(photoPath).max(6).default([]),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  /** Set by the walker app when it queues a report offline; a resend with the same value returns the first report. */
  clientRef: z.string().uuid().nullable().optional(),
  clientReportedAt: z.string().datetime({ offset: true }).nullable().optional(),
})
export type ReportInput = z.input<typeof reportInput>

export type ReportResult =
  | { ok: true; incidentId: string; duplicate: boolean; released: number; alert: AlertResult | null }
  | { ok: false; code: string; message: string; fields?: Record<string, string> }

export type AlertResult = { sms: number; email: boolean }

const REPORTS_PER_HOUR = 30

export async function fileIncident(s: Session, raw: unknown): Promise<ReportResult> {
  if (s.role !== 'walker' && s.role !== 'admin') return { ok: false, code: 'FORBIDDEN', message: 'Walkers report problems from the walker app.' }
  const p = reportInput.safeParse(raw)
  if (!p.success) {
    const fields: Record<string, string> = {}
    for (const i of p.error.issues) fields[String(i.path[0] ?? 'form')] ??= i.message
    return { ok: false, code: 'INVALID_INPUT', message: 'Check the report and try again.', fields }
  }
  if (!(await underLimit('incident_report', s.userId, REPORTS_PER_HOUR, 3600))) {
    return { ok: false, code: 'RATE_LIMITED', message: 'Too many reports in a short time. Call us if this is an emergency.' }
  }
  const d = p.data
  const r = await withUser(s.userId, (c) =>
    rpc<{ incident_id: string; duplicate: boolean; released?: number }>(c, 'file_incident', [
      d.shiftId ?? null,
      d.type,
      d.severity,
      d.note,
      d.photos,
      d.lat ?? null,
      d.lng ?? null,
      d.clientRef ?? null,
      d.clientReportedAt ?? null,
    ]),
  )
  if (!r.ok) return r
  const alert = r.data.duplicate ? null : await alertIncidentNow(r.data.incident_id)
  return { ok: true, incidentId: r.data.incident_id, duplicate: r.data.duplicate, released: r.data.released ?? 0, alert }
}

type AlertFacts = { id: string; type: string; severity: string; dog: string | null; adminPhones: string[] }

async function alertFacts(c: Tx, id: string): Promise<AlertFacts | null> {
  const i = (
    await c.query(
      `select i.id, i.type, i.severity::text,
         (select string_agg(d.name, ', ' order by d.name) from public.shifts s join public.dogs d on d.id = any (s.dog_ids) where s.id = i.shift_id) as dog
       from public.incidents i where i.id = $1`,
      [id],
    )
  ).rows[0]
  if (!i) return null
  const phones = (await c.query(`select phone from public.profiles where role = 'admin' and status = 'active' and deleted_at is null and phone is not null order by created_at`)).rows
  return { id: i.id, type: i.type, severity: i.severity, dog: i.dog, adminPhones: phones.map((p) => p.phone as string) }
}

const consoleLink = (id: string) => `${env().SITE_URL}/admin/incidents/${id}`

async function markOutboxSent(c: Tx, dedupe: string, note: string) {
  await c.query(
    `update public.notification_outbox set status = 'sent', processed_at = now(), sent_at = now(), error = $2
      where dedupe_key = $1 and processed_at is null`,
    [dedupe, note],
  )
}

/** The first alert for a new report. Service role: reads admin phones and marks the system outbox row. */
export async function alertIncidentNow(id: string): Promise<AlertResult> {
  const f = await withService((c) => alertFacts(c, id))
  if (!f) return { sms: 0, email: false }
  const { title, body } = renderNotification('incident_reported', { type: incidentLabel(f.type) })
  const text = `${f.severity === 'emergency' ? 'EMERGENCY. ' : ''}${body}${f.dog ? ` Dog: ${f.dog}.` : ''} ${consoleLink(f.id)}`
  let sms = 0
  if (f.severity !== 'info') {
    const targets = f.adminPhones.length ? f.adminPhones : [env().ADMIN_ONCALL_PHONE].filter((x): x is string => Boolean(x))
    for (const to of [...new Set(targets)]) if ((await sendSms({ to, body: text, tag: 'incident_reported' })).ok) sms++
  }
  let email = false
  const to = adminAlertAddress()
  if (to) {
    const mail = await renderEmail('notice', { firstName: null, title: `${title}: ${incidentLabel(f.type)}`, body: text, link: consoleLink(f.id), linkLabel: 'Open the incident' })
    email = (await sendMail({ to, subject: mail.subject, text: mail.text, html: mail.html, tag: 'incident_reported' })).ok
  }
  if (email || sms) await withService((c) => markOutboxSent(c, `incident:${f.id}`, `sent at once: ${sms} sms, email ${email ? 'yes' : 'no'}`))
  return { sms, email }
}

export type EscalationResult = { escalated: number; sms: number } | { skipped: true }

/** Cron, every minute: escalate urgent and emergency reports not acknowledged in time, then text on-call. */
export async function runIncidentEscalation(): Promise<EscalationResult> {
  const found = await withService(async (c) => {
    if (!(await c.query(`select pg_try_advisory_xact_lock(hashtextextended('job:incidents', 0)) as ok`)).rows[0].ok) return null
    const n = (await c.query(`select public.escalate_incidents() as n`)).rows[0].n as number
    if (!n) return { ids: [] as string[], phones: [] as string[] }
    // escalate_incidents stamps escalated_at with now(), which is this transaction's start time.
    const ids = (await c.query(`select id from public.incidents where escalated_at = now() order by created_at`)).rows.map((r) => r.id as string)
    const phones = (await c.query(`select phone from public.profiles where role = 'admin' and status = 'active' and deleted_at is null and phone is not null order by created_at`)).rows.map(
      (r) => r.phone as string,
    )
    return { ids, phones }
  })
  if (!found) return { skipped: true }
  let sms = 0
  const oncall = env().ADMIN_ONCALL_PHONE
  const targets = oncall ? [oncall] : found.phones
  for (const id of found.ids) {
    const { body } = renderNotification('incident_unacknowledged', {})
    const text = `${body} ${consoleLink(id)}`
    let sent = 0
    for (const to of [...new Set(targets)]) if ((await sendSms({ to, body: text, tag: 'incident_unacknowledged' })).ok) sent++
    sms += sent
    const addr = adminAlertAddress()
    let email = false
    if (addr) {
      const mail = await renderEmail('notice', { firstName: null, title: 'Incident waiting', body: text, link: consoleLink(id), linkLabel: 'Open the incident' })
      email = (await sendMail({ to: addr, subject: mail.subject, text: mail.text, html: mail.html, tag: 'incident_unacknowledged' })).ok
    }
    if (sent || email) await withService((c) => markOutboxSent(c, `incident-esc:${id}`, `sent at once: ${sent} sms`))
  }
  return { escalated: found.ids.length, sms }
}

// ---------- D-03 reads ----------

export type IncidentListRow = {
  id: string
  type: string
  severity: 'info' | 'urgent' | 'emergency'
  status: 'open' | 'acknowledged' | 'resolved'
  createdAt: string
  acknowledgedAt: string | null
  escalatedAt: string | null
  resolvedAt: string | null
  reporter: string | null
  dogs: string | null
  owner: string | null
  shiftStart: string | null
}

export async function loadIncidents(adminId: string, filter: { status?: 'open' | 'resolved' | 'all' } = {}): Promise<IncidentListRow[]> {
  const status = filter.status ?? 'open'
  return withUser(adminId, async (c) =>
    (
      await c.query(
        `select i.id, i.type, i.severity::text, i.status::text, i.created_at, i.acknowledged_at, i.escalated_at, i.resolved_at,
           nullif(trim(concat_ws(' ', r.first_name, r.last_name)), '') as reporter,
           (select string_agg(d.name, ', ' order by d.name) from public.dogs d where d.id = any (s.dog_ids)) as dogs,
           nullif(trim(concat_ws(' ', o.first_name, o.last_name)), '') as owner, s.scheduled_start
         from public.incidents i
         left join public.profiles r on r.id = i.reporter_id
         left join public.shifts s on s.id = i.shift_id
         left join public.households h on h.id = s.household_id
         left join public.profiles o on o.id = h.owner_id
         where ($1 = 'all') or ($1 = 'open' and i.status <> 'resolved') or ($1 = 'resolved' and i.status = 'resolved')
         order by (i.status = 'resolved'), case i.severity when 'emergency' then 0 when 'urgent' then 1 else 2 end, i.created_at
         limit 200`,
        [status],
      )
    ).rows.map((r) => ({
      id: r.id,
      type: r.type,
      severity: r.severity,
      status: r.status,
      createdAt: iso(r.created_at)!,
      acknowledgedAt: iso(r.acknowledged_at),
      escalatedAt: iso(r.escalated_at),
      resolvedAt: iso(r.resolved_at),
      reporter: r.reporter,
      dogs: r.dogs,
      owner: r.owner,
      shiftStart: iso(r.scheduled_start),
    })),
  )
}

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null)

export type IncidentAction = { id: number; kind: string; body: string | null; data: Record<string, unknown>; actor: string | null; at: string }

export type IncidentDetail = IncidentListRow & {
  note: string
  photos: string[]
  lat: number | null
  lng: number | null
  outcome: string | null
  resolutionNote: string | null
  followUp: boolean
  ownerNotifiedAt: string | null
  clientReportedAt: string | null
  supportTicketId: string | null
  shift: { id: string; state: string; start: string; service: string; address: string | null; walkerId: string | null } | null
  reporterId: string
  reporterPhone: string | null
  reporterRole: string | null
  walker: { id: string; name: string | null; phone: string | null } | null
  household: {
    id: string
    ownerId: string
    ownerName: string | null
    ownerPhone: string | null
    ownerEmail: string | null
    emergencyName: string | null
    emergencyPhone: string | null
    vetAuthorized: boolean
    vetLimitCents: number | null
  } | null
  dogDetails: { name: string; microchip: string | null; vetName: string | null; vetPhone: string | null }[]
  actions: IncidentAction[]
  tickets: { id: string; subject: string; status: string }[]
  escalatesAt: string | null
}

export async function loadIncident(adminId: string, id: string, ackMinutes: number): Promise<IncidentDetail | null> {
  if (!z.string().uuid().safeParse(id).success) return null
  return withUser(adminId, async (c) => {
    const i = (
      await c.query(
        `select i.*, i.severity::text as sev, i.status::text as st,
           nullif(trim(concat_ws(' ', r.first_name, r.last_name)), '') as reporter, r.phone as reporter_phone, r.role::text as reporter_role
         from public.incidents i left join public.profiles r on r.id = i.reporter_id where i.id = $1`,
        [id],
      )
    ).rows[0]
    if (!i) return null
    const s = i.shift_id
      ? (
          await c.query(
            `select s.id, s.state::text, s.scheduled_start, s.walker_id, s.household_id, s.dog_ids, sv.name as service,
               concat_ws(', ', h.address1, h.city) as address, h.owner_id, h.emergency_contact_name, h.emergency_contact_phone,
               h.emergency_vet_authorized, h.emergency_vet_limit_cents,
               nullif(trim(concat_ws(' ', o.first_name, o.last_name)), '') as owner_name, o.phone as owner_phone, o.email as owner_email,
               nullif(trim(concat_ws(' ', w.first_name, w.last_name)), '') as walker_name, w.phone as walker_phone
             from public.shifts s join public.services sv on sv.id = s.service_id join public.households h on h.id = s.household_id
             join public.profiles o on o.id = h.owner_id left join public.profiles w on w.id = s.walker_id where s.id = $1`,
            [i.shift_id],
          )
        ).rows[0]
      : null
    const dogs = s
      ? (await c.query(`select name, microchip, vet_name, vet_phone from public.dogs where id = any ($1::uuid[]) order by name`, [s.dog_ids])).rows
      : []
    const actions = (
      await c.query(
        `select a.id, a.kind, a.body, a.data, a.created_at, nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') as actor
         from public.incident_actions a left join public.profiles p on p.id = a.actor_id where a.incident_id = $1 order by a.id`,
        [id],
      )
    ).rows
    const tickets = s
      ? (await c.query(`select id, subject, status::text from public.support_tickets where user_id = $1 order by created_at desc limit 20`, [s.owner_id])).rows
      : (await c.query(`select id, subject, status::text from public.support_tickets where user_id = $1 order by created_at desc limit 20`, [i.reporter_id])).rows
    const urgent = i.sev !== 'info'
    return {
      id: i.id,
      type: i.type,
      severity: i.sev,
      status: i.st,
      createdAt: iso(i.created_at)!,
      acknowledgedAt: iso(i.acknowledged_at),
      escalatedAt: iso(i.escalated_at),
      resolvedAt: iso(i.resolved_at),
      reporter: i.reporter,
      reporterId: i.reporter_id,
      reporterPhone: i.reporter_phone,
      reporterRole: i.reporter_role,
      dogs: dogs.map((d) => d.name).join(', ') || null,
      owner: s?.owner_name ?? null,
      shiftStart: iso(s?.scheduled_start),
      note: i.note,
      photos: i.photo_paths ?? [],
      lat: i.lat,
      lng: i.lng,
      outcome: i.outcome,
      resolutionNote: i.resolution_note,
      followUp: i.follow_up_needed,
      ownerNotifiedAt: iso(i.owner_notified_at),
      clientReportedAt: iso(i.client_reported_at),
      supportTicketId: i.support_ticket_id,
      shift: s ? { id: s.id, state: s.state, start: iso(s.scheduled_start)!, service: s.service, address: s.address || null, walkerId: s.walker_id } : null,
      walker: s?.walker_id ? { id: s.walker_id, name: s.walker_name, phone: s.walker_phone } : i.reporter_role === 'walker' ? { id: i.reporter_id, name: i.reporter, phone: i.reporter_phone } : null,
      household: s
        ? {
            id: s.household_id,
            ownerId: s.owner_id,
            ownerName: s.owner_name,
            ownerPhone: s.owner_phone,
            ownerEmail: s.owner_email,
            emergencyName: s.emergency_contact_name,
            emergencyPhone: s.emergency_contact_phone,
            vetAuthorized: Boolean(s.emergency_vet_authorized),
            vetLimitCents: s.emergency_vet_limit_cents,
          }
        : null,
      dogDetails: dogs.map((d) => ({ name: d.name, microchip: d.microchip, vetName: d.vet_name, vetPhone: d.vet_phone })),
      actions: actions.map((a) => ({ id: Number(a.id), kind: a.kind, body: a.body, data: a.data ?? {}, actor: a.actor, at: iso(a.created_at)! })),
      tickets: tickets.map((t) => ({ id: t.id, subject: t.subject, status: t.status })),
      escalatesAt: urgent && i.st === 'open' && !i.escalated_at ? new Date(new Date(i.created_at).getTime() + ackMinutes * 60_000).toISOString() : null,
    }
  })
}

/** For the API route: the RpcResult of acknowledging, used by tests and the console. */
export const acknowledgeAs = (adminId: string, id: string): Promise<RpcResult> => withUser(adminId, (c) => rpc(c, 'admin_acknowledge_incident', [id]))
