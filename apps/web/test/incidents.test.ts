import { randomUUID } from 'node:crypto'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { at, audits, bearer, claimAs, dayFromToday, newAdmin, newOwner, newWalker, outboxRows, q, shiftAt, signIn } from './ops.fixtures'

// G2 / WP-4.12 server side and WP-4.13 / D-03 / P-24.

const { POST } = await import('@/app/api/walker/incidents/route')
const cron = await import('@/app/api/cron/incidents/route')
const { runIncidentEscalation, loadIncident, loadIncidents } = await import('@/server/incidents')
const { acknowledgeIncident, recordIncidentAction, resolveIncident, linkIncidentTicket } = await import('@/server/adminIncidentActions')
const { INCIDENT_TYPES, INCIDENT_CHECKLISTS, INCIDENT_LABELS } = await import('@/lib/incidentTypes')
const { IncidentChecklist } = await import('@/components/admin/ops/IncidentChecklist')
const { devSms, clearDevSms } = await import('@/lib/sms')
const { devOutbox, clearDevOutbox } = await import('@/lib/mail')
const { withUser, withService, rpc } = await import('@/lib/db')
const { ToastProvider } = await import('@opc/ui')

let admin: string
let walker: string
let other: string
let home: Awaited<ReturnType<typeof newOwner>>
let shift: string

const post = (body: unknown, auth?: string) =>
  POST(new Request('http://localhost/api/walker/incidents', { method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify(body) }))

const report = (over: Record<string, unknown> = {}) => ({ shiftId: shift, type: 'dog_injury', severity: 'emergency', note: 'Biscuit is limping badly after a fall.', lat: 39.718, lng: -84.177, ...over })

beforeAll(async () => {
  admin = await newAdmin('5135550123')
  walker = await newWalker({ first: 'Rae' })
  other = await newWalker({ first: 'Otto' })
  home = await newOwner()
  shift = await shiftAt(home.hh, home.dog, new Date(Date.now() + 3 * 3_600_000))
  expect((await claimAs(walker, shift)).ok).toBe(true)
})
beforeEach(() => {
  clearDevSms()
  clearDevOutbox()
  signIn(null)
})

describe('WP-4.12 report a problem', () => {
  it('an emergency report reaches admin by SMS and email within 5 seconds', async () => {
    const t0 = Date.now()
    const res = await post(report(), bearer(walker))
    const elapsed = Date.now() - t0
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body).toMatchObject({ ok: true, duplicate: false })
    expect(elapsed).toBeLessThan(5000)
    expect(devSms()).toEqual([expect.objectContaining({ to: '+15135550123', tag: 'incident_reported' })])
    expect(devSms()[0]!.body).toMatch(/EMERGENCY/)
    expect(devOutbox().some((m) => m.to === 'admin@example.test' && m.tag === 'incident_reported')).toBe(true)
    // The dispatcher will not send it a second time.
    const row = (await outboxRows('incident_reported')).find((r) => r.dedupe_key === `incident:${body.incidentId}`)!
    expect(row).toMatchObject({ audience: 'admins', status: 'sent' })
    const i = (await q(`select reporter_id, lat, lng, status, severity from public.incidents where id = $1`, [body.incidentId]))[0]
    expect(i).toMatchObject({ reporter_id: walker, status: 'open', severity: 'emergency', lat: 39.718, lng: -84.177 })
    // An admin task is created with it.
    expect(await q(`select kind from public.admin_tasks where incident_id = $1`, [body.incidentId])).toEqual([{ kind: 'incident' }])
  })

  it('works with the web session cookie too, and an info report emails without texting', async () => {
    signIn(walker)
    const res = await post(report({ type: 'other', severity: 'info', note: 'Gate latch is loose.' }))
    expect(res.status).toBe(201)
    expect(devSms()).toHaveLength(0)
    expect(devOutbox().filter((m) => m.tag === 'incident_reported')).toHaveLength(1)
  })

  it('refuses no session, owners, someone else’s walk and bad input', async () => {
    expect((await post(report())).status).toBe(401)
    expect((await post(report(), 'Bearer not-a-token')).status).toBe(401)
    expect((await post(report(), bearer(home.owner))).status).toBe(403)
    expect((await post(report(), bearer(other))).status).toBe(403)
    const bad = await post(report({ type: 'alien_abduction' }), bearer(walker))
    expect(bad.status).toBe(400)
    expect((await bad.json()).fields.type).toBeTruthy()
    const path = await post(report({ photos: ['../../etc/passwd'] }), bearer(walker))
    expect(path.status).toBe(400)
  })

  it('a report queued offline and sent twice arrives once', async () => {
    const clientRef = randomUUID()
    const queuedAt = new Date(Date.now() - 10 * 60_000).toISOString()
    const first = await (await post(report({ clientRef, clientReportedAt: queuedAt, severity: 'urgent' }), bearer(walker))).json()
    const res2 = await post(report({ clientRef, clientReportedAt: queuedAt, severity: 'urgent' }), bearer(walker))
    expect(res2.status).toBe(200)
    const second = await res2.json()
    expect(second).toMatchObject({ ok: true, duplicate: true, incidentId: first.incidentId })
    expect(await q(`select count(*)::int n from public.incidents where client_ref = $1`, [clientRef])).toEqual([{ n: 1 }])
    expect(devSms()).toHaveLength(1)
    const i = (await q(`select client_reported_at from public.incidents where id = $1`, [first.incidentId]))[0]
    expect(new Date(i.client_reported_at).toISOString()).toBe(queuedAt)
  })
})

describe('G2 escalation', () => {
  it('escalates an unacknowledged urgent report at 5 minutes, not at 4, and only once', async () => {
    const make = async (severity: string, ageSec: number) => {
      const r = await withUser(walker, (c) => rpc<{ incident_id: string }>(c, 'file_incident', [shift, 'dog_loose', severity, 'Slipped the harness', [], null, null, null, null]))
      if (!r.ok) throw new Error(r.message)
      await q(`update public.incidents set created_at = now() - make_interval(secs => $2) where id = $1`, [r.data.incident_id, ageSec])
      return r.data.incident_id
    }
    await q(`update public.incidents set escalated_at = now() where escalated_at is null`)
    const four = await make('urgent', 4 * 60)
    const info = await make('info', 10 * 60)
    clearDevSms()
    expect(await runIncidentEscalation()).toEqual({ escalated: 0, sms: 0 })

    await q(`update public.incidents set created_at = now() - interval '5 minutes 1 second' where id = $1`, [four])
    const acked = await make('emergency', 6 * 60)
    signIn(admin)
    expect(await acknowledgeIncident(acked)).toEqual({ ok: true })
    const r = await runIncidentEscalation()
    expect(r).toEqual({ escalated: 1, sms: 1 })
    expect(devSms()).toEqual([expect.objectContaining({ to: '+15135550199', tag: 'incident_unacknowledged' })])
    const rows = await q(`select id, escalated_at from public.incidents where id = any ($1::uuid[])`, [[four, info, acked]])
    expect(rows.find((x) => x.id === four).escalated_at).not.toBeNull()
    expect(rows.find((x) => x.id === info).escalated_at).toBeNull()
    expect(rows.find((x) => x.id === acked).escalated_at).toBeNull()
    expect((await q(`select kind from public.incident_actions where incident_id = $1 order by id`, [four])).map((a) => a.kind)).toEqual(['reported', 'escalated'])
    expect(await runIncidentEscalation()).toEqual({ escalated: 0, sms: 0 })
  })

  it('the cron route needs the secret', async () => {
    expect((await cron.GET(new Request('http://localhost/api/cron/incidents'))).status).toBe(401)
    const ok = await cron.GET(new Request('http://localhost/api/cron/incidents', { headers: { authorization: 'Bearer test-cron-secret-0123456789' } }))
    expect(ok.status).toBe(200)
    expect(await ok.json()).toMatchObject({ ok: true, job: 'incidents' })
  })
})

describe('D-03 incident screen and P-24', () => {
  it('every incident type has a label and a checklist, matching the SQL list, and the checklist renders', async () => {
    const sqlTypes = (await q(`select public.incident_types() as t`))[0].t
    expect([...INCIDENT_TYPES].sort()).toEqual([...sqlTypes].sort())
    for (const t of INCIDENT_TYPES) {
      expect(INCIDENT_LABELS[t]).toBeTruthy()
      expect(INCIDENT_CHECKLISTS[t].length).toBeGreaterThan(1)
      const html = renderToStaticMarkup(createElement(ToastProvider, null, createElement(IncidentChecklist, { incidentId: randomUUID(), type: t, done: [], locked: false })))
      for (const item of INCIDENT_CHECKLISTS[t]) expect(html).toContain(item.replace(/'/g, '&#x27;').replace(/’/g, '’'))
    }
  })

  it('shows the timeline, people and countdown; acknowledging, messaging and calling are logged', async () => {
    const r = await withUser(walker, (c) => rpc<{ incident_id: string }>(c, 'file_incident', [shift, 'bite', 'urgent', 'A dog ran up and Biscuit nipped it', ['inc/a.jpg'], 39.7, -84.1, null, null]))
    if (!r.ok) throw new Error(r.message)
    const id = r.data.incident_id
    const d = await loadIncident(admin, id, 5)
    expect(d).toMatchObject({ type: 'bite', status: 'open', photos: ['inc/a.jpg'], walker: { id: walker }, household: { ownerId: home.owner } })
    expect(new Date(d!.escalatesAt!).getTime() - new Date(d!.createdAt).getTime()).toBe(5 * 60_000)
    expect((await loadIncidents(admin)).some((x) => x.id === id)).toBe(true)

    signIn(admin)
    expect(await acknowledgeIncident(id)).toEqual({ ok: true })
    expect(await acknowledgeIncident(id)).toMatchObject({ ok: false })
    expect(await recordIncidentAction({ incidentId: id, kind: 'call_owner' })).toEqual({ ok: true })
    expect(await recordIncidentAction({ incidentId: id, kind: 'owner_message', body: 'Biscuit is fine. We will call you shortly.' })).toEqual({ ok: true })
    expect(await recordIncidentAction({ incidentId: id, kind: 'walker_message', body: 'Thanks Rae, stay with Biscuit.' })).toEqual({ ok: true })
    expect(await recordIncidentAction({ incidentId: id, kind: 'checklist', item: INCIDENT_CHECKLISTS.bite[0], done: true })).toEqual({ ok: true })
    expect((await recordIncidentAction({ incidentId: id, kind: 'owner_message', body: '' })).ok).toBe(false)
    const owner = (await outboxRows('incident_owner_update')).find((o) => o.data.incident_id === id)!
    expect(owner).toMatchObject({ user_id: home.owner, data: { body: 'Biscuit is fine. We will call you shortly.' } })
    expect((await outboxRows('incident_walker_update')).some((o) => o.user_id === walker && o.data.incident_id === id)).toBe(true)
    const after = await loadIncident(admin, id, 5)
    expect(after!.escalatesAt).toBeNull()
    expect(after!.ownerNotifiedAt).not.toBeNull()
    expect(after!.actions.map((a) => a.kind)).toEqual(['reported', 'acknowledged', 'call_owner', 'owner_message', 'walker_message', 'checklist'])

    const ticket = (await q(`insert into public.support_tickets (user_id, email, topic, subject) values ($1, 'o@example.test', 'walk', 'About the bite') returning id`, [home.owner]))[0].id
    expect(await linkIncidentTicket(id, ticket)).toEqual({ ok: true })
    expect((await loadIncident(admin, id, 5))!.supportTicketId).toBe(ticket)
  })

  it('resolving closes the task, makes the follow-up, notifies both sides, and then refuses every edit', async () => {
    const r = await withUser(walker, (c) => rpc<{ incident_id: string }>(c, 'file_incident', [shift, 'property', 'info', 'Planter knocked over', [], null, null, null, null]))
    if (!r.ok) throw new Error(r.message)
    const id = r.data.incident_id
    signIn(admin)
    expect((await resolveIncident({ incidentId: id, outcome: 'handled', note: '' })).ok).toBe(false)
    const done = await resolveIncident({ incidentId: id, outcome: 'insurer_notified', note: 'Owner fine with it. Insurer told.', followUp: true, notify: true })
    expect(done.ok).toBe(true)
    const tasks = await q(`select kind, status from public.admin_tasks where incident_id = $1 order by created_at`, [id])
    expect(tasks).toEqual([
      { kind: 'incident', status: 'done' },
      { kind: 'incident_follow_up', status: 'open' },
    ])
    const told = (await outboxRows('incident_resolved')).filter((o) => o.data.incident_id === id).map((o) => o.user_id).sort()
    expect(told).toEqual([home.owner, walker].sort())
    expect((await audits('incident', id)).at(-1)).toMatchObject({ action: 'resolve_incident', reason: 'Owner fine with it. Insurer told.' })

    expect(await recordIncidentAction({ incidentId: id, kind: 'note', body: 'One more thing' })).toMatchObject({ ok: false, message: expect.stringMatching(/resolved/) })
    expect(await acknowledgeIncident(id)).toMatchObject({ ok: false })
    expect(await resolveIncident({ incidentId: id, outcome: 'other', note: 'Again' })).toMatchObject({ ok: false, message: expect.stringMatching(/resolved/) })
    expect(await linkIncidentTicket(id, null)).toMatchObject({ ok: false })
    // Not even a direct write as an admin, or as the service role.
    await expect(withUser(admin, (c) => c.query(`update public.incidents set note = 'changed' where id = $1`, [id]))).rejects.toThrow(/RESOLVED_IMMUTABLE/)
    await expect(withService((c) => c.query(`delete from public.incidents where id = $1`, [id]))).rejects.toThrow(/RESOLVED_IMMUTABLE/)
    await expect(withService((c) => c.query(`update public.incident_actions set body = 'x' where incident_id = $1`, [id]))).rejects.toThrow()
  })

  it('a walker hurt on a walk loses no pay and gets no strike; the next 24 hours re-open for cover', async () => {
    const hurt = await newWalker({ first: 'Hurt' })
    const soon = await shiftAt(home.hh, home.dog, new Date(Date.now() + 2.5 * 3_600_000))
    const later = await shiftAt(home.hh, home.dog, at(dayFromToday(3), '12:00'))
    expect((await claimAs(hurt, soon)).ok).toBe(true)
    expect((await claimAs(hurt, later)).ok).toBe(true)
    // A late-cancel strike already on the walk (for example a release tried in a panic) is voided too.
    await q(`insert into public.strikes (walker_id, shift_id, kind) values ($1, $2, 'late_cancel')`, [hurt, soon])
    await q(`insert into public.deductions (walker_id, shift_id, amount_cents, reason) values ($1, $2, 1000, 'late_cancel')`, [hurt, soon])

    const res = await post({ shiftId: soon, type: 'walker_hurt', severity: 'urgent', note: 'Twisted my ankle on the way, cannot walk.' }, bearer(hurt))
    expect(res.status).toBe(201)
    expect((await res.json()).released).toBe(1)
    const s1 = (await q(`select state, walker_id from public.shifts where id = $1`, [soon]))[0]
    expect(s1).toEqual({ state: 'open', walker_id: null })
    expect((await q(`select state from public.shifts where id = $1`, [later]))[0].state).toBe('claimed')
    expect(await q(`select 1 from public.strikes where walker_id = $1 and voided_at is null`, [hurt])).toHaveLength(0)
    expect(await q(`select 1 from public.deductions where walker_id = $1 and waived_at is null`, [hurt])).toHaveLength(0)
    expect((await q(`select kind from public.admin_tasks where shift_id = $1 and kind = 'book_replacement'`, [soon])).length).toBe(1)
    const ev = await q(`select event, payload from public.shift_events where shift_id = $1 and event = 'released_no_penalty'`, [soon])
    expect(ev[0].payload).toMatchObject({ reason: 'walker_injury', penalized: false })
    expect((await q(`select status from public.profiles where id = $1`, [hurt]))[0].status).toBe('active')
  })
})

describe('the walker app sends a report', () => {
  it('accepts the app token and idempotency key, and files a resend once', async () => {
    const { devTokens } = await import('@/lib/walkerToken')
    const auth = `Bearer ${devTokens(walker).accessToken}`
    const send = () =>
      POST(
        new Request('http://localhost/api/walker/incidents', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: auth, 'idempotency-key': 'app-report-key-0001' },
          body: JSON.stringify({ shiftId: shift, type: 'access_problem', severity: 'urgent', note: 'The lockbox code does not work.', photos: [] }),
        }),
      )
    const first = await send()
    expect(first.status).toBe(201)
    const a = await first.json()
    expect(a.data.incident_id).toBe(a.incidentId)
    const b = await (await send()).json()
    expect(b).toMatchObject({ ok: true, duplicate: true, data: { incident_id: a.incidentId } })
  })
})
