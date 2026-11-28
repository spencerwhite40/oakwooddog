import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

// Set before the env is first read; the cron route compares against it.
process.env.CRON_SECRET = 'test-cron-secret-not-real'

const { db } = await import('@/lib/db')
const { clearDevOutbox, devOutbox } = await import('@/lib/mail')
const { dispatchOutbox, queueLifecycleEmails, MAX_ATTEMPTS } = await import('@/lib/notify')
const { GET } = await import('@/app/api/cron/notifications/route')

const user = async (email: string, meta: Record<string, string> = {}) =>
  (await db().query(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, { first_name: 'Jamie', ...meta }])).rows[0].id as string
const queue = async (userId: string | null, kind: string, data: Record<string, unknown> = {}, audience = 'user') =>
  Number((await db().query(`insert into public.notification_outbox (user_id, audience, kind, data) values ($1, $2, $3, $4) returning id`, [userId, audience, kind, data])).rows[0].id)
const row = async (id: number) => (await db().query(`select status, attempts, processed_at, sent_at, error from public.notification_outbox where id = $1`, [id])).rows[0]
const makeDue = (id: number) => db().query(`update public.notification_outbox set send_after = now() - interval '1 second' where id = $1`, [id])

let ownerId: string
let householdId: string

beforeAll(async () => {
  // Earlier test files leave rows and recent sign-ups behind; set them aside so counts here are exact.
  await db().query(`update public.notification_outbox set processed_at = now(), status = 'skipped' where processed_at is null`)
  await db().query(`update public.profiles set created_at = '2020-01-01'`)
  ownerId = await user('notify-owner@example.test')
  householdId = (await db().query(`select id from public.households where owner_id = $1`, [ownerId])).rows[0].id
})
beforeEach(() => clearDevOutbox())

describe('outbox dispatcher (WP-2.12)', () => {
  it('sends a pending row once and marks it sent', async () => {
    const id = await queue(ownerId, 'walker_approved')
    expect(await dispatchOutbox()).toMatchObject({ picked: 1, sent: 1 })
    expect(devOutbox()).toHaveLength(1)
    expect(devOutbox()[0]!).toMatchObject({ to: 'notify-owner@example.test', subject: expect.any(String), tag: 'walker_approved' })
    expect(devOutbox()[0]!.html).toMatch(/<html/i)
    const r = await row(id)
    expect(r).toMatchObject({ status: 'sent', attempts: 1, error: null })
    expect(r.sent_at).not.toBeNull()
    // A second run sends nothing more.
    expect(await dispatchOutbox()).toMatchObject({ picked: 0, sent: 0 })
    expect(devOutbox()).toHaveLength(1)
    // The in-app list got the row too.
    const inApp = (await db().query(`select kind, email_status, push_status, sms_status from public.notifications where user_id = $1 and data->>'outbox_id' = $2`, [ownerId, String(id)])).rows
    expect(inApp).toEqual([{ kind: 'walker_approved', email_status: 'sent', push_status: 'not_configured', sms_status: 'not_configured' }])
  })

  it('honours notification settings, but urgent walk updates always go', async () => {
    await db().query(`insert into public.notification_settings (user_id, muted_kinds) values ($1, '{credit_issued,walker_no_show}')`, [ownerId])
    const muted = await queue(ownerId, 'credit_issued', { amount_cents: 2500 })
    const urgent = await queue(ownerId, 'walker_no_show')
    expect(await dispatchOutbox()).toMatchObject({ picked: 2, sent: 1, skipped: 1 })
    expect(await row(muted)).toMatchObject({ status: 'skipped', error: 'muted by the user' })
    expect(await row(urgent)).toMatchObject({ status: 'sent' })
    expect(devOutbox().map((m) => m.tag)).toEqual(['walker_no_show'])
    // Turning email off entirely still lets urgent updates through.
    await db().query(`update public.notification_settings set email_enabled = false, muted_kinds = '{}' where user_id = $1`, [ownerId])
    const plain = await queue(ownerId, 'plan_paused')
    const urgent2 = await queue(ownerId, 'weather_hold')
    await dispatchOutbox()
    expect((await row(plain)).status).toBe('skipped')
    expect((await row(urgent2)).status).toBe('sent')
    await db().query(`delete from public.notification_settings where user_id = $1`, [ownerId])
  })

  it('retries a failed send with a growing delay, then marks it failed', async () => {
    const id = await queue(ownerId, 'plan_paused')
    const failing = async () => ({ ok: false })
    let calls = 0
    for (let i = 1; i <= MAX_ATTEMPTS; i++) {
      const res = await dispatchOutbox({
        send: async () => {
          calls++
          return failing()
        },
      })
      const r = await row(id)
      expect(r.attempts).toBe(i)
      if (i < MAX_ATTEMPTS) {
        expect(res).toMatchObject({ retrying: 1 })
        expect(r).toMatchObject({ status: 'pending', processed_at: null, error: 'email send failed' })
        // Not due again straight away.
        expect(await dispatchOutbox({ send: failing })).toMatchObject({ picked: 0 })
        await makeDue(id)
      } else {
        expect(res).toMatchObject({ failed: 1 })
        expect(r.status).toBe('failed')
        expect(r.processed_at).not.toBeNull()
      }
    }
    expect(calls).toBe(MAX_ATTEMPTS)
    const inApp = (await db().query(`select email_status from public.notifications where data->>'outbox_id' = $1`, [String(id)])).rows
    expect(inApp).toEqual([{ email_status: 'failed' }])
  })

  it('sends admin alerts to the admin address', async () => {
    await queue(null, 'unclaimed_alert', { shift_id: 'x' }, 'admins')
    expect(await dispatchOutbox()).toMatchObject({ sent: 1 })
    expect(devOutbox()[0]!.to).toBe('admin@example.test')
  })

  it('skips a deleted account', async () => {
    const gone = await user('notify-gone@example.test')
    await db().query(`update public.profiles set deleted_at = now() where id = $1`, [gone])
    const id = await queue(gone, 'walker_approved')
    await dispatchOutbox()
    expect(await row(id)).toMatchObject({ status: 'skipped', error: 'no recipient' })
    expect(devOutbox()).toHaveLength(0)
  })
})

describe('lifecycle emails', () => {
  it('queues one welcome per new owner, and none for walkers', async () => {
    const walker = await user('notify-walker@example.test', { role: 'walker' })
    const r = await queueLifecycleEmails()
    expect(r.welcome).toBe(1)
    expect(await queueLifecycleEmails()).toMatchObject({ welcome: 0 })
    const kinds = (await db().query(`select user_id, kind from public.notification_outbox where kind = 'welcome' and processed_at is null`)).rows
    expect(kinds).toEqual([{ user_id: ownerId, kind: 'welcome' }])
    expect(kinds.some((k) => k.user_id === walker)).toBe(false)
    await dispatchOutbox()
    expect(devOutbox().map((m) => m.subject)).toEqual([expect.stringMatching(/welcome/i)])
  })

  it('sends one intake reminder at 24 hours, only while intake is unfinished', async () => {
    const created = new Date((await db().query(`select created_at from public.profiles where id = $1`, [ownerId])).rows[0].created_at)
    expect((await queueLifecycleEmails(new Date(created.getTime() + 23 * 3600_000))).intakeReminders).toBe(0)
    expect((await queueLifecycleEmails(new Date(created.getTime() + 25 * 3600_000))).intakeReminders).toBe(1)
    expect((await queueLifecycleEmails(new Date(created.getTime() + 48 * 3600_000))).intakeReminders).toBe(0)
    await dispatchOutbox()
    expect(devOutbox().map((m) => m.tag)).toEqual(['intake_reminder'])

    // A second owner who finishes intake before the email goes out is not reminded.
    const done = await user('notify-done@example.test')
    const hh = (await db().query(`select id from public.households where owner_id = $1`, [done])).rows[0].id
    const at = new Date((await db().query(`select created_at from public.profiles where id = $1`, [done])).rows[0].created_at)
    expect((await queueLifecycleEmails(new Date(at.getTime() + 25 * 3600_000))).intakeReminders).toBe(1)
    await db().query(`insert into public.intake_progress (household_id, step, completed_at) values ($1, 8, now())`, [hh])
    clearDevOutbox()
    await dispatchOutbox()
    expect(devOutbox().map((m) => m.tag)).toEqual(['welcome'])
    const skipped = (await db().query(`select status, error from public.notification_outbox where kind = 'intake_reminder' and data->>'household_id' = $1`, [hh])).rows
    expect(skipped).toEqual([{ status: 'skipped', error: 'intake finished' }])
    expect(householdId).toBeTruthy()
  })
})

describe('cron route', () => {
  const call = (auth?: string) => GET(new Request('http://localhost/api/cron/notifications', { headers: auth ? { authorization: auth } : {} }))

  it('refuses a call without the bearer secret', async () => {
    expect((await call()).status).toBe(401)
    expect((await call('Bearer wrong')).status).toBe(401)
    expect((await call('test-cron-secret-not-real')).status).toBe(401)
  })

  it('runs the jobs and the dispatcher with it', async () => {
    await queue(ownerId, 'walker_approved')
    const res = await call('Bearer test-cron-secret-not-real')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ ok: true, dispatched: { sent: 1 } })
    expect(devOutbox()).toHaveLength(1)
  })
})
