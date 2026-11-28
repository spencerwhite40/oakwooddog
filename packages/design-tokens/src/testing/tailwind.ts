/**
 * Test helper (Node only): compile Tailwind v4 with the generated theme and report which
 * class candidates produce CSS. Used to prove that every class a component uses exists in
 * the token theme, since the theme resets Tailwind's default palette, spacing, radii and so on.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compile } from 'tailwindcss'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)

export const themeCssPath = join(here, '..', 'generated', 'theme.css')

async function loadStylesheet(id: string, base: string) {
  let path: string
  if (id === 'tailwindcss') path = require.resolve('tailwindcss/index.css')
  else if (id.startsWith('tailwindcss/')) path = require.resolve(id.endsWith('.css') ? id : `${id}.css`)
  else if (id === '@opc/design-tokens/theme.css') path = themeCssPath
  else path = join(base, id)
  return { path, base: dirname(path), content: readFileSync(path, 'utf8') }
}

export interface TailwindCompiler {
  /** CSS for exactly these candidates (no preflight output beyond theme variables). */
  build(candidates: string[]): string
  /** True when the candidate produces at least one rule. */
  exists(candidate: string): boolean
}

export async function tokenTailwind(extraCss = ''): Promise<TailwindCompiler> {
  const input = `@import "tailwindcss/theme" theme(static);\n@import "tailwindcss/utilities";\n@import "@opc/design-tokens/theme.css";\n${extraCss}`
  const compiler = await compile(input, { base: here, loadStylesheet })
  const empty = compiler.build([])
  // Each probe needs a fresh compiler: build() is cumulative.
  const fresh = async () => compile(input, { base: here, loadStylesheet })
  const probe = await fresh()
  const seen = new Map<string, boolean>()
  let last = empty
  return {
    build(candidates) {
      return compiler.build(candidates)
    },
    exists(candidate) {
      const hit = seen.get(candidate)
      if (hit !== undefined) return hit
      const out = probe.build([candidate])
      const grew = out.length > last.length
      last = out
      seen.set(candidate, grew)
      return grew
    },
  }
}
