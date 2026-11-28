import { beforeAll, describe, expect, it } from 'vitest'
import { fd, jar, redirectOf, signInAs } from './phase6.fixtures'
import { approvedWalker, createUser, openShift, ownerWithDog, sql } from '../../../packages/db/test/helpers'

// WP-6.11 / G6: data export, account closing (P-18) and erasure after the wait, with D-12 admin steps.

const { fakeStripe } = await import('@/lib/stripe')
const { DEV_COOKIE } = await import('@/lib/auth')
const { devOutbox, clearDevOutbox } = await import('@/lib/mail')
const { loadPrivacy, runErasures, buildExport } = await import('@/lib/privacy')
const privacy = await import('@/server/privacyActions')
const admin = await import('@/server/adminDataRequests')
const { GET: download } = await import('@/app/account/data-export/[id]/route')

const stripe = fakeStripe()
let adminId: string

const fresh = (uid: string) => sql(`update public.profiles set last_sign_in_at = now() where id = $1`, [uid])
const close = (confirm = 'DELETE', reason = '') => privacy.closeAccountAction({ ok: false }, fd({ confirm, reason }))
const profile = async (uid: string) => (await sql(`select first_name, last_name, email, phone, status::text as status, deleted_at from public.profiles where id = $1`, [uid])).rows[0]
const deletionOf = async (uid: string) => (await sql(`select * from public.deletion_requests where user_id = $1`, [uid])).rows[0]

/** A paid card order the fake Stripe knows, so a refund against it works. */
async function paidOrder(hh: string, cents: number) {
  const pi = `pi_fake_close_${crypto.randomUUID().slice(0, 8)}`
  stripe.intents.set(pi, { id: pi, amount: cents, customer: 'cus_x', pm: 'pm_x', status: 'succeeded', metadata: {}, refunded: 0, chargeId: `ch_${pi}` })
  await sql(`insert into public.orders (household_id, kind, amount_cents, card_cents, status, stripe_payment_intent_id, description) values ($1, 'one_off', $2, $2, 'paid', $3, 'Walk for Biscuit')`, [hh, cents, pi])
  return pi
}
const grant = (hh: string, cents: number) => sql(`select public.grant_credit($1, $2, 'goodwill', null, null, 'test', null)`, [hh, cents])

beforeAll(async () => {
  adminId = await createUser('admin', 'Ada')
})

describe('closing an account (P-18)', () => {
  it('refuses with an active plan, and with upcoming walks, and changes nothing', async () => {
    const o = await ownerWithDog('Plana')
    await sql(`insert into public.plans (household_id, status, min_end_at) values ($1, 'active', now() + interval '28 days')`, [o.hh])
    await openShift(o.hh, o.dog, 48)
    await fresh(o.owner)
    signInAs(o.owner)
    const st = await loadPrivacy(o.owner)
    expect(st.blockers.sort()).toEqual(['active_plan', 'upcoming_walks'])
    const r = await close()
    expect(r).toMatchObject({ ok: false, field: 'form', blockers: expect.arrayContaining(['active_plan', 'upcoming_walks']) })
    expect(r.message).toMatch(/plan is still active/)
    expect((await profile(o.owner)).deleted_at).toBeNull()
    expect(await deletionOf(o.owner)).toBeUndefined()
  })

  it('refuses a walker with claimed walks', async () => {
    const w = await approvedWalker('Claimy')
    const o = await ownerWithDog('ClaimOwner')
    const shift = await openShift(o.hh, o.dog, 48)
    await sql(`update public.shifts set state = 'claimed', walker_id = $2, claimed_at = now() where id = $1`, [shift, w])
    await fresh(w)
    signInAs(w)
    expect((await loadPrivacy(w)).blockers).toEqual(['claimed_shifts'])
    expect(await close()).toMatchObject({ ok: false, blockers: ['claimed_shifts'] })
  })

  it('needs the typed word and a sign-in in the last 15 minutes', async () => {
    const o = await ownerWithDog('Typo')
    signInAs(o.owner)
    await fresh(o.owner)
    expect(await close('delete')).toMatchObject({ ok: false, field: 'confirm', message: 'Type DELETE in capitals to confirm.' })
    await sql(`update public.profiles set last_sign_in_at = now() - interval '20 minutes' where id = $1`, [o.owner])
    expect((await loadPrivacy(o.owner)).recentSignIn).toBe(false)
    expect(await close()).toMatchObject({ ok: false, field: 'form', message: expect.stringMatching(/sign in again/) })
    await sql(`update public.profiles set last_sign_in_at = null where id = $1`, [o.owner])
    expect(await close()).toMatchObject({ ok: false, message: expect.stringMatching(/sign in again/) })
    expect((await profile(o.owner)).deleted_at).toBeNull()
  })

  it('closes at once: access details and photos go, credit is refunded to the card, and the session ends', async () => {
    const o = await ownerWithDog('Clara')
    await sql(`insert into public.home_access (household_id, method, lockbox_code_enc, parking_notes) values ($1, 'lockbox', 'v1:secret', 'Drive') on conflict (household_id) do update set lockbox_code_enc = 'v1:secret'`, [o.hh])
    await sql(`insert into public.dog_files (dog_id, kind, path) values ($1, 'photo', $2), ($1, 'vaccine_record', $3)`, [o.dog, `${o.hh}/${o.dog}/p.jpg`, `${o.hh}/${o.dog}/v.pdf`])
    const pi = await paidOrder(o.hh, 2800)
    await grant(o.hh, 1500)
    await fresh(o.owner)
    signInAs(o.owner)
    expect((await loadPrivacy(o.owner)).creditCents).toBe(1500)

    expect(await redirectOf(close('DELETE', 'Moving away'))).toBe('/account-deleted?refund=1500')
    expect(jar.has(DEV_COOKIE)).toBe(false)
    expect((await sql(`select count(*)::int n from public.home_access where household_id = $1`, [o.hh])).rows[0].n).toBe(0)
    expect((await sql(`select kind from public.dog_files where dog_id = $1`, [o.dog])).rows.map((r) => r.kind)).toEqual(['vaccine_record'])
    expect(stripe.intents.get(pi)!.refunded).toBe(1500)
    expect((await sql(`select public.credit_balance($1) b`, [o.hh])).rows[0].b).toBe(0)
    expect((await sql(`select r.amount_cents from public.refunds r join public.orders x on x.id = r.order_id where x.household_id = $1`, [o.hh])).rows).toEqual([{ amount_cents: 1500 }])
    const p = await profile(o.owner)
    expect(p).toMatchObject({ status: 'deactivated', first_name: 'Clara' })
    expect(p.deleted_at).not.toBeNull()
    const d = await deletionOf(o.owner)
    expect(d).toMatchObject({ role: 'owner', reason: 'Moving away', refund_cents: 1500, completed_at: null })
    const days = (new Date(d.erase_after).getTime() - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(29.9)
    expect(days).toBeLessThan(30.1)

    // Not yet due: the nightly job leaves it alone.
    const before = await runErasures()
    expect(before.erased).toBe(0)
    expect((await profile(o.owner)).first_name).toBe('Clara')
  })

  it('makes an admin task when credit cannot go back to a card', async () => {
    const o = await ownerWithDog('Cashless')
    await grant(o.hh, 700)
    await fresh(o.owner)
    signInAs(o.owner)
    expect(await redirectOf(close())).toBe('/account-deleted?refund=manual')
    const t = (await sql(`select kind, note from public.admin_tasks where household_id = $1`, [o.hh])).rows
    expect(t).toEqual([{ kind: 'credit_refund', note: expect.stringContaining('Refund $7 ') }])
  })
})

describe('erasing after the wait', () => {
  it('erases personal fields, keeps the records with no names, and emails the person once', async () => {
    const o = await ownerWithDog('Erin')
    await sql(`update public.profiles set last_name = 'Quill', phone = '9375550100' where id = $1`, [o.owner])
    const email = (await profile(o.owner)).email as string
    await paidOrder(o.hh, 2800)
    await sql(`update public.orders set description = 'Walk for Biscuit, booked by Erin Quill' where household_id = $1`, [o.hh])
    await fresh(o.owner)
    signInAs(o.owner)
    expect(await redirectOf(close())).toMatch(/^\/account-deleted/)
    const d = await deletionOf(o.owner)
    await sql(`update public.deletion_requests set erase_after = now() - interval '1 minute' where id = $1`, [d.id])

    // A hold stops it.
    signInAs(adminId)
    expect(await redirectOf(admin.holdDeletionAction(fd({ requestId: d.id, reason: 'x' })))).toBe('/admin/data-requests?msg=reason')
    expect(await redirectOf(admin.holdDeletionAction(fd({ requestId: d.id, reason: 'Open card dispute' })))).toBe('/admin/data-requests?msg=held')
    expect((await runErasures()).held).toBeGreaterThanOrEqual(1)
    expect((await profile(o.owner)).first_name).toBe('Erin')
    expect(await redirectOf(admin.eraseNowAction(fd({ requestId: d.id })))).toBe('/admin/data-requests?msg=is_held')
    expect(await redirectOf(admin.releaseHoldAction(fd({ requestId: d.id })))).toBe('/admin/data-requests?msg=released')
    expect((await sql(`select action from public.audit_log where entity_id = $1 order by created_at`, [d.id])).rows.map((r) => r.action)).toEqual(['deletion_hold', 'deletion_hold_release'])

    clearDevOutbox()
    expect(await redirectOf(admin.eraseNowAction(fd({ requestId: d.id })))).toBe('/admin/data-requests?msg=erased')
    const p = await profile(o.owner)
    expect(p).toMatchObject({ first_name: null, last_name: null, email: null, phone: null })
    expect((await sql(`select name, breed, archived from public.dogs where household_id = $1`, [o.hh])).rows).toEqual([{ name: 'Dog', breed: null, archived: true }])
    expect((await sql(`select address1, emergency_contact_name from public.households where id = $1`, [o.hh])).rows[0]).toEqual({ address1: null, emergency_contact_name: null })
    const orders = (await sql(`select description, amount_cents from public.orders where household_id = $1`, [o.hh])).rows
    expect(orders).toHaveLength(1)
    expect(orders[0].amount_cents).toBe(2800)
    expect(orders[0].description).not.toMatch(/Erin|Quill|Biscuit/)
    const audit = JSON.stringify((await sql(`select before, after, reason from public.audit_log where entity_id in ($1, $2)`, [o.owner, o.hh])).rows)
    expect(audit).not.toMatch(/Erin|Quill/)
    expect((await deletionOf(o.owner)).completed_at).not.toBeNull()
    const mails = devOutbox().filter((m) => m.to === email)
    expect(mails).toHaveLength(1)
    expect(mails[0]!.subject).toMatch(/deleted/)

    // Running again does nothing.
    expect(await redirectOf(admin.eraseNowAction(fd({ requestId: d.id })))).toBe('/admin/data-requests?msg=error')
    expect(devOutbox().filter((m) => m.to === email)).toHaveLength(1)
  })

  it('the nightly job erases what is due and expires old export links', async () => {
    const w = await approvedWalker('Wanda')
    await fresh(w)
    signInAs(w)
    expect(await redirectOf(close())).toBe('/account-deleted')
    expect((await sql(`select paused from public.walker_profiles where user_id = $1`, [w])).rows[0].paused).toBe(true)
    await sql(`update public.deletion_requests set erase_after = now() - interval '1 day' where user_id = $1`, [w])
    const o = await ownerWithDog('Oldlink')
    await sql(`insert into public.data_export_requests (user_id, status, processed_at, expires_at) values ($1, 'ready', now() - interval '8 days', now() - interval '1 day')`, [o.owner])
    const r = await runErasures()
    expect(r.erased).toBeGreaterThanOrEqual(1)
    expect(r.exportsExpired).toBeGreaterThanOrEqual(1)
    expect((await profile(w)).first_name).toBeNull()
    expect((await sql(`select status from public.data_export_requests where user_id = $1`, [o.owner])).rows[0].status).toBe('expired')
  })
})

describe('data export (O-20, W-16, D-12)', () => {
  it('runs from the request through the admin check to a download of only that person’s data', async () => {
    const a = await ownerWithDog('Alma')
    const b = await ownerWithDog('Bruno')
    await sql(`update public.dogs set name = 'Pepper' where id = $1`, [b.dog])
    await sql(`insert into public.home_access (household_id, method, door_code_enc, parking_notes) values ($1, 'door_code', 'v1:code', 'Street') on conflict (household_id) do update set door_code_enc = 'v1:code'`, [a.hh])
    await sql(`update public.households set stripe_customer_id = 'cus_secret', admin_notes = 'internal' where id = $1`, [a.hh])

    signInAs(a.owner)
    expect(await redirectOf(privacy.requestExportAction())).toBe('/app/settings/privacy?msg=export_requested')
    expect(await redirectOf(privacy.requestExportAction())).toBe('/app/settings/privacy?msg=export_open')
    const req = (await loadPrivacy(a.owner)).export!
    expect(req.status).toBe('requested')
    const url = `http://x/account/data-export/${req.id}`
    const get = () => download(new Request(url), { params: Promise.resolve({ id: req.id }) })
    expect((await get()).status).toBe(404)

    signInAs(adminId)
    expect(await redirectOf(admin.processExportAction(fd({ requestId: req.id })))).toBe('/admin/data-requests?msg=check')
    expect(await redirectOf(admin.processExportAction(fd({ requestId: req.id, checked: 'on' })))).toBe('/admin/data-requests?msg=processed')
    expect(await redirectOf(admin.processExportAction(fd({ requestId: req.id, checked: 'on' })))).toBe('/admin/data-requests?msg=done_already')
    const ob = (await sql(`select kind, data from public.notification_outbox where user_id = $1 and kind = 'data_export_ready'`, [a.owner])).rows
    expect(ob).toEqual([{ kind: 'data_export_ready', data: { request_id: req.id } }])

    // Someone else cannot download it, and nor can a signed-out visitor.
    signInAs(b.owner)
    expect((await get()).status).toBe(404)
    jar.clear()
    expect((await get()).status).toBe(401)

    signInAs(a.owner)
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('content-disposition')).toMatch(/attachment/)
    const text = await res.text()
    const data = JSON.parse(text)
    expect(data.profile.id).toBe(a.owner)
    expect(data.dogs.map((d: { name: string }) => d.name)).toEqual(['Biscuit'])
    expect(data.home_access).toMatchObject({ method: 'door_code', parking_notes: 'Street' })
    expect(text).not.toMatch(/_enc"|v1:code|cus_secret|stripe_customer_id|admin_notes|internal/)
    expect(text).not.toContain(b.owner)
    expect(text).not.toContain('Pepper')
    expect((await sql(`select status from public.data_export_requests where id = $1`, [req.id])).rows[0].status).toBe('downloaded')
  })

  it('gives a walker their walks and pay with no household, dog or private notes', async () => {
    const w = await approvedWalker('Wes')
    const o = await ownerWithDog('Hidden')
    const shift = await openShift(o.hh, o.dog, -2)
    await sql(`update public.shifts set state = 'complete', walker_id = $2, completed_at = now() where id = $1`, [shift, w])
    await sql(`insert into public.walker_ratings (shift_id, owner_id, walker_id, stars, private_note) values ($1, $2, $3, 5, 'only for the office')`, [shift, o.owner, w])
    const data = await buildExport(w)
    const text = JSON.stringify(data)
    expect((data.walks as unknown[]).length).toBe(1)
    expect(data.ratings_received).toEqual([expect.objectContaining({ stars: 5 })])
    expect(text).not.toContain(o.hh)
    expect(text).not.toContain(o.owner)
    expect(text).not.toContain('Biscuit')
    expect(text).not.toContain('only for the office')
    expect(text).not.toContain('customer_price_cents')
  })
})
