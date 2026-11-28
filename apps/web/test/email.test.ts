import { describe, expect, it } from 'vitest'
import { colors } from '@opc/design-tokens/native'
import { EMAIL_KINDS, renderEmail, SAMPLE_DATA } from '@/emails'

const expected = ['welcome', 'verify_email', 'intake_reminder', 'receipt', 'payment_failed', 'plan_paused', 'plan_cancelling', 'meet_greet_confirmed', 'walker_approved']

describe('email templates (WP-2.12)', () => {
  it('has every template the brief lists', () => {
    expect(EMAIL_KINDS).toEqual(expect.arrayContaining(expected))
  })

  it.each(EMAIL_KINDS)('%s renders HTML and a plain-text fallback', async (kind) => {
    const r = await renderEmail(kind, SAMPLE_DATA[kind] as never)
    expect(r.subject.length).toBeGreaterThan(3)
    expect(r.html).toMatch(/^<!DOCTYPE html/i)
    // The fallback is real text: no tags, no empty placeholders, and it carries the footer.
    expect(r.text.length).toBeGreaterThan(60)
    expect(r.text).not.toMatch(/<[a-z/]/i)
    expect(r.text).not.toMatch(/undefined|null|NaN|\[object/)
    expect(r.text).toContain('Oakwood Pet Care, Oakwood, Ohio.')
    // Copy rule: no dashes as punctuation.
    expect(r.text).not.toMatch(/ [-–—] /)
  })

  it('takes its colors from the design tokens', async () => {
    const r = await renderEmail('welcome', SAMPLE_DATA.welcome)
    const tokenColors = new Set(Object.values(colors as Record<string, string>).map((c) => c.toLowerCase()))
    const used = [...r.html.matchAll(/#[0-9a-f]{3,8}\b/gi)].map((m) => m[0].toLowerCase())
    expect(used.length).toBeGreaterThan(0)
    for (const c of used) expect(tokenColors.has(c)).toBe(true)
  })

  it('a receipt shows each line, the promotion, credit and card amounts as money', async () => {
    const r = await renderEmail('receipt', SAMPLE_DATA.receipt)
    expect(r.text).toContain('30-minute walk, Biscuit')
    expect(r.text).toContain('30-minute walk, Biscuit: $28\n')
    expect(r.text).toContain('Promotion: -$5.60')
    expect(r.text).toContain('Credit applied: -$5')
    expect(r.text).toContain('Charged to your card: $27.40')
    expect(r.text).toContain('https://oakwoodpetcare.example/receipt/sample')
  })

  it('a reply keeps its line breaks in the text version', async () => {
    const r = await renderEmail('support_reply', SAMPLE_DATA.support_reply)
    expect(r.subject).toContain('#A1B2C3')
    expect(r.text).toContain('> Yes, you can move Tuesday to Wednesday.\n> Just reply here and we will do it.')
  })
})
