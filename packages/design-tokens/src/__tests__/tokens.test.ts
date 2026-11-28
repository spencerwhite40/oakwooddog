/**
 * tokens.json must match docs/design-system.md v1.0 exactly. The expected values below are
 * copied from the document's tables; a change to either side fails here until both agree.
 */
import { describe, expect, test } from 'vitest'
import { tokens, colors, typography, space, radii, shadows, durations, breakpoints, sizes, aspectRatios } from '../index'

describe('color table (design system, Color)', () => {
  const doc: Record<string, string> = {
    'bg-page': '#FBF8F1',
    'bg-surface': '#FFFFFF',
    'bg-inverse': '#1B2A4A',
    'bg-inverse-deep': '#131E36',
    'text-primary': '#1B2A4A',
    'text-secondary': '#4A5673',
    'text-inverse': '#FFFFFF',
    'border-default': '#D8D2C2',
    accent: '#D9A520',
    'accent-tint': '#F3E4B5',
    'action-primary': '#1B2A4A',
    'action-danger': '#B3261E',
    success: '#2E7D4F',
    'success-tint': '#E3F1E8',
    warning: '#B7791F',
    'warning-tint': '#F8EBCF',
    'danger-tint': '#F6DEDB',
    'focus-ring': '#1B2A4A',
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
    expect(colors.bgPage).toBe('#FBF8F1')
    expect(colors.actionDanger).toBe('#B3261E')
    expect(Object.keys(colors)).toHaveLength(Object.keys(tokens.color).length)
  })
})

describe('type scale (design system, Type)', () => {
  const doc: [string, 'serif' | 'sans', number, number, number][] = [
    ['display', 'serif', 40, 44, 400],
    ['title', 'serif', 32, 38, 400],
    ['price', 'serif', 26, 32, 400],
    ['heading', 'sans', 20, 26, 700],
    ['body', 'sans', 16, 24, 400],
    ['secondary', 'sans', 14, 20, 400],
    ['caption', 'sans', 12, 16, 500],
    ['button', 'sans', 16, 24, 700],
  ]
  test.each(doc)('%s: %s %i/%i %i', (name, font, size, lh, weight) => {
    expect(tokens.type[name]).toMatchObject({ font, size, lineHeight: lh, weight })
  })
  test('uppercase label: 13 px, 700, 1.2 px tracking', () => {
    expect(tokens.type['label']).toMatchObject({ size: 13, weight: 700, letterSpacing: 1.2, uppercase: true })
    expect(typography.label.textTransform).toBe('uppercase')
  })
  test('families and minimum size', () => {
    expect(tokens.font.serif.family).toBe('DM Serif Display')
    expect(tokens.font.sans.family).toBe('DM Sans')
    for (const t of Object.values(tokens.type)) expect(t.size).toBeGreaterThanOrEqual(tokens.typeRules.minSize)
    expect(tokens.typeRules).toMatchObject({ minSize: 12, maxLineCh: 65 })
  })
})

describe('foundations', () => {
  test('spacing is 4, 8, 16, 24, 40, 64 and nothing else', () => {
    expect(Object.values(space)).toEqual([4, 8, 16, 24, 40, 64])
  })
  test('radius 8, 12, full', () => {
    expect(radii).toEqual({ control: 8, card: 12, full: 9999 })
  })
  test('the one shadow, verbatim', () => {
    expect(Object.keys(tokens.shadow)).toEqual(['float'])
    expect(shadows.float.boxShadow).toBe('0 1px 2px rgba(27,42,74,.08), 0 4px 12px rgba(27,42,74,.06)')
  })
  test('breakpoints 480, 768, 1080', () => {
    expect(breakpoints).toEqual({ sm: 480, md: 768, lg: 1080 })
  })
  test('motion 150 / 250 ms, ease-out', () => {
    expect(durations).toEqual({ state: 150, enter: 250 })
    expect(tokens.motion.easing['out']?.value).toBe('ease-out')
  })
  test('tap target 44, walker buttons 56, icons 20 and 24, content 1080', () => {
    expect(sizes).toMatchObject({ tap: 44, tapLg: 56, icon: 20, iconBar: 24, monogramMin: 24, content: 1080 })
  })
  test('photo aspect 4:3, avatar 1:1', () => {
    expect(aspectRatios.photo).toBeCloseTo(4 / 3)
    expect(aspectRatios.avatar).toBe(1)
  })
})
