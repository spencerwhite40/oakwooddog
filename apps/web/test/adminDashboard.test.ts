import { beforeAll, describe, expect, it } from 'vitest'
import { claimAs, newAdmin, newOwner, newWalker, q, shiftAt, signIn } from './ops.fixtures'

// D-01 dashboard: alert strip with incidents first, the four figures, the three tables and on-call status.

const { loadDashboard, orderAlerts } = await import('@/server/adminDashboard')
const { createTask } = await import('@/server/adminTaskActions')
const { getConfig } = await import('@/lib/config')
const { withUser, rpc } = await import('@/lib/db')

let admin: string

beforeAll(async () => {
  admin = await newAdmin('+15135550123')
})

describe('alert order', () => {
  it('puts incidents first (emergency, then urgent, unacknowledged before acknowledged), then holds, walks at risk and overdue tasks', () => {
    const inc = (id: string, severity: 'emergency' | 'urgent' | 'info', status: 'open' | 'acknowledged') => ({
      kind: 'incident' as const,
      id,
      severity,
      type: 'other',
      status,
      createdAt: '2026-12-01T10:00:00.000Z',
      escalatesAt: null,
      escalatedAt: null,
      dogs: null,
    })
    const out = orderAlerts([
      { kind: 'overdue_tasks', count: 2 },
      { kind: 'open_soon', count: 1, firstStart: '2026-12-01T12:00:00.000Z' },
      { kind: 'weather_hold', id: 'h', startsAt: '', endsAt: '', reason: 'Ice', zips: null },
      inc('u-ack', 'urgent', 'acknowledged'),
      inc('info', 'info', 'open'),
      inc('u-open', 'urgent', 'open'),
      inc('e-ack', 'emergency', 'acknowledged'),
    ])
    expect(out.map((a) => ('id' in a ? a.id : a.kind))).toEqual(['e-ack', 'u-open', 'u-ack', 'info', 'h', 'open_soon', 'overdue_tasks'])
  })
})

describe('loadDashboard', () => {
  it('shows the figures, the walks needing attention, tasks due today and the on-call status', async () => {
    const cfg = await getConfig()
    const o = await newOwner('45419', 'Dana')
    const w = await newWalker({ first: 'Dev' })
    const soon = await shiftAt(o.hh, o.dog, new Date(Date.now() + 2 * 3_600_000))
    const claimed = await shiftAt(o.hh, o.dog, new Date(Date.now() + 3 * 3_600_000))
    await shiftAt(o.hh, o.dog, new Date(Date.now() + 30 * 3_600_000))
    expect((await claimAs(w, claimed)).ok).toBe(true)
    const inc = await withUser(w, (c) => rpc<{ incident_id: string }>(c, 'file_incident', [claimed, 'dog_loose', 'emergency', 'Biscuit slipped the harness', [], null, null, null, null]))
    if (!inc.ok) throw new Error(inc.message)
    signIn(admin)
    const t = await createTask({ title: 'Ring the owner back' })
    await q(`insert into public.support_tickets (email, topic, subject, name) values ('someone@example.test', 'billing', 'Charged twice', 'Sam')`)

    const d = await loadDashboard(admin, cfg)
    expect(d.alerts[0]).toMatchObject({ kind: 'incident', id: inc.data.incident_id, severity: 'emergency', status: 'open', dogs: 'Biscuit' })
    expect(d.alerts[0]!.kind === 'incident' && d.alerts[0]!.escalatesAt).toBeTruthy()
    expect(d.alerts.map((a) => a.kind)).toContain('open_soon')
    expect(d.figures.openIncidents).toBe(1)
    expect(d.figures.openSoon).toBeGreaterThanOrEqual(1)
    expect(d.attention.map((a) => a.id)).toContain(soon)
    expect(d.attention.map((a) => a.id)).not.toContain(claimed)
    // Take per walker-hour: (2800 - 1167) * 60 / 35 = 2799 for each of today's walks at the posted pay.
    if (d.figures.todaysWalks > 0) expect(d.figures.takePerWalkerHourCents).toBe(2799)
    expect(d.tickets.map((x) => x.subject)).toContain('Charged twice')
    expect(d.tasks.map((x) => x.id)).toContain(t.ok ? t.data!.taskId : '')
    expect(d.onCall).toEqual({ phoneSet: true, adminPhones: 1 })
  })
})
