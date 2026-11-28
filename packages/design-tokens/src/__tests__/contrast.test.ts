/**
 * Token contrast test (design system, Color rules and Accessibility checklist):
 * every text/background and UI/background pair meets the ratio it requires.
 */
import { describe, expect, test } from 'vitest'
import { contrastRatio, tokens, luminance, hexToRgb } from '../index'

const hex = (name: string) => {
  const c = tokens.color[name]
  if (!c) throw new Error(`pair names unknown color ${name}`)
  return c.value
}

describe('contrast helpers', () => {
  test('black on white is 21:1, same color is 1:1', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5)
    expect(contrastRatio('#1B2A4A', '#1B2A4A')).toBe(1)
    expect(luminance('#FFFFFF')).toBe(1)
  })
  test('rejects anything but #RRGGBB', () => {
    expect(() => hexToRgb('#fff')).toThrow()
    expect(() => hexToRgb('navy')).toThrow()
  })
})

describe('every listed pair meets its minimum', () => {
  test.each(tokens.contrast.pairs.map((p) => [p.fg, p.bg, p.min, p.use] as const))(
    '%s on %s >= %d:1 (%s)',
    (fg, bg, min) => {
      expect(contrastRatio(hex(fg), hex(bg))).toBeGreaterThanOrEqual(min)
    },
  )

  test('minimums are only 4.5 (text) or 3 (large text, UI)', () => {
    for (const p of tokens.contrast.pairs) expect([4.5, 3]).toContain(p.min)
  })
})

describe('coverage', () => {
  const covered = new Set(tokens.contrast.pairs.flatMap((p) => [p.fg, p.bg]))
  const exempt = new Set(tokens.contrast.decorative.map((p) => p.fg))

  test('every color token is checked as a foreground or a background (or listed as decorative)', () => {
    const missing = Object.keys(tokens.color).filter((k) => !covered.has(k) && !exempt.has(k))
    expect(missing).toEqual([])
  })

  test('every background is checked against both text colors that sit on it', () => {
    const lightBgs = ['bg-page', 'bg-surface', 'accent-tint', 'success-tint', 'warning-tint', 'danger-tint']
    for (const bg of lightBgs) {
      for (const fg of ['text-primary', 'text-secondary']) {
        expect(tokens.contrast.pairs.some((p) => p.fg === fg && p.bg === bg && p.min === 4.5), `${fg} on ${bg}`).toBe(true)
      }
    }
    for (const bg of ['bg-inverse', 'bg-inverse-deep', 'action-primary', 'action-danger']) {
      expect(tokens.contrast.pairs.some((p) => p.fg === 'text-inverse' && p.bg === bg && p.min === 4.5), bg).toBe(true)
    }
  })

  test('decorative pairs are only border-default (controls use border-control)', () => {
    expect(new Set(tokens.contrast.decorative.map((p) => p.fg))).toEqual(new Set(['border-default']))
  })
})

describe('the never rules are right to forbid', () => {
  test.each(tokens.contrast.forbidden.map((p) => [p.fg, p.bg, p.why] as const))('%s on %s fails text contrast (%s)', (fg, bg) => {
    expect(contrastRatio(hex(fg), hex(bg))).toBeLessThan(4.5)
  })

  test('no allowed text pair uses gold or warning as the foreground', () => {
    const textPairs = tokens.contrast.pairs.filter((p) => p.min === 4.5)
    expect(textPairs.filter((p) => p.fg === 'accent' || p.fg === 'warning')).toEqual([])
  })
})
