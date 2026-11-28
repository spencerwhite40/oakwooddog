/** scripts/check-raw-values.mjs: a raw value in app or UI code fails; tokens and marked exceptions pass. */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'

const script = join(import.meta.dirname, '..', '..', '..', '..', 'scripts', 'check-raw-values.mjs')
const repoRoot = join(import.meta.dirname, '..', '..', '..', '..')
const dirs: string[] = []

function run(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'opc-raw-'))
  dirs.push(root)
  for (const [rel, content] of Object.entries(files)) {
    const p = join(root, rel)
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, content)
  }
  const r = spawnSync(process.execPath, [script, '--root', root], { encoding: 'utf8' })
  return { code: r.status, out: `${r.stdout}${r.stderr}` }
}

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('check-raw-values', () => {
  test('a raw hex color in app code fails', () => {
    const r = run({ 'apps/web/app/page.tsx': `export const X = () => <div style={{ color: '#1B2A4A' }} />\n` })
    expect(r.code).toBe(1)
    expect(r.out).toContain('apps/web/app/page.tsx:1')
    expect(r.out).toContain('hex-color')
  })

  test.each([
    ['rgb()', 'packages/ui/src/a.tsx', `const c = 'rgba(0,0,0,.5)'`, 'color-function'],
    ['px font size in CSS', 'apps/web/styles/a.css', `.x { font-size: 14px; }`, 'font-size'],
    ['fontSize in a style object', 'apps/walker/src/a.tsx', `const s = { fontSize: 14 }`, 'font-size'],
    ['Tailwind arbitrary size', 'packages/ui/src/b.tsx', `<p className="text-[15px] p-[13px]" />`, 'arbitrary-length'],
    ['Tailwind arbitrary color', 'packages/ui/src/c.tsx', `<p className="bg-[var(--x)]" />`, 'arbitrary-color'],
    ['box-shadow literal', 'apps/web/styles/b.css', `.x { box-shadow: 0 1px 2px black; }`, 'box-shadow'],
    ['Tailwind arbitrary shadow', 'packages/ui/src/d.tsx', `<p className="shadow-[0_1px_2px_black]" />`, 'box-shadow'],
    ['border-radius literal', 'apps/web/styles/c.css', `.x { border-radius: 6px; }`, 'border-radius'],
    ['borderRadius in a style object', 'apps/walker/src/b.tsx', `const s = { borderRadius: 6 }`, 'border-radius'],
    ['Tailwind arbitrary radius', 'packages/ui/src/e.tsx', `<p className="rounded-[6px]" />`, 'border-radius'],
    ['font-family literal', 'apps/web/styles/d.css', `.x { font-family: Arial; }`, 'font-family'],
  ])('%s fails', (_name, file, content, rule) => {
    const r = run({ [file]: content })
    expect(r.code).toBe(1)
    expect(r.out).toContain(rule)
  })

  test('token classes, token variables and marked exceptions pass', () => {
    const r = run({
      'apps/web/app/ok.tsx': [
        `export const A = () => <div className="bg-page text-primary p-md rounded-card shadow-float" />`,
        `const s = { color: 'var(--opc-color-text-primary)', boxShadow: 'var(--opc-shadow-float)' }`,
        `// design-exception: third-party map style needs a literal`,
        `const mapLine = '#1B2A4A'`,
        `const brandLine = '#1B2A4A' // design-exception: email client fallback`,
        `<a href="#faq">FAQ</a>`,
      ].join('\n'),
      'apps/web/styles/ok.css': `.x { border-radius: var(--opc-radius-card); font-family: var(--opc-font-sans); box-shadow: none; }`,
    })
    expect(r.out).toContain('files clean')
    expect(r.code).toBe(0)
  })

  test('files outside apps and packages/ui are not scanned', () => {
    const r = run({ 'packages/design-tokens/src/generated/tokens.css': `:root { --x: #FFFFFF; }`, 'packages/ui/src/generated/x.ts': `'#FFFFFF'` })
    expect(r.code).toBe(0)
  })

  test('the repository itself is clean', () => {
    const r = spawnSync(process.execPath, [script, '--root', repoRoot], { encoding: 'utf8' })
    expect(`${r.stdout}${r.stderr}`).toContain('files clean')
    expect(r.status).toBe(0)
  })
})
