/**
 * tokens.json must match docs/design-system.md v1.0 exactly. The expected values below are
 * copied from the document's tables; a change to either side fails here until both agree.
 */
import { describe, expect, test } from 'vitest'
import { tokens, colors, typography, space, radii, shadows, durations, breakpoints, sizes, aspectRatios } from '../index'

describe('color table (design system, Color)', () => {
  const doc: Record<string, string> = {
    'bg-page': '#F8F5EE',
    'bg-surface': '#FFFDF9',
    'bg-inverse': '#172648',
    'bg-inverse-deep': '#0F1A33',
    'text-primary': '#16213A',
    'text-secondary': '#4F5872',
    'text-inverse': '#FFFDF9',
    'border-default': '#E2DCCD',
    accent: '#C2A05A',
    'accent-tint': '#F2EAD6',
    'action-primary': '#172648',
    'action-danger': '#8F2D2A',
    success: '#2F6B47',
    'success-tint': '#E5EEE6',
    warning: '#96671C',
    'warning-tint': '#F5ECD9',
    'danger-tint': '#F4E3DE',
    'focus-ring': '#172648',
  }
  test.each(Object.entries(doc))('%s is %s', (name, hex) => {
    expect(tokens.color[name]?.value).toBe(hex)
  })

  test('only documented colors, plus the two flagged WP-0.8 aliases', () => {
    const extra = Object.keys(tokens.color).filter((k) => !(k in doc))
    expect(extra.sort()).toEqual(['border-control', 'focus-ring-inverse'])
    for (const k of extra) {
      const t = tokens.color[k]!
      expect(t.aliasOf).toBeDefined()
      expect(t.value).toBe(tokens.color[t.aliasOf!]!.value)
    }
  })

  test('native constants carry the same values', () => {
    expect(colors.bgPage).toBe('#F8F5EE')
    expect(colors.actionDanger).toBe('#8F2D2A')
    expect(Object.keys(colors)).toHaveLength(Object.keys(tokens.color).length)
  })
})

describe('type scale (design system, Type)', () => {
  const doc: [string, 'serif' | 'sans' | 'script', number, number, number][] = [
    ['display', 'serif', 64, 68, 400],
    ['title', 'serif', 40, 46, 400],
    ['price', 'serif', 28, 32, 500],
    ['heading', 'serif', 22, 28, 500],
    ['flourish', 'script', 40, 48, 400],
    ['body', 'sans', 16, 26, 400],
    ['secondary', 'sans', 14, 22, 400],
    ['caption', 'sans', 12, 16, 500],
    ['button', 'sans', 14, 20, 500],
  ]
  test.each(doc)('%s: %s %i/%i %i', (name, font, size, lh, weight) => {
    expect(tokens.type[name]).toMatchObject({ font, size, lineHeight: lh, weight })
  })
  test('uppercase label: 12 px, 500, 3.2 px tracking', () => {
    expect(tokens.type['label']).toMatchObject({ size: 12, weight: 500, letterSpacing: 3.2, uppercase: true })
    expect(typography.label.textTransform).toBe('uppercase')
  })
  test('families and minimum size', () => {
    expect(tokens.font.serif.family).toBe('Playfair Display')
    expect(tokens.font.sans.family).toBe('Manrope')
    expect(tokens.font.script.family).toBe('Pinyon Script')
    for (const t of Object.values(tokens.type)) expect(t.size).toBeGreaterThanOrEqual(tokens.typeRules.minSize)
    expect(tokens.typeRules).toMatchObject({ minSize: 12, maxLineCh: 65 })
  })
})

describe('foundations', () => {
  test('spacing is 4, 8, 16, 24, 48, 88, 144 and nothing else', () => {
    expect(Object.values(space)).toEqual([4, 8, 16, 24, 48, 88, 144])
  })
  test('radius 2, 4, full', () => {
    expect(radii).toEqual({ control: 2, card: 4, full: 9999 })
  })
  test('the one shadow, verbatim', () => {
    expect(Object.keys(tokens.shadow)).toEqual(['float'])
    expect(shadows.float.boxShadow).toBe('0 1px 2px rgba(26,42,34,.04), 0 16px 40px rgba(26,42,34,.08)')
  })
  test('breakpoints 480, 768, 1120', () => {
    expect(breakpoints).toEqual({ sm: 480, md: 768, lg: 1120 })
  })
  test('motion 150 / 250 ms, ease-out', () => {
    expect(durations).toEqual({ state: 150, enter: 250 })
    expect(tokens.motion.easing['out']?.value).toBe('ease-out')
  })
  test('tap target 44, walker buttons 56, icons 20 and 24, content 1120', () => {
    expect(sizes).toMatchObject({ tap: 44, tapLg: 56, icon: 20, iconBar: 24, monogramMin: 24, content: 1120 })
  })
  test('photo aspect 4:3, avatar 1:1', () => {
    expect(aspectRatios.photo).toBeCloseTo(4 / 3)
    expect(aspectRatios.avatar).toBe(1)
  })
})
