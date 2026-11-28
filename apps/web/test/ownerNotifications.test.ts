import { beforeAll, describe, expect, it } from 'vitest'
import { q, readyOwner, type Owner } from './payments.fixtures'

// WP-5.2: O-19 list, G-15 bell, O-15 preferences, deep links.

const { bellData, groupByDay, linkFor, listNotifications, loadPrefs, markAllRead, markRead, savePrefs, OWNER_MUTABLE } = await import('@/server/notifications')
const { dispatchOutbox, URGENT_KINDS } = await import('@/lib/notify')

const SHIFT = '11111111-2222-4333-8444-555555555555'
const THREAD = '99999999-8888-4777-8666-555555555555'

let owner: Owner
let other: Owner
beforeAll(async () => {
  owner = await readyOwner()
  other = await readyOwner()
  const add = (u: string, kind: string, data: object, ago: string) =>
    q(`insert into public.notifications (user_id, kind, title, body, data, created_at) values ($1, $2, 'T', 'B', $3, now() - $4::interval)`, [u, kind, data, ago])
  await add(owner.id, 'walk_started', { shift_id: SHIFT }, '5 minutes')
  await add(owner.id, 'chat_message', { thread_id: THREAD, shift_id: SHIFT }, '1 hour')
  await add(owner.id, 'receipt', { order_id: SHIFT }, '2 days')
  for (let i = 0; i < 4; i++) await add(owner.id, 'walk_complete', { shift_id: SHIFT }, `${3 + i} days`)
  await add(other.id, 'walk_complete', { shift_id: SHIFT }, '1 minute')
})

describe('deep links', () => {
  it('opens the walk, the live view, the message or the bill', () => {
    expect(linkFor('walk_started', { shift_id: SHIFT })).toBe(`/app/walks/${SHIFT}/live`)
    expect(linkFor('walk_complete', { shift_id: SHIFT })).toBe(`/app/walks/${SHIFT}`)
    expect(linkFor('rate_walker', { shift_id: SHIFT })).toBe(`/app/walks/${SHIFT}#rate`)
    expect(linkFor('chat_message', { thread_id: THREAD })).toBe(`/app/messages?thread=${THREAD}`)
    expect(linkFor('receipt', { order_id: SHIFT })).toBe('/app/billing')
    expect(linkFor('credit_issued', {})).toBe('/app/credit')
    expect(linkFor('chat_message', { thread_id: THREAD }, 'walker')).toBe(`/walker/messages?thread=${THREAD}`)
    // Only ids are used, never a link from the data.
    expect(linkFor('walk_complete', { shift_id: 'https://evil.example' })).toBeNull()
  })
})

describe('list, bell and read marks', () => {
  it('shows only the owner’s own, newest first, grouped by day', async () => {
    const all = await listNotifications(owner.session)
    expect(all).toHaveLength(7)
    expect(all[0]!.kind).toBe('walk_started')
    const groups = groupByDay(all)
    expect(groups[0]!.label).toBe('Today')
    expect(groups.flatMap((g) => g.items)).toHaveLength(7)
  })

  it('the bell has the unread count and the five latest', async () => {
    const b = await bellData(owner.session)
    expect(b.unread).toBe(7)
    expect(b.latest).toHaveLength(5)
  })

  it('marks one or all read, and never another person’s', async () => {
    const mine = (await listNotifications(owner.session))[0]!
    const theirs = (await listNotifications(other.session))[0]!
    expect(await markRead(owner.session, [mine.id, theirs.id])).toEqual({ ok: true, data: 1 })
    expect((await bellData(other.session)).unread).toBe(1)
    expect((await bellData(owner.session)).unread).toBe(6)
    expect(await markAllRead(owner.session)).toEqual({ ok: true, data: 6 })
    expect((await bellData(owner.session)).unread).toBe(0)
    expect(await listNotifications(owner.session, { unreadOnly: true })).toEqual([])
  })
})

describe('O-15 preferences', () => {
  it('saves channels, quiet hours and muted kinds, and the dispatcher honours them', async () => {
    expect(await loadPrefs(owner.session)).toEqual({ push: true, sms: true, email: true, muted: [], quietStart: null, quietEnd: null })
    const r = await savePrefs(owner.session, { push: false, sms: true, email: true, muted: ['walk_started', 'walker_no_show', 'bogus'], quietStart: '21:30', quietEnd: '07:00' })
    expect(r).toEqual({ ok: true, data: { push: false, sms: true, email: true, muted: ['walk_started'], quietStart: '21:30', quietEnd: '07:00' } })
    expect(await loadPrefs(owner.session)).toMatchObject({ push: false, muted: ['walk_started'], quietStart: '21:30', quietEnd: '07:00' })
    expect(await savePrefs(owner.session, { push: true, sms: true, email: true, muted: [], quietStart: '21:00' })).toMatchObject({ ok: false })
    expect(OWNER_MUTABLE.some((k) => URGENT_KINDS.has(k.kind))).toBe(false)
    // A muted kind still lands in the in-app list once, but sends no email.
    await q(`update public.notification_outbox set processed_at = now(), status = 'skipped' where processed_at is null`)
    await q(`insert into public.notification_outbox (user_id, kind, data) values ($1, 'walk_started', $2)`, [owner.id, { shift_id: SHIFT }])
    await dispatchOutbox()
    const rows = await q(`select email_status from public.notifications where user_id = $1 and kind = 'walk_started' and data ? 'outbox_id'`, [owner.id])
    expect(rows).toEqual([{ email_status: 'muted' }])
  })
})
