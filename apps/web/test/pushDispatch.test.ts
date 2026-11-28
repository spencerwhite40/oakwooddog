import { beforeAll, describe, expect, it } from 'vitest'

const { db } = await import('@/lib/db')
const { dispatchOutbox } = await import('@/lib/notify')
const { fakePushOutbox } = await import('@/lib/push')

const q = async (text: string, params: unknown[] = []) => (await db().query(text, params)).rows
const send = async () => ({ ok: true })
let walker: string
let muted: string

beforeAll(async () => {
  walker = (await q(`insert into auth.users (email, raw_user_meta_data) values ('push-walker@example.test', '{"first_name":"Pia","role":"walker"}') returning id`))[0].id
  muted = (await q(`insert into auth.users (email, raw_user_meta_data) values ('push-muted@example.test', '{"first_name":"Mo","role":"walker"}') returning id`))[0].id
  await q(`insert into public.push_tokens (user_id, token, platform) values ($1, 'ExponentPushToken[pia]', 'ios'), ($2, 'ExponentPushToken[mo]', 'android')`, [walker, muted])
  await q(`insert into public.notification_settings (user_id, push_enabled) values ($1, false)`, [muted])
})

describe('push from the outbox', () => {
  it('pushes a finished notice to the walker app and records it', async () => {
    await q(`insert into public.notification_outbox (user_id, kind, data) values ($1, 'shift_released_no_penalty', '{}')`, [walker])
    await dispatchOutbox({ send })
    expect(fakePushOutbox.some((m) => m.to === 'ExponentPushToken[pia]' && m.title === 'Shift changed')).toBe(true)
    const [n] = await q(`select push_status from public.notifications where user_id = $1 and kind = 'shift_released_no_penalty'`, [walker])
    expect(n.push_status).toBe('sent')
  })

  it('sends no push when the walker turned push off', async () => {
    await q(`insert into public.notification_outbox (user_id, kind, data) values ($1, 'shift_released_no_penalty', '{}')`, [muted])
    await dispatchOutbox({ send })
    expect(fakePushOutbox.some((m) => m.to === 'ExponentPushToken[mo]')).toBe(false)
    const [n] = await q(`select push_status from public.notifications where user_id = $1`, [muted])
    expect(n.push_status).toBe('muted')
  })
})
