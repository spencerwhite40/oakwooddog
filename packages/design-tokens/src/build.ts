/**
 * Pure generators: tokens.json in, file contents out. scripts/generate.ts writes them to
 * src/generated; the tests regenerate in memory and compare, so a hand edit to a
 * generated file fails the build.
 */
import type { Tokens } from './types'

const HEADER = 'GENERATED from packages/design-tokens/tokens.json by scripts/generate.ts. Do not edit.'

/** px to rem at a 16 px root, so text scales with the user's font size. */
export function rem(px: number): string {
  const v = Math.round((px / 16) * 10000) / 10000
  return v === 0 ? '0' : `${v}rem`
}

export function fontStack(family: string, fallback: string[]): string {
  const q = (f: string) => (/[\s]/.test(f) ? `"${f}"` : f)
  return [family, ...fallback].map(q).join(', ')
}

export function rgba(hex: string, opacity: number): string {
  const n = parseInt(hex.slice(1), 16)
  const op = String(opacity).replace(/^0\./, '.')
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${op})`
}

export function shadowValue(t: Tokens, name: string): string {
  const s = t.shadow[name]
  if (!s) throw new Error(`unknown shadow ${name}`)
  return s.layers
    .map((l) => {
      const parts = [l.x, l.y, l.blur].map((v) => (v === 0 ? '0' : `${v}px`))
      if (l.spread !== 0) parts.push(`${l.spread}px`)
      return `${parts.join(' ')} ${rgba(l.color, l.opacity)}`
    })
    .join(', ')
}

/** Tailwind font-size key for a type style. "secondary" would collide with the text-secondary color. */
export function twTypeKey(style: string): string {
  return style === 'secondary' ? 'small' : style
}

/** Which Tailwind color namespaces get a short alias for each semantic color. */
export function twColorAliases(t: Tokens): {
  background: Record<string, string>
  text: Record<string, string>
  border: Record<string, string>
  outline: Record<string, string>
} {
  const c = (k: string) => {
    const v = t.color[k]
    if (!v) throw new Error(`unknown color ${k}`)
    return v.value
  }
  const background: Record<string, string> = {}
  for (const k of Object.keys(t.color)) {
    if (k.startsWith('text-') || k.startsWith('border-') || k.startsWith('focus-')) continue
    background[k.replace(/^bg-/, '')] = c(k)
  }
  const text: Record<string, string> = {
    primary: c('text-primary'),
    secondary: c('text-secondary'),
    inverse: c('text-inverse'),
    danger: c('action-danger'),
    success: c('success'),
    warning: c('warning'),
    accent: c('accent'),
  }
  const border: Record<string, string> = {
    default: c('border-default'),
    control: c('border-control'),
    primary: c('action-primary'),
    danger: c('action-danger'),
    accent: c('accent'),
    inverse: c('text-inverse'),
  }
  const outline: Record<string, string> = {
    focus: c('focus-ring'),
    'focus-inverse': c('focus-ring-inverse'),
  }
  return { background, text, border, outline }
}

function block(lines: string[], indent = '  '): string {
  return lines.map((l) => (l === '' ? '' : indent + l)).join('\n')
}

/** Plain CSS custom properties, prefixed --opc-, for any CSS that is not Tailwind. */
export function buildTokensCss(t: Tokens): string {
  const out: string[] = []
  out.push('/* color */')
  for (const [k, v] of Object.entries(t.color)) out.push(`--opc-color-${k}: ${v.value};`)
  out.push('', '/* font */')
  out.push(`--opc-font-serif: ${fontStack(t.font.serif.family, t.font.serif.fallback)};`)
  out.push(`--opc-font-sans: ${fontStack(t.font.sans.family, t.font.sans.fallback)};`)
  out.push(`--opc-font-script: ${fontStack(t.font.script.family, t.font.script.fallback)};`)
  out.push('', '/* type */')
  for (const [k, v] of Object.entries(t.type)) {
    out.push(`--opc-type-${k}-font: var(--opc-font-${v.font});`)
    out.push(`--opc-type-${k}-size: ${rem(v.size)};`)
    out.push(`--opc-type-${k}-line-height: ${rem(v.lineHeight)};`)
    out.push(`--opc-type-${k}-weight: ${v.weight};`)
    if (v.letterSpacing !== undefined) out.push(`--opc-type-${k}-letter-spacing: ${rem(v.letterSpacing)};`)
  }
  out.push('', '/* space */')
  for (const [k, v] of Object.entries(t.space)) out.push(`--opc-space-${k}: ${rem(v)};`)
  out.push('', '/* size */')
  for (const [k, v] of Object.entries(t.size)) out.push(`--opc-size-${k}: ${rem(v.value)};`)
  out.push('', '/* stroke */')
  for (const [k, v] of Object.entries(t.stroke)) out.push(`--opc-stroke-${k}: ${k === 'icon' ? v.value : `${v.value}px`};`)
  out.push('', '/* radius */')
  for (const [k, v] of Object.entries(t.radius)) out.push(`--opc-radius-${k}: ${v.value}px;`)
  out.push('', '/* shadow */')
  for (const k of Object.keys(t.shadow)) out.push(`--opc-shadow-${k}: ${shadowValue(t, k)};`)
  out.push('', '/* motion */')
  for (const [k, v] of Object.entries(t.motion.duration)) out.push(`--opc-duration-${k}: ${v.value}ms;`)
  for (const [k, v] of Object.entries(t.motion.easing)) out.push(`--opc-ease-${k}: ${v.value};`)
  out.push('', '/* breakpoints (reference only: custom properties do not work in media queries) */')
  for (const [k, v] of Object.entries(t.breakpoint)) out.push(`--opc-breakpoint-${k}: ${v}px;`)
  out.push('', '/* aspect */')
  for (const [k, v] of Object.entries(t.aspect)) out.push(`--opc-aspect-${k}: ${v.value[0]} / ${v.value[1]};`)
  out.push(`--opc-line-max: ${t.typeRules.maxLineCh}ch;`)

  return `/* ${HEADER} */\n:root {\n${block(out)}\n}\n`
}

/** Tailwind v4 theme. Every default namespace the system constrains is reset, so only token classes exist. */
export function buildThemeCss(t: Tokens): string {
  const a = twColorAliases(t)
  const out: string[] = []
  out.push('/* Colors: full semantic names (bg-bg-page, fill-accent, ...) and short aliases per utility. */')
  out.push('--color-*: initial;')
  for (const [k, v] of Object.entries(t.color)) out.push(`--color-${k}: ${v.value};`)
  out.push('', '/* bg-page, bg-surface, bg-inverse, bg-accent-tint, bg-action-primary, ... */')
  for (const [k, v] of Object.entries(a.background)) out.push(`--background-color-${k}: ${v};`)
  out.push('', '/* border-default, border-control, border-primary, ... */')
  for (const [k, v] of Object.entries(a.border)) out.push(`--border-color-${k}: ${v};`)
  out.push('', '/* outline-focus, outline-focus-inverse */')
  for (const [k, v] of Object.entries(a.outline)) out.push(`--outline-color-${k}: ${v};`)

  out.push('', '/* Fonts */', '--font-*: initial;')
  out.push(`--font-serif: ${fontStack(t.font.serif.family, t.font.serif.fallback)};`)
  out.push(`--font-sans: ${fontStack(t.font.sans.family, t.font.sans.fallback)};`)
  out.push(`--font-script: ${fontStack(t.font.script.family, t.font.script.fallback)};`)

  out.push('', '/* Type scale: text-display, text-title, text-price, text-heading, text-body, text-small (the Secondary style), text-caption, text-button, text-label */')
  out.push('--text-*: initial;')
  for (const [k, v] of Object.entries(t.type)) {
    const key = twTypeKey(k)
    out.push(`--text-${key}: ${rem(v.size)};`)
    out.push(`--text-${key}--line-height: ${rem(v.lineHeight)};`)
    out.push(`--text-${key}--font-weight: ${v.weight};`)
    if (v.letterSpacing !== undefined) out.push(`--text-${key}--letter-spacing: ${rem(v.letterSpacing)};`)
  }
  // Text colors live in --text-color-*, inside the --text-* namespace, so they come after its reset.
  out.push('/* text-primary, text-secondary, text-inverse, text-danger, text-success, text-warning, text-accent */')
  for (const [k, v] of Object.entries(a.text)) out.push(`--text-color-${k}: ${v};`)

  out.push('', '/* Spacing: p-xs (4), p-sm (8), p-md (16), p-lg (24), p-xl (40), p-2xl (64), plus fixed sizes */')
  out.push('--spacing-*: initial;')
  out.push('--spacing-0: 0;')
  for (const [k, v] of Object.entries(t.space)) out.push(`--spacing-${k}: ${rem(v)};`)
  for (const [k, v] of Object.entries(t.size)) {
    if (k === 'content') continue
    out.push(`--spacing-${k}: ${rem(v.value)};`)
  }

  out.push('', '/* Widths */', '--container-*: initial;')
  const content = t.size['content']
  if (!content) throw new Error('size.content missing')
  out.push(`--container-content: ${rem(content.value)};`)
  out.push(`--container-prose: ${t.typeRules.maxLineCh}ch;`)

  out.push('', '/* Radius */', '--radius-*: initial;')
  for (const [k, v] of Object.entries(t.radius)) out.push(`--radius-${k}: ${v.value}px;`)

  out.push('', '/* The one shadow */', '--shadow-*: initial;', '--inset-shadow-*: initial;', '--drop-shadow-*: initial;', '--text-shadow-*: initial;')
  for (const k of Object.keys(t.shadow)) out.push(`--shadow-${k}: ${shadowValue(t, k)};`)

  out.push('', '/* Breakpoints: sm 480, md 768, lg 1080 */', '--breakpoint-*: initial;')
  for (const [k, v] of Object.entries(t.breakpoint)) out.push(`--breakpoint-${k}: ${rem(v)};`)

  out.push('', '/* Motion: duration-state, duration-enter, ease-out */', '--ease-*: initial;')
  for (const [k, v] of Object.entries(t.motion.easing)) out.push(`--ease-${k}: ${v.value};`)
  for (const [k, v] of Object.entries(t.motion.duration)) out.push(`--transition-duration-${k}: ${v.value}ms;`)
  const state = t.motion.duration['state']
  if (!state) throw new Error('motion.duration.state missing')
  out.push(`--default-transition-duration: ${state.value}ms;`)
  out.push('--default-transition-timing-function: ease-out;')

  out.push('', '/* Aspect */', '--aspect-*: initial;')
  for (const [k, v] of Object.entries(t.aspect)) out.push(`--aspect-${k}: ${v.value[0]} / ${v.value[1]};`)

  return `/* ${HEADER}\n   Import after "tailwindcss": @import "tailwindcss"; @import "@opc/design-tokens/theme.css"; */\n@theme {\n${block(out)}\n}\n`
}

function camel(s: string): string {
  return s.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase())
}

function lit(v: unknown): string {
  return JSON.stringify(v, null, 2)
    .replace(/"([A-Za-z_$][A-Za-z0-9_$]*)":/g, '$1:')
    .replace(/"/g, "'")
}

/** Native family names, one per bundled weight (expo-font loads each weight as its own family). */
export function nativeFontName(family: string, weight: number): string {
  const base = family.replace(/\s+/g, '')
  const w = weight === 400 ? 'Regular' : weight === 500 ? 'Medium' : weight === 600 ? 'SemiBold' : weight === 700 ? 'Bold' : String(weight)
  return `${base}-${w}`
}

export function buildNativeTs(t: Tokens): string {
  const colors: Record<string, string> = {}
  for (const [k, v] of Object.entries(t.color)) colors[camel(k)] = v.value
  const fonts = {
    serif: Object.fromEntries(t.font.serif.weights.map((w) => [String(w), nativeFontName(t.font.serif.family, w)])),
    sans: Object.fromEntries(t.font.sans.weights.map((w) => [String(w), nativeFontName(t.font.sans.family, w)])),
    script: Object.fromEntries(t.font.script.weights.map((w) => [String(w), nativeFontName(t.font.script.family, w)])),
  }
  const type: Record<string, Record<string, string | number>> = {}
  for (const [k, v] of Object.entries(t.type)) {
    const fam = t.font[v.font]
    const entry: Record<string, string | number> = {
      fontFamily: nativeFontName(fam.family, v.weight),
      fontSize: v.size,
      lineHeight: v.lineHeight,
      fontWeight: String(v.weight),
    }
    if (v.letterSpacing !== undefined) entry['letterSpacing'] = v.letterSpacing
    if (v.uppercase) entry['textTransform'] = 'uppercase'
    type[k] = entry
  }
  const shadows: Record<string, Record<string, unknown>> = {}
  for (const [k, s] of Object.entries(t.shadow)) {
    // React Native's legacy shadow props take one layer: use the larger, softer one. Android elevation approximates it.
    const big = [...s.layers].sort((x, y) => y.blur - x.blur)[0]
    if (!big) throw new Error(`shadow ${k} has no layers`)
    shadows[k] = {
      boxShadow: shadowValue(t, k),
      shadowColor: big.color,
      shadowOffset: { width: big.x, height: big.y },
      shadowOpacity: big.opacity,
      shadowRadius: big.blur / 2,
      elevation: 3,
    }
  }
  const map = <T,>(o: Record<string, { value: T }>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [camel(k), v.value]))
  const sections: [string, string, unknown][] = [
    ['colors', 'Semantic colors (camelCase of the token name).', colors],
    ['fontFamilies', 'Bundled font families by weight.', fonts],
    ['typography', 'Text styles, ready for a React Native StyleSheet.', type],
    ['space', 'Spacing scale in px. Nothing else.', t.space],
    ['sizes', 'Fixed sizes in px.', map(t.size)],
    ['strokes', 'Line widths in px.', map(t.stroke)],
    ['radii', 'Corner radii in px; full is a pill.', map(t.radius)],
    ['shadows', 'The one shadow.', shadows],
    ['durations', 'Motion durations in ms.', map(t.motion.duration)],
    [
      'easings',
      'Motion easings as cubic-bezier control points.',
      Object.fromEntries(Object.entries(t.motion.easing).map(([k, v]) => [camel(k), v.bezier])),
    ],
    ['breakpoints', 'Width breakpoints in px.', t.breakpoint],
    [
      'aspectRatios',
      'Photo aspect ratios as width / height.',
      Object.fromEntries(Object.entries(t.aspect).map(([k, v]) => [camel(k), v.value[0] / v.value[1]])),
    ],
  ]
  const body = sections.map(([name, doc, val]) => `/** ${doc} */\nexport const ${name} = ${lit(val)} as const`).join('\n\n')
  const types = [
    'export type ColorName = keyof typeof colors',
    'export type TypeStyle = keyof typeof typography',
    'export type SpaceName = keyof typeof space',
    'export type RadiusName = keyof typeof radii',
  ].join('\n')
  return `// ${HEADER}\n\n${body}\n\n${types}\n`
}
