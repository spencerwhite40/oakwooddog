import { describe, expect, it } from 'vitest'
import { defaults as cfg } from '@opc/config'
import {
  billedWeekVisits,
  checkPlanSlots,
  firstWeekVisits,
  nextBillingMonday,
  nextChargeAt,
  nextWeekDecision,
  planStartInstant,
  previewCancel,
  previewPause,
  retryAfterFailure,
  type PlanTermsState,
} from '../planTerms'
import { checkoutPromotion, type PromotionRecord } from '../checkoutPromo'
import { renderNotification } from '../notifyText'
import { localDate, zonedToUtc } from '../time'

const tz = 'America/New_York'
const at = (d: string, t = '00:00') => zonedToUtc(d, t, tz)
const monWed = [
  { weekday: 1, startLocalTime: '09:00' },
  { weekday: 3, startLocalTime: '09:00' },
]

// 2026-12-02 is a Wednesday; 2026-12-06 the Sunday after it.
const base: PlanTermsState = {
  status: 'active',
  startedAt: at('2026-12-02'),
  minEndAt: at('2026-12-30'),
  paidThrough: '2026-12-06',
  pausedUntil: null,
  pausedReason: null,
  endsAt: null,
}

describe('plan periods', () => {
  it('starts at local midnight and bills the first partial week from the start date', () => {
    expect(planStartInstant('2026-12-02', tz).toISOString()).toBe('2026-12-02T05:00:00.000Z')
    const w = firstWeekVisits(monWed, '2026-12-02', at('2026-12-01', '12:00'), tz)
    expect(w).toMatchObject({ from: '2026-12-02', to: '2026-12-06' })
    expect(w.starts.map((s) => localDate(s, tz))).toEqual(['2026-12-02'])
  })

  it('skips first-week visits inside the 2-hour lead time', () => {
    expect(firstWeekVisits(monWed, '2026-12-02', at('2026-12-02', '07:30'), tz).starts).toEqual([])
  })

  it('charges the next week on Sunday at 18:00 local', () => {
    expect(nextBillingMonday('2026-12-06')).toBe('2026-12-07')
    expect(nextChargeAt('2026-12-06', tz).toISOString()).toBe('2026-12-06T23:00:00.000Z')
    expect(billedWeekVisits(monWed, '2026-12-07', tz, at('2026-12-06')).length).toBe(2)
    expect(billedWeekVisits(monWed, '2026-12-07', tz, at('2026-12-06'), at('2026-12-08')).length).toBe(1)
  })
})

describe('the Sunday decision', () => {
  it('waits until the billing moment, then bills', () => {
    expect(nextWeekDecision(base, at('2026-12-06', '17:59'), tz)).toMatchObject({ action: 'wait' })
    expect(nextWeekDecision(base, at('2026-12-06', '18:00'), tz)).toEqual({ action: 'bill', monday: '2026-12-07' })
  })

  it('a payment pause waits for the owner; an owner pause skips weeks, then resumes', () => {
    const now = at('2026-12-06', '18:30')
    expect(nextWeekDecision({ ...base, status: 'paused', pausedReason: 'payment' }, now, tz)).toEqual({ action: 'none' })
    const owner = { ...base, status: 'paused' as const, pausedReason: 'owner' as const, pausedUntil: at('2026-12-14') }
    expect(nextWeekDecision(owner, now, tz)).toEqual({ action: 'skip_paused', monday: '2026-12-07' })
    expect(nextWeekDecision({ ...owner, paidThrough: '2026-12-13' }, at('2026-12-13', '18:00'), tz)).toEqual({ action: 'resume_and_bill', monday: '2026-12-14' })
  })

  it('an ending plan bills weeks before its end, then ends', () => {
    const ending = { ...base, status: 'cancelling' as const, endsAt: at('2026-12-30') }
    expect(nextWeekDecision(ending, at('2026-12-06', '18:00'), tz)).toEqual({ action: 'bill', monday: '2026-12-07' })
    const last = { ...ending, paidThrough: '2027-01-03' }
    expect(nextWeekDecision(last, at('2026-12-29'), tz)).toEqual({ action: 'none' })
    expect(nextWeekDecision(last, at('2026-12-30'), tz)).toEqual({ action: 'end' })
    expect(nextWeekDecision({ ...base, status: 'ended' }, at('2026-12-30'), tz)).toEqual({ action: 'none' })
  })

  it('a plan cancelled while paused skips its paused weeks', () => {
    const p = { ...base, status: 'cancelling' as const, pausedReason: 'owner' as const, pausedUntil: at('2026-12-14'), endsAt: at('2027-01-11') }
    expect(nextWeekDecision(p, at('2026-12-06', '18:00'), tz)).toEqual({ action: 'skip_paused', monday: '2026-12-07' })
    expect(nextWeekDecision({ ...p, paidThrough: '2026-12-13' }, at('2026-12-13', '18:00'), tz)).toEqual({ action: 'bill', monday: '2026-12-14' })
  })
})

describe('pause across the minimum term (WP-2.11)', () => {
  it('inside the minimum, the minimum moves later by the pause', () => {
    const r = previewPause(base, 2, tz)
    expect(r.ok && r.data).toMatchObject({ pauseFrom: '2026-12-07', resumeOn: '2026-12-21', nextChargeOn: '2026-12-20', minEndMoved: true })
    expect(r.ok && r.data.minEndAt.toISOString()).toBe(at('2027-01-13').toISOString())
    expect(r.ok && r.data.pausedUntil.toISOString()).toBe(at('2026-12-21').toISOString())
  })

  it('after the minimum, the minimum stays where it was', () => {
    const r = previewPause({ ...base, paidThrough: '2027-01-03' }, 1, tz)
    expect(r.ok && r.data).toMatchObject({ pauseFrom: '2027-01-04', minEndMoved: false })
    expect(r.ok && r.data.minEndAt.toISOString()).toBe(base.minEndAt.toISOString())
  })

  it('refuses more than 4 weeks or a plan that is not active', () => {
    expect(previewPause(base, 5, tz)).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
    expect(previewPause(base, 0, tz)).toMatchObject({ ok: false })
    expect(previewPause({ ...base, status: 'cancelling' }, 1, tz)).toMatchObject({ ok: false, code: 'ILLEGAL_TRANSITION' })
  })
})

describe('cancel across the minimum term (WP-2.11)', () => {
  it('inside the minimum the plan ends at the minimum and the remaining weeks are still billed', () => {
    const r = previewCancel(base, monWed, at('2026-12-04'), tz)
    expect(r.ok && r.data).toMatchObject({ heldByMinimum: true, inMinimumTerm: true, lastVisitOn: '2026-12-28' })
    expect(r.ok && r.data.endsAt.toISOString()).toBe(base.minEndAt.toISOString())
    // Dec 7, 9, 14, 16, 21, 23, 28 (Dec 30 is the end instant itself, so not included)
    expect(r.ok && r.data.remainingBilledVisits).toBe(7)
  })

  it('after the minimum the plan ends with the week already paid', () => {
    const r = previewCancel({ ...base, paidThrough: '2027-01-03' }, monWed, at('2026-12-31'), tz)
    expect(r.ok && r.data).toMatchObject({ heldByMinimum: false, inMinimumTerm: false, remainingBilledVisits: 0, lastVisitOn: null })
    expect(r.ok && r.data.endsAt.toISOString()).toBe(at('2027-01-04').toISOString())
  })

  it('a paused plan counts only visits after the pause', () => {
    const r = previewCancel({ ...base, status: 'paused', pausedReason: 'owner', pausedUntil: at('2026-12-21') }, monWed, at('2026-12-04'), tz)
    expect(r.ok && r.data.remainingBilledVisits).toBe(3)
  })

  it('cannot end twice', () => {
    expect(previewCancel({ ...base, status: 'cancelling' }, monWed, at('2026-12-04'), tz)).toMatchObject({ ok: false })
  })
})

describe('retries and slots', () => {
  it('retries at 24 and 48 hours after the first failure, then pauses', () => {
    const first = new Date('2026-12-06T23:00:00Z')
    expect(retryAfterFailure(1, first).retryAt?.toISOString()).toBe('2026-12-07T23:00:00.000Z')
    expect(retryAfterFailure(2, first).retryAt?.toISOString()).toBe('2026-12-08T23:00:00.000Z')
    expect(retryAfterFailure(3, first)).toEqual({ retryAt: null, pause: true })
  })

  it('needs 2 or more distinct weekly slots', () => {
    expect(checkPlanSlots([{ service: 'walk30', weekday: 1, startLocalTime: '09:00' }], cfg)).toMatchObject({ ok: false, code: 'INVALID_INPUT' })
    expect(checkPlanSlots([{ service: 'walk30', ...monWed[0]! }, { service: 'walk30', ...monWed[0]! }], cfg)).toMatchObject({ ok: false })
    expect(checkPlanSlots(monWed.map((m) => ({ service: 'walk30', ...m })), cfg)).toEqual({ ok: true, data: true })
  })
})

describe('checkout promotions', () => {
  const promo: PromotionRecord = {
    id: 'p1',
    kind: 'percent',
    value: 20,
    serviceIds: [],
    tiers: [],
    startsAt: new Date('2026-01-01'),
    endsAt: new Date('2027-01-01'),
    maxRedemptions: 10,
    redeemedCount: 0,
    newCustomersOnly: false,
    active: true,
  }
  const ctx = { serviceId: 's1', tier: 'one_off' as const, now: new Date('2026-06-01'), isNewCustomer: false }
  it('applies a valid code', () => {
    expect(checkoutPromotion(promo, ctx)).toEqual({ ok: true, data: { id: 'p1', promotion: { kind: 'percent', value: 20 } } })
    expect(checkoutPromotion({ ...promo, kind: 'amount_cents', value: 500 }, ctx)).toMatchObject({ ok: true, data: { promotion: { kind: 'amount', cents: 500 } } })
  })
  it('refuses missing, inactive, early, ended, used up, wrong service or tier, and returning customers', () => {
    expect(checkoutPromotion(null, ctx).ok).toBe(false)
    expect(checkoutPromotion({ ...promo, active: false }, ctx).ok).toBe(false)
    expect(checkoutPromotion(promo, { ...ctx, now: new Date('2025-06-01') }).ok).toBe(false)
    expect(checkoutPromotion(promo, { ...ctx, now: new Date('2027-01-01') })).toMatchObject({ message: 'That code has ended' })
    expect(checkoutPromotion({ ...promo, redeemedCount: 10 }, ctx)).toMatchObject({ message: 'That code has been used up' })
    expect(checkoutPromotion({ ...promo, serviceIds: ['s2'] }, ctx).ok).toBe(false)
    expect(checkoutPromotion({ ...promo, tiers: ['recurring'] }, ctx).ok).toBe(false)
    expect(checkoutPromotion({ ...promo, newCustomersOnly: true }, ctx)).toMatchObject({ message: 'That code is for new customers' })
    expect(checkoutPromotion({ ...promo, newCustomersOnly: true }, { ...ctx, isNewCustomer: true }).ok).toBe(true)
  })
})

describe('billing notification copy', () => {
  it('renders the new kinds', () => {
    expect(renderNotification('receipt', { amountCents: 2800 }).body).toBe('We charged $28. Thank you. Your receipt is on the billing page.')
    expect(renderNotification('plan_cancelling', { end: 'Wed, Dec 30' }).body).toContain('Wed, Dec 30')
    expect(renderNotification('payment_failed_admin', { amountCents: 5000 }).body).toContain('$50')
    expect(renderNotification('plan_paused_admin').title).toBe('Plan paused')
  })
})
