import { beforeAll, describe, expect, it } from 'vitest'

const { db } = await import('@/lib/db')
const { dispatchOutbox } = await import('@/lib/notify')

const q = async (text: string, params: unknown[] = []) => (await db().query(text, params)).rows
let owner: string
const sent: string[] = []
const send = async (m: { tag?: string }) => {
  sent.push(m.tag ?? '')
  return { ok: true }
}

beforeAll(async () => {
  owner = (await q(`insert into auth.users (email, raw_user_meta_data) values ('quiet-owner@example.test', '{"first_name":"Quinn"}') returning id`))[0].id
  // Quiet from an hour ago to an hour from now, in Oakwood's time.
  await q(
    `insert into public.notification_settings (user_id, quiet_start, quiet_end)
     select $1, ((now() at time zone 'America/New_York') - interval '1 hour')::time, ((now() at time zone 'America/New_York') + interval '1 hour')::time`,
    [owner],
  )
})

describe('quiet hours', () => {
  it('holds an ordinary notice until quiet hours end, without counting an attempt', async () => {
    const [row] = await q(`insert into public.notification_outbox (user_id, kind, data) values ($1, 'credit_issued', '{"amount_cents": 500}') returning id`, [owner])
    const res = await dispatchOutbox({ send })
    expect(res.held).toBeGreaterThanOrEqual(1)
    const [after] = await q(`select processed_at, attempts, extract(epoch from send_after - now()) / 60 as mins from public.notification_outbox where id = $1`, [row.id])
    expect(after.processed_at).toBeNull()
    expect(after.attempts).toBe(0)
    expect(Number(after.mins)).toBeGreaterThan(50)
    expect(Number(after.mins)).toBeLessThan(70)
    expect(sent).not.toContain('credit_issued')
  })

  it('still sends an urgent walk-day notice', async () => {
    await q(`insert into public.notification_outbox (user_id, kind, data) values ($1, 'weather_hold', '{}')`, [owner])
    const res = await dispatchOutbox({ send })
    expect(res.held).toBe(0)
    const [r] = await q(`select processed_at from public.notification_outbox where user_id = $1 and kind = 'weather_hold'`, [owner])
    expect(r.processed_at).not.toBeNull()
  })
})
