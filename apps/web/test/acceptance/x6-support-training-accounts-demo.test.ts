import { describe, expect, it } from 'vitest'
import { at, call, claimAs, dayFromToday, fd, key, newAdmin, newWalker, one, q, readyOwner, redirectOf, shiftAt, signIn, tok, walkThrough } from './fixtures'

// Scenario: support, training, accounts and demo. A ticket goes from the owner to an admin and back by email;
// a walker who has not finished training cannot claim; an owner closes their account (only right after signing
// in), and the nightly job erases it after the wait while the money records stay; an export is requested,
// processed by an admin and downloaded once by its owner only; a demo walker can simulate arrival, and a demo
// walk never makes a payout line.

process.env.ADMIN_ALERT_EMAIL = 'alerts@example.test'
const { resetEnv } = await import('@/lib/env')
resetEnv()
const { getConfig } = await import('@/lib/config')
const { devOutbox, clearDevOutbox } = await import('@/lib/mail')
const { createTicket, loadMyTicket, replyAsSender } = await import('@/server/support')
const { replyToTicket } = await import('@/server/adminSupport')
const { signInAction } = await import('@/server/authActions')
const { closeAccountAction, requestExportAction } = await import('@/server/privacyActions')
const { processExportAction } = await import('@/server/adminDataRequests')
const { runErasures } = await import('@/lib/privacy')
const exportRoute = await import('@/app/account/data-export/[id]/route')
const claimRoute = await import('@/app/api/walker/shifts/[id]/claim/route')
const simulateRoute = await import('@/app/api/walker/shifts/[id]/simulate-arrival/route')

const DAY = 86_400_000

describe('support, training, accounts and demo', () => {
  it('carries a support ticket from the owner to an admin and back', async () => {
    const o = await readyOwner()
    const admin = await newAdmin()
    const email = (await one(`select email from public.profiles where id = $1`, [o.id])).email as string
    clearDevOutbox()
    const t = await createTicket({ userId: o.id, email, topic: 'billing', message: 'I was charged twice for Tuesday.' })
    if (!t.ok) throw new Error(t.message)
    expect(devOutbox().filter((m) => m.tag === 'support_new').map((m) => m.to)).toEqual(['alerts@example.test'])

    signIn(admin)
    expect(await replyToTicket(t.ticketId, 'Sorry about that. We refunded the second charge.')).toEqual({ ok: true })
    const reply = devOutbox().find((m) => m.tag === 'support_reply')!
    expect(reply.to).toBe(email)
    expect(reply.text).toContain('We refunded the second charge.')

    expect(await replyAsSender(o.id, t.ticketId, 'Thank you!')).toMatchObject({ ok: true })
    expect(devOutbox().filter((m) => m.tag === 'support_user_reply')).toHaveLength(1)
    const thread = await loadMyTicket(o.id, t.ticketId)
    expect(thread!.messages.map((m) => [m.sender, m.body])).toEqual([
      ['user', 'I was charged twice for Tuesday.'],
      ['admin', 'Sorry about that. We refunded the second charge.'],
      ['user', 'Thank you!'],
    ])
    // Another owner cannot see or answer it.
    const other = await readyOwner({ first: 'Eve' })
    expect(await loadMyTicket(other.id, t.ticketId)).toBeNull()
    expect(await replyAsSender(other.id, t.ticketId, 'hi')).toMatchObject({ ok: false })
  })

  it('refuses a claim from a walker who has not finished training', async () => {
    const o = await readyOwner()
    const w = await newWalker()
    await q(`update public.walker_profiles set training_completed_at = null, training_version = null where user_id = $1`, [w])
    const shift = await shiftAt(o.household, o.dogs, new Date(Date.now() + 48 * 3_600_000))
    const r = await call(claimRoute.POST, { token: tok(w), id: shift, key: key(), body: {} })
    expect(r.json).toMatchObject({ ok: false, code: 'TRAINING_REQUIRED' })
    // An older training version counts as not trained too.
    await q(`update public.walker_profiles set training_completed_at = now(), training_version = $2 where user_id = $1`, [w, (await getConfig()).training.version - 1])
    expect((await call(claimRoute.POST, { token: tok(w), id: shift, key: key(), body: {} })).json).toMatchObject({ ok: false, code: 'TRAINING_REQUIRED' })
    expect((await one(`select state, walker_id from public.shifts where id = $1`, [shift]))).toEqual({ state: 'open', walker_id: null })
    // Once trained, the same walk can be claimed.
    await q(`update public.walker_profiles set training_completed_at = now(), training_version = $2 where user_id = $1`, [w, (await getConfig()).training.version])
    expect((await call(claimRoute.POST, { token: tok(w), id: shift, key: key(), body: {} })).json).toMatchObject({ ok: true })
  })

  it('exports an account once to its owner, then closes and erases it after the wait', async () => {
    const o = await readyOwner()
    const admin = await newAdmin()
    const email = (await one(`select email from public.profiles where id = $1`, [o.id])).email as string

    // Export: requested by the owner, processed by an admin, downloaded by the owner only.
    signIn(o.id)
    expect(await redirectOf(requestExportAction())).toBe('/app/settings/privacy?msg=export_requested')
    const req = await one(`select id, status from public.data_export_requests where user_id = $1`, [o.id])
    expect(req.status).toBe('requested')
    const dl = () => exportRoute.GET(new Request('http://localhost/account/data-export'), { params: Promise.resolve({ id: req.id }) })
    expect((await dl()).status).toBe(404)
    signIn(admin)
    expect(await redirectOf(processExportAction(fd({ requestId: req.id, checked: 'on' })))).toBe('/admin/data-requests?msg=processed')
    signIn((await readyOwner({ first: 'Snoop' })).id)
    expect((await dl()).status).toBe(404)
    signIn(o.id)
    const got = await dl()
    expect(got.status).toBe(200)
    const data = JSON.parse(await got.text())
    expect(data.profile).toMatchObject({ id: o.id, email })
    expect(JSON.stringify(data)).not.toMatch(/lockbox_code_enc|stripe_customer_id/)

    // Close: refused until the owner has signed in within 15 minutes; then the account is closed at once.
    const close = (confirm: string) => closeAccountAction({ ok: false } as never, fd({ confirm }))
    expect(await close('DELETE')).toMatchObject({ ok: false, field: 'form' })
    expect(await close('delete')).toMatchObject({ ok: false, field: 'confirm' })
    expect(await redirectOf(signInAction({} as never, fd({ email, password: 'any-password-works-in-dev' })))).toMatch(/^\/app/)
    expect(await redirectOf(close('DELETE'))).toMatch(/^\/account-deleted/)
    const del = await one(`select id, erase_after, completed_at from public.deletion_requests where user_id = $1`, [o.id])
    expect(del.completed_at).toBeNull()
    expect(await one(`select status, deleted_at is not null deleted from public.profiles where id = $1`, [o.id])).toEqual({ status: 'deactivated', deleted: true })

    // The nightly job erases nothing before the wait ends, then erases the personal details. The erase itself
    // checks the database clock, so the wait is ended by moving erase_after back, as for the other sweeps.
    const days = (await getConfig()).deletion.eraseAfterDays
    expect(new Date(del.erase_after).getTime() - Date.now()).toBeGreaterThan((days - 1) * DAY)
    expect((await runErasures(new Date(Date.now() + (days - 1) * DAY))).erased).toBe(0)
    expect((await one(`select completed_at from public.deletion_requests where id = $1`, [del.id])).completed_at).toBeNull()
    await q(`update public.deletion_requests set erase_after = now() - interval '1 minute' where id = $1`, [del.id])
    expect((await runErasures()).erased).toBeGreaterThanOrEqual(1)
    expect(await one(`select first_name, last_name, email, phone from public.profiles where id = $1`, [o.id])).toEqual({ first_name: null, last_name: null, email: null, phone: null })
    expect(await one(`select address1, zip, lat from public.households where id = $1`, [o.household])).toEqual({ address1: null, zip: null, lat: null })
    expect((await one(`select count(*)::int n from public.dog_files f join public.dogs d on d.id = f.dog_id where d.household_id = $1`, [o.household])).n).toBe(0)
    expect(devOutbox().filter((m) => m.tag === 'account_erased').map((m) => m.to)).toContain(email)
    expect((await one(`select completed_at is not null done from public.deletion_requests where id = $1`, [del.id])).done).toBe(true)
  })

  it('lets a demo walker simulate arrival and never pays a demo walk', async () => {
    const o = await readyOwner({ first: 'Demo' })
    const w = await newWalker({ first: 'Dana' })
    await q(`update public.profiles set demo = true where id = any($1)`, [[o.id, w]])
    await q(`update public.walker_profiles set demo = true where user_id = $1`, [w])
    const shift = await shiftAt(o.household, o.dogs, at(dayFromToday(2), '10:00'))
    expect(await claimAs(w, shift)).toMatchObject({ ok: true })
    const r = await call(simulateRoute.POST, { token: tok(w), id: shift, key: key(), body: {} })
    expect(r.json).toMatchObject({ ok: true, data: { simulated: true } })
    expect(await one(`select state, manual_arrival from public.shifts where id = $1`, [shift])).toEqual({ state: 'arrived', manual_arrival: true })

    // A real walker gets a 404, as if the route did not exist.
    const real = await newWalker()
    const o2 = await readyOwner()
    const s2 = await shiftAt(o2.household, o2.dogs, at(dayFromToday(2), '12:00'))
    expect(await claimAs(real, s2)).toMatchObject({ ok: true })
    expect((await call(simulateRoute.POST, { token: tok(real), id: s2, key: key(), body: {} })).status).toBe(404)

    // The demo walk completes without a payout line.
    await walkThrough(shift, w, o.dogs)
    expect((await one(`select state from public.shifts where id = $1`, [shift])).state).toBe('complete')
    expect((await one(`select count(*)::int n from public.payout_lines where shift_id = $1`, [shift])).n).toBe(0)
  })
})
