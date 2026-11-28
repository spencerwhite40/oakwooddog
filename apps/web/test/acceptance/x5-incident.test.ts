import { describe, expect, it } from 'vitest'
import { call, claimAs, key, newAdmin, newWalker, one, q, readyOwner, shiftAt, signIn, tok } from './fixtures'

// Scenario: an incident (G2, P-24). A walker's emergency report from the app reaches the admins by text and
// email within 5 seconds; nobody acknowledging it within incidents.ackMinutes escalates it to the on-call phone
// through the cron route; an admin resolves it, and after that nothing about it can change. No keys are set, so
// text and email go to the in-memory dev transports, which record what a real provider would have been given.
// The escalation sweep reads the database clock, so the report's created_at is moved back rather than the clock.

process.env.ADMIN_ALERT_EMAIL = 'alerts@example.test'
const { resetEnv } = await import('@/lib/env')
resetEnv()
const { getConfig } = await import('@/lib/config')
const { devSms, clearDevSms } = await import('@/lib/sms')
const { devOutbox, clearDevOutbox } = await import('@/lib/mail')
const { acknowledgeIncident, recordIncidentAction, resolveIncident } = await import('@/server/adminIncidentActions')
const incidentsRoute = await import('@/app/api/walker/incidents/route')
const escalateRoute = await import('@/app/api/cron/incidents/route')

const ONCALL = '+15135550199'

describe('incident', () => {
  it('alerts admins within 5 seconds, escalates when unacknowledged, and is fixed once resolved', async () => {
    expect((await getConfig()).incidents.ackMinutes).toBe(5)
    const admin = await newAdmin('+15135550123')
    const o = await readyOwner()
    const w = await newWalker()
    const shift = await shiftAt(o.household, o.dogs, new Date(Date.now() + 48 * 3_600_000))
    expect(await claimAs(w, shift)).toMatchObject({ ok: true })
    clearDevSms()
    clearDevOutbox()

    const t0 = performance.now()
    const r = await call(incidentsRoute.POST, {
      token: tok(w),
      key: key(),
      body: { shiftId: shift, type: 'dog_injury', severity: 'emergency', note: 'Cut paw on glass, bleeding. Heading to the vet on Far Hills.' },
    })
    const ms = performance.now() - t0
    expect(r.status).toBe(201)
    const id = r.json.data.incident_id as string
    const sms = devSms().filter((m) => m.tag === 'incident_reported')
    expect(sms.map((m) => m.to)).toEqual(['+15135550123'])
    expect(sms[0]!.body).toMatch(/^EMERGENCY\. /)
    expect(sms[0]!.body).toContain(`/admin/incidents/${id}`)
    expect(devOutbox().filter((m) => m.tag === 'incident_reported').map((m) => m.to)).toEqual(['alerts@example.test'])
    expect(ms).toBeLessThan(5000)
    console.info(`[x5] report to admin text and email: ${Math.round(ms)} ms`)
    expect(await one(`select processed_at is not null sent from public.notification_outbox where dedupe_key = $1`, [`incident:${id}`])).toEqual({ sent: true })

    // A resend from the app's offline queue is the same report and alerts nobody again.
    const before = devSms().length
    const dup = await call(incidentsRoute.POST, { token: tok(w), body: { shiftId: shift, type: 'dog_injury', severity: 'emergency', note: 'again', clientRef: (await one(`select client_ref from public.incidents where id = $1`, [id])).client_ref } })
    expect(dup.json).toMatchObject({ ok: true, duplicate: true, incidentId: id })
    expect(devSms().length).toBe(before)

    // Not yet past the acknowledgement window: nothing. Past it: the on-call phone, once.
    const cron = () => call(escalateRoute.POST, { token: process.env.CRON_SECRET!, method: 'POST' })
    await q(`update public.incidents set created_at = now() - interval '4 minutes' where id = $1`, [id])
    expect((await cron()).json).toMatchObject({ ok: true, result: { escalated: 0 } })
    await q(`update public.incidents set created_at = now() - interval '6 minutes' where id = $1`, [id])
    expect((await cron()).json).toMatchObject({ ok: true, result: { escalated: 1, sms: 1 } })
    expect(devSms().filter((m) => m.tag === 'incident_unacknowledged').map((m) => m.to)).toEqual([ONCALL])
    expect((await cron()).json).toMatchObject({ result: { escalated: 0 } })

    // The admin acknowledges, works it, and resolves it.
    signIn(admin)
    expect(await acknowledgeIncident(id)).toEqual({ ok: true })
    expect(await recordIncidentAction({ incidentId: id, kind: 'note', body: 'Called the owner, vet visit booked.' })).toEqual({ ok: true })
    expect(await resolveIncident({ incidentId: id, outcome: 'vet_visit', note: 'Stitches, recovering at home.' })).toMatchObject({ ok: true })
    expect(await one(`select status, resolution_note from public.incidents where id = $1`, [id])).toEqual({ status: 'resolved', resolution_note: 'Stitches, recovering at home.' })

    // After resolution nothing can change: not through the admin actions, and not by a direct update.
    expect(await recordIncidentAction({ incidentId: id, kind: 'note', body: 'One more thing' })).toMatchObject({ ok: false })
    expect(await resolveIncident({ incidentId: id, outcome: 'handled', note: 'Changed my mind' })).toMatchObject({ ok: false })
    await expect(q(`update public.incidents set note = 'edited' where id = $1`, [id])).rejects.toThrow(/RESOLVED_IMMUTABLE/)
    expect(await one(`select note, status from public.incidents where id = $1`, [id])).toMatchObject({ status: 'resolved', note: expect.stringContaining('Cut paw') })
  })
})
