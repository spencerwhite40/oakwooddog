import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { as, createUser, rpc } from '../../../packages/db/test/helpers'
import { at, freeWalker, q, readyOwner, retireWalkers, saveCard, type Owner } from './payments.fixtures'
import { runWalk, walkerSession } from './walks.fixtures'

// WP-5.5 chat (O-11, W-15): opens at claim, both directions, closed threads refuse, filtered messages blocked.

const { addLocalDays, localDate } = await import('@opc/core')
const { bookOneOff } = await import('@/server/booking')
const { listThreads, loadThread, sendMessage, threadForShift, unreadMessages } = await import('@/server/chat')
const { listMyWalkers, blockWalker, unblockWalker } = await import('@/server/myWalkers')

const today = localDate(new Date(), 'America/New_York')
let n = 0
async function book(o: Owner) {
  const start = await at(addLocalDays(today, 10 + Math.floor(n / 8)), `${String(9 + (n % 8)).padStart(2, '0')}:00`)
  n++
  const r = await bookOneOff(o.session, { service: 'walk30', dogIds: o.dogs, start: start.toISOString(), useCredit: false })
  if (!r.ok) throw new Error(r.message)
  return r.shiftId
}

let owner: Owner
let walker: string
let shift: string
let thread: string
beforeAll(async () => {
  walker = await freeWalker()
  owner = await readyOwner()
  await saveCard(owner)
  shift = await book(owner)
})
afterAll(retireWalkers)

describe('thread lifecycle', () => {
  it('has no thread before a walker claims the walk', async () => {
    expect(await threadForShift(owner.session, shift)).toBeNull()
    expect(await listThreads(owner.session)).toEqual([])
  })

  it('opens at claim and delivers both ways with unread counts', async () => {
    expect((await rpc(walker, 'claim_shift', [shift, 'board'])).ok).toBe(true)
    thread = (await threadForShift(owner.session, shift))!
    expect(thread).toBeTruthy()
    const sent = await sendMessage(owner.session, { threadId: thread, body: 'Biscuit pulls at the corner. Thanks!' })
    expect(sent).toMatchObject({ ok: true, data: { blocked: false, notice: null } })
    const ws = walkerSession(walker)
    expect(await unreadMessages(ws)).toBe(1)
    const seen = await loadThread(ws, thread)
    expect(seen?.messages.map((m) => [m.body, m.mine])).toEqual([['Biscuit pulls at the corner. Thanks!', false]])
    expect(seen?.thread).toMatchObject({ myRole: 'walker', otherFirstName: 'Olive', isOpen: true })
    expect(await unreadMessages(ws)).toBe(0)
    expect((await sendMessage(ws, { threadId: thread, body: 'Got it. See you soon.' })).ok).toBe(true)
    const back = await loadThread(owner.session, thread)
    expect(back?.messages.map((m) => m.mine)).toEqual([true, false])
    expect(back?.thread.otherFirstName).toBe('Wally')
    // One notice to the walker for the owner's message.
    const notices = await q(`select data from public.notification_outbox where user_id = $1 and kind = 'chat_message'`, [walker])
    expect(notices).toHaveLength(1)
    expect(notices[0].data).toMatchObject({ thread_id: thread, first_name: 'Olive' })
  })

  it('stores filtered messages as blocked: the sender is told, admin sees it, the other side does not', async () => {
    const r = await sendMessage(owner.session, { threadId: thread, body: 'The key under the mat 4421 opens it' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.data.blocked).toBe(true)
    expect(r.data.notice).toMatch(/secure home access/i)
    const phone = await sendMessage(owner.session, { threadId: thread, body: 'Call me at 937 555 0100' })
    expect(phone.ok && phone.data.blocked).toBe(true)
    const walkerView = await loadThread(walkerSession(walker), thread)
    expect(walkerView?.messages.some((m) => m.blocked)).toBe(false)
    const ownerView = await loadThread(owner.session, thread)
    expect(ownerView?.messages.filter((m) => m.blocked)).toHaveLength(2)
    const admin = await createUser('admin', 'Ada')
    const adminView = await as(admin, async (c) => (await c.query(`select blocked, block_reason from public.chat_messages where thread_id = $1 and blocked`, [thread])).rows)
    expect(adminView.map((m) => m.block_reason).sort()).toEqual(['access', 'phone'])
  })

  it('refuses people outside the thread', async () => {
    const stranger = await readyOwner()
    expect(await loadThread(stranger.session, thread)).toBeNull()
    expect(await sendMessage(stranger.session, { threadId: thread, body: 'hello' })).toMatchObject({ ok: false, code: 'NOT_FOUND' })
    expect(await as(stranger.id, async (c) => (await c.query(`select * from public.chat_messages where thread_id = $1`, [thread])).rows)).toEqual([])
  })

  it('closes 24 hours after the walk, and the database refuses inserts after that', async () => {
    await runWalk(shift, walker, owner)
    const t = (await q(`select closes_at from public.chat_threads where id = $1`, [thread]))[0]
    expect(new Date(t.closes_at).getTime() - Date.now()).toBeGreaterThan(23 * 3_600_000)
    expect((await sendMessage(owner.session, { threadId: thread, body: 'Thank you!' })).ok).toBe(true)
    await q(`update public.chat_threads set closes_at = now() - interval '1 minute' where id = $1`, [thread])
    expect(await sendMessage(owner.session, { threadId: thread, body: 'One more thing' })).toMatchObject({ ok: false, code: 'CHAT_CLOSED' })
    // Even a direct insert by the service role is refused by the trigger.
    await expect(q(`insert into public.chat_messages (thread_id, sender_id, body) values ($1, $2, 'late')`, [thread, owner.id])).rejects.toThrow(/CHAT_CLOSED/)
    expect((await loadThread(owner.session, thread))?.thread.isOpen).toBe(false)
  })
})

describe('O-10 my walkers and block (WP-5.7)', () => {
  it('lists the walker with first name and walk count only', async () => {
    const list = await listMyWalkers(owner.session)
    expect(list).toEqual([{ id: walker, firstName: 'Wally', householdWalks: 1, totalWalks: 1, lastWalkAt: expect.any(String), blocked: false }])
  })

  it('blocking releases the walker’s claimed walks and keeps them off this household', async () => {
    const next = await book(owner)
    expect((await rpc(walker, 'claim_shift', [next, 'board'])).ok).toBe(true)
    const strikes = (await q(`select count(*)::int n from public.strikes where walker_id = $1`, [walker]))[0].n
    const r = await blockWalker(owner.session, { walkerId: walker })
    expect(r).toEqual({ ok: true, data: { released: 1 } })
    expect((await q(`select state, walker_id from public.shifts where id = $1`, [next]))[0]).toEqual({ state: 'open', walker_id: null })
    expect((await q(`select count(*)::int n from public.strikes where walker_id = $1`, [walker]))[0].n).toBe(strikes)
    expect(await q(`select data from public.notification_outbox where user_id = $1 and kind = 'shift_released_no_penalty'`, [walker])).toContainEqual({ data: { shift_id: next, reason: 'owner_blocked' } })
    // The board and the claim function both leave this household out now.
    const claim = await rpc(walker, 'claim_shift', [next, 'board'])
    expect(claim.ok).toBe(false)
    const board = await as(walker, async (c) => (await c.query(`select id from public.board_shifts()`)).rows.map((x) => x.id))
    expect(board).not.toContain(next)
    expect((await listMyWalkers(owner.session))[0]?.blocked).toBe(true)
  })

  it('cannot block a walker who never walked for the household, and unblocks only owner blocks', async () => {
    const strangerWalker = await freeWalker()
    expect(await blockWalker(owner.session, { walkerId: strangerWalker })).toMatchObject({ ok: false, code: 'NOT_FOUND' })
    expect(await unblockWalker(owner.session, { walkerId: walker })).toEqual({ ok: true, data: true })
    expect((await listMyWalkers(owner.session))[0]?.blocked).toBe(false)
    await q(`insert into public.household_walker_blocks (household_id, walker_id, blocked_by) values ($1, $2, 'admin')`, [owner.household, walker])
    expect(await unblockWalker(owner.session, { walkerId: walker })).toMatchObject({ ok: false })
  })
})
