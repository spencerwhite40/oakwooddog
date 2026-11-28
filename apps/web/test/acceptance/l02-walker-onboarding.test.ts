import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { HOME, fd, newAdmin, one, q, readyOwner, redirectOf, shiftAt, signIn } from './fixtures'

// L2 Walker onboarding: a walker applies, admin approves (an invite email), the walker accepts the invite,
// signs the agreement placeholder, does the training and quiz, sets availability and turns on auto-book. Until
// the agreement and training are done the board is empty and a claim is refused.

const { clearDevOutbox, devOutbox } = await import('@/lib/mail')
const { getSession } = await import('@/lib/auth')
const { getConfig } = await import('@/lib/config')
const { submitWalkerInterest } = await import('@/server/publicForms')
const { decideApplication } = await import('@/server/adminWalkers')
const { acceptInviteAction } = await import('@/server/inviteActions')
const actions = await import('@/server/walkerActions')
const { quizQuestions, trainingModules } = await import('@/content/training')
const { loadBoard } = await import('@/lib/walkerBoard')
const { withUser } = await import('@/lib/db')

describe('L2 walker onboarding', () => {
  it('applies, is approved, accepts the invite, signs, trains, sets availability and enables auto-book', async () => {
    const admin = await newAdmin()
    const owner = await readyOwner()
    const email = `l02-${randomUUID()}@example.test`
    clearDevOutbox()

    // Work with us.
    expect((await submitWalkerInterest(fd({ name: 'Nova Walker', email, phone: '937-555-0110', address: '10 Far Hills Ave, Oakwood, OH', notes: 'Mornings' }), '10.6.1.1')).status).toBe('done')
    const app = await one(`select id, status from public.walker_interest where lower(email) = lower($1)`, [email])
    expect(app.status).toBe('new')

    // Admin approves; the applicant has no account yet, so an invite goes out.
    signIn(admin)
    expect(await decideApplication({ applicationId: app.id, decision: 'approved', reason: 'great interview', message: 'Welcome aboard.' })).toEqual({ ok: true, data: { invited: true, userId: null } })
    const mail = devOutbox().find((m) => m.tag === 'walker_invite')
    expect(mail).toMatchObject({ to: email })
    const token = /\/invite\/([A-Za-z0-9_-]+)/.exec(mail!.text)![1]!

    signIn(null)
    expect(await redirectOf(acceptInviteAction({}, fd({ token, firstName: 'Nova', lastName: 'Walker', password: '' })))).toBe('/walker')
    const s = await getSession()
    expect(s).toMatchObject({ role: 'walker' })
    const w = s!.userId
    expect(await one(`select w.approved_at is not null approved from public.walker_profiles w where w.user_id = $1`, [w])).toEqual({ approved: true })
    await q(`update public.walker_profiles set home_lat = $2, home_lng = $3 where user_id = $1`, [w, HOME.lat + 0.001, HOME.lng])

    // Before the agreement and training: no board, and a claim is refused.
    const cfg = await getConfig()
    const shift = await shiftAt(owner.household, owner.dogs, new Date(Date.now() + 50 * 3_600_000))
    expect(await loadBoard(w, cfg)).toEqual([])
    const claim = (c: Parameters<Parameters<typeof withUser>[1]>[0]) => c.query(`select public.claim_shift($1, 'board') r`, [shift]).then((r) => r.rows[0].r)
    expect(await withUser(w, claim)).toMatchObject({ ok: false, code: 'AGREEMENT_REQUIRED' })

    expect(await redirectOf(actions.signAgreementAction({}, fd({ version: '1', name: 'Nova Walker', agree: 'on' })))).toBe('/walker?signed=1')
    expect(await one(`select agreement_version, agreement_signed_name from public.walker_profiles where user_id = $1`, [w])).toEqual({ agreement_version: 1, agreement_signed_name: 'Nova Walker' })
    expect(await withUser(w, claim)).toMatchObject({ ok: false, code: 'TRAINING_REQUIRED' })

    for (const m of trainingModules(cfg)) expect(await redirectOf(actions.markModuleReadAction({}, fd({ module: m.key })))).toMatch(/^\/walker\/training\//)
    const answers = Object.fromEntries(quizQuestions(cfg).map((x) => [x.id, String(x.answer)]))
    expect(await actions.submitQuizAction({}, fd(answers))).toMatchObject({ ok: true, passed: true, scorePct: 100 })

    // Availability every day 7:00 to 21:00, and auto-book on.
    const week = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].flatMap((d) => [[`w-${d}-0-start`, '07:00'], [`w-${d}-0-end`, '21:00']]))
    const r = await actions.saveAvailabilityAction(
      {},
      fd({
        ...week,
        maxDogs: '2',
        maxSizeClass: 'giant',
        'ab-services': ['walk30'],
        'ab-minRate': '20',
        'ab-maxMiles': '3',
        'ab-maxDogs': '2',
        'ab-maxSize': 'giant',
        'ab-earliest': '2',
        'ab-maxPerDay': '4',
        'ab-onlyAvail': 'on',
        'ab-enabled': 'on',
      }),
    )
    expect(r).toMatchObject({ ok: true })
    expect((await q(`select count(*)::int n from public.availability where walker_id = $1`, [w]))[0].n).toBe(7)
    expect(await one(`select enabled, min_rate_cents_per_hr from public.auto_book_rules where walker_id = $1`, [w])).toEqual({ enabled: true, min_rate_cents_per_hr: 2000 })

    // Now the board shows the walk and the claim goes through.
    expect((await loadBoard(w, cfg)).map((x) => x.id)).toContain(shift)
    expect(await withUser(w, claim)).toMatchObject({ ok: true })
  })
})
