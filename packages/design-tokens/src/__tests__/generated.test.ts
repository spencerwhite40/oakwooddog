/**
 * Generated files are current (nobody edits them by hand), and the Tailwind theme exposes
 * exactly the token scale: token classes exist, Tailwind's defaults do not.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import { buildNativeTs, buildThemeCss, buildTokensCss, rem, shadowValue } from '../build'
import { tokens } from '../index'
import { tokenTailwind, type TailwindCompiler } from '../testing/tailwind'

const gen = join(import.meta.dirname, '..', 'generated')
const read = (f: string) => readFileSync(join(gen, f), 'utf8')

describe('generated files are up to date', () => {
  test.each([
    ['tokens.css', buildTokensCss],
    ['theme.css', buildThemeCss],
    ['native.ts', buildNativeTs],
  ] as const)('%s', (file, build) => {
    expect(read(file)).toBe(build(tokens))
  })
})

describe('tokens.css', () => {
  test('declares every color and the shadow', () => {
    const css = read('tokens.css')
    for (const [k, v] of Object.entries(tokens.color)) expect(css).toContain(`--opc-color-${k}: ${v.value};`)
    expect(css).toContain(`--opc-shadow-float: ${shadowValue(tokens, 'float')};`)
    expect(css).toContain('--opc-type-body-size: 1rem;')
  })
  test('rem conversion', () => {
    expect(rem(16)).toBe('1rem')
    expect(rem(13)).toBe('0.8125rem')
    expect(rem(0)).toBe('0')
  })
})

describe('Tailwind theme', () => {
  let tw: TailwindCompiler
  beforeAll(async () => {
    tw = await tokenTailwind()
  })

  test.each([
    'bg-page', 'bg-surface', 'bg-inverse', 'bg-inverse-deep', 'bg-accent-tint', 'bg-action-primary', 'bg-success-tint',
    'text-primary', 'text-secondary', 'text-inverse', 'text-danger',
    'border-default', 'border-control', 'border-primary', 'outline-focus', 'outline-focus-inverse',
    'font-serif', 'font-sans',
    'text-display', 'text-title', 'text-price', 'text-heading', 'text-body', 'text-small', 'text-caption', 'text-button', 'text-label',
    'p-xs', 'p-sm', 'p-md', 'p-lg', 'p-xl', 'p-2xl', 'gap-md', 'min-h-tap', 'min-h-tap-lg', 'size-icon', 'size-icon-bar',
    'rounded-control', 'rounded-card', 'rounded-full', 'shadow-float',
    'max-w-content', 'max-w-prose', 'duration-state', 'duration-enter', 'ease-out', 'aspect-photo',
    'sm:p-md', 'md:p-lg', 'lg:p-xl',
  ])('%s exists', (c) => {
    expect(tw.exists(c)).toBe(true)
  })

  test.each(['bg-red-500', 'text-gray-700', 'p-3', 'm-5', 'gap-2', 'rounded-lg', 'rounded-md', 'shadow-md', 'shadow-lg', 'text-sm', 'text-xl', 'font-mono', 'xl:p-md'])(
    'Tailwind default %s is gone',
    (c) => {
      expect(tw.exists(c)).toBe(false)
    },
  )

  test('type classes carry size, line height and weight', () => {
    const css = tw.build(['text-small', 'text-label'])
    expect(css).toMatch(/\.text-small\s*\{[^}]*font-size:\s*var\(--text-small\)/)
    expect(css).toContain('--text-small: 0.875rem')
    expect(css).toContain('--text-label--letter-spacing: 0.075rem')
  })
})
