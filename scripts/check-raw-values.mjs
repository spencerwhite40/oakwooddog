#!/usr/bin/env node
/**
 * No raw values (design system, rule 3). Scans app and UI source for hex colors, rgb()/hsl(),
 * raw font sizes, raw lengths in Tailwind arbitrary values, font-family, box-shadow and
 * border-radius literals. All of these belong in packages/design-tokens/tokens.json.
 *
 * A deliberate exception carries `design-exception: <reason>` on the same line or the line above.
 *
 *   node scripts/check-raw-values.mjs              scan the repo this script lives in
 *   node scripts/check-raw-values.mjs --root DIR   scan another tree (used by the tests)
 *
 * Exit code 1 when anything is found.
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const rootArg = args.indexOf('--root')
const root = rootArg >= 0 && args[rootArg + 1] ? args[rootArg + 1] : join(dirname(fileURLToPath(import.meta.url)), '..')

/** Where to look, and which extensions. The token package itself is the one place raw values live. */
const TARGETS = [
  { dir: 'apps', ext: ['.ts', '.tsx', '.css'] },
  { dir: join('packages', 'ui'), ext: ['.ts', '.tsx', '.css'] },
  { dir: join('packages', 'ui-native'), ext: ['.ts', '.tsx'] },
]
const SKIP_DIRS = new Set(['node_modules', '.next', '.turbo', 'dist', 'build', 'coverage', '.expo', 'generated', 'ios', 'android'])

export const RULES = [
  { id: 'hex-color', re: /(?<![&\w])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g, msg: 'raw hex color; use a color token' },
  { id: 'color-function', re: /\b(?:rgba?|hsla?|hwb|oklch|oklab)\(/g, msg: 'raw color function; use a color token' },
  { id: 'font-size', re: /font-size\s*:\s*-?[\d.]+(?:px|rem|em|pt)\b/gi, msg: 'raw font size; use a type token (text-body, text-small, ...)' },
  { id: 'font-size', re: /\bfontSize\s*:\s*['"`]?[\d.]+/g, msg: 'raw font size; use a type token' },
  { id: 'arbitrary-length', re: /-\[-?[\d.]+(?:px|rem|em|pt|vh|vw|%)?\]/g, msg: 'raw length in a Tailwind arbitrary value; use a spacing or size token' },
  { id: 'arbitrary-color', re: /\b(?:bg|text|border(?:-[trblxy])?|fill|stroke|outline|ring|decoration|accent|caret|from|via|to|divide|placeholder|shadow)-\[(?:#|rgb|hsl|oklch|color:|var\()/g, msg: 'raw color in a Tailwind arbitrary value; use a color token' },
  { id: 'font-family', re: /font-family\s*:(?!\s*(?:var\(|inherit\b|initial\b|unset\b))/gi, msg: 'raw font family; use font-sans or font-serif' },
  { id: 'font-family', re: /\bfontFamily\s*:\s*['"`](?!var\()/g, msg: 'raw font family; use a font token' },
  { id: 'font-family', re: /\bfont-\[/g, msg: 'raw font in a Tailwind arbitrary value; use font-sans or font-serif' },
  { id: 'box-shadow', re: /box-shadow\s*:(?!\s*(?:var\(|none\b|inherit\b|initial\b|unset\b))/gi, msg: 'raw box-shadow; use shadow-float' },
  { id: 'box-shadow', re: /\bboxShadow\s*:\s*['"`](?!var\(|none['"`])/g, msg: 'raw box-shadow; use the float shadow token' },
  { id: 'box-shadow', re: /\bshadow-\[/g, msg: 'raw box-shadow in a Tailwind arbitrary value; use shadow-float' },
  { id: 'border-radius', re: /border(?:-(?:top|bottom)-(?:left|right))?-radius\s*:(?!\s*(?:var\(|0\b|inherit\b|initial\b|unset\b))/gi, msg: 'raw border-radius; use rounded-control, rounded-card or rounded-full' },
  { id: 'border-radius', re: /\bborder(?:Top|Bottom)?(?:Left|Right)?Radius\s*:(?!\s*(?:['"`]?var\(|0\b))/g, msg: 'raw border radius; use a radius token' },
  { id: 'border-radius', re: /\brounded(?:-[a-z]{1,2})?-\[/g, msg: 'raw radius in a Tailwind arbitrary value; use a radius token' },
]

function* walk(dir, exts) {
  let entries
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) yield* walk(p, exts)
    else if (exts.some((e) => name.endsWith(e)) && !name.endsWith('.d.ts')) yield p
  }
}

export function scanText(text) {
  const hits = []
  const lines = text.split(/\r?\n/)
  lines.forEach((line, i) => {
    if (line.includes('design-exception:')) return
    if (i > 0 && (lines[i - 1] ?? '').includes('design-exception:')) return
    for (const rule of RULES) {
      rule.re.lastIndex = 0
      let m
      while ((m = rule.re.exec(line))) {
        hits.push({ line: i + 1, col: m.index + 1, rule: rule.id, msg: rule.msg, text: m[0] })
      }
    }
  })
  return hits
}

function main() {
  let count = 0
  let files = 0
  for (const t of TARGETS) {
    const base = join(root, t.dir)
    if (!existsSync(base)) continue
    for (const file of walk(base, t.ext)) {
      files++
      for (const h of scanText(readFileSync(file, 'utf8'))) {
        count++
        console.error(`${relative(root, file).split(sep).join('/')}:${h.line}:${h.col}  ${h.rule}  ${h.msg}  (${h.text})`)
      }
    }
  }
  if (count > 0) {
    console.error(`\n${count} raw value${count === 1 ? '' : 's'} found. Move them into packages/design-tokens/tokens.json, or mark a deliberate exception with "design-exception: <reason>".`)
    process.exit(1)
  }
  console.log(`check-raw-values: ${files} files clean`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
