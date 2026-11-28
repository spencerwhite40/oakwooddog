/**
 * Every Tailwind class the components use must exist in the token theme. The theme resets
 * Tailwind's palette, spacing, radii, shadows and type, so a class like p-3 or bg-gray-100
 * silently produces nothing; this test turns that into a failure.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import { tokenTailwind, type TailwindCompiler } from '@opc/design-tokens/testing/tailwind'

const src = join(import.meta.dirname, '..')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === '__tests__') return []
    const p = join(dir, e.name)
    if (e.isDirectory()) return sourceFiles(p)
    return /\.(ts|tsx)$/.test(e.name) ? [p] : []
  })
}

/** Utility roots we check. Anything else in a string literal (aria values, ids, copy) is ignored. */
const ROOTS = new Set(
  'bg text border rounded shadow p px py pt pb pl pr m mx my mt mb ml mr gap size w h min max font outline ring fill stroke aspect duration ease transition animate inset top left right bottom z grid col row flex items justify self opacity tracking leading underline decoration divide space sr not overflow object whitespace select pointer cursor shrink grow line tabular appearance resize block hidden relative absolute fixed sticky inline uppercase'.split(
    ' ',
  ),
)

const STANDALONE = new Set('block hidden relative absolute fixed sticky flex grid uppercase underline border'.split(' '))

function splitVariants(c: string): string[] {
  const parts: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of c) {
    if (ch === '[') depth++
    if (ch === ']') depth--
    if (ch === ':' && depth === 0) {
      parts.push(cur)
      cur = ''
    } else cur += ch
  }
  parts.push(cur)
  return parts
}

function candidates(): Map<string, string> {
  const found = new Map<string, string>()
  for (const file of sourceFiles(src)) {
    const text = readFileSync(file, 'utf8')
    const literals = text.match(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g) ?? []
    for (const lit of literals) {
      const body = lit.slice(1, -1).replace(/\$\{[^}]*\}/g, ' ')
      for (const tok of body.split(/\s+/)) {
        if (!/^[a-z0-9!\-:/[\]&>=._]+$/.test(tok) || tok.length < 2) continue
        const base = splitVariants(tok).pop() ?? ''
        const root = base.replace(/^-/, '').split('-')[0] ?? ''
        // Bare words like "text" or "left" are prop values; only hyphenated tokens and known single-word utilities count.
        const utility = (base.includes('-') && !base.endsWith('-')) || STANDALONE.has(base)
        if (ROOTS.has(root) && utility) found.set(tok, file.slice(src.length + 1))
      }
    }
  }
  return found
}

describe('component classes exist in the token theme', () => {
  let tw: TailwindCompiler
  const all = candidates()
  beforeAll(async () => {
    tw = await tokenTailwind()
  })

  test('the scan finds the component classes', () => {
    expect(all.size).toBeGreaterThan(150)
    expect(all.has('bg-action-primary')).toBe(true)
  })

  test('the checker rejects classes outside the theme', () => {
    expect(tw.exists('p-3')).toBe(false)
    expect(tw.exists('hover:bg-gray-100')).toBe(false)
    expect(tw.exists('hover:bg-page')).toBe(true)
  })

  test('no class is missing', () => {
    const missing = [...all].filter(([c]) => !tw.exists(c)).map(([c, f]) => `${c} (${f})`)
    expect(missing).toEqual([])
  })
})
