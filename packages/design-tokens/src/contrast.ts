/** WCAG 2.x relative luminance and contrast ratio for #RRGGBB colors. */

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m || m[1] === undefined) throw new Error(`expected #RRGGBB, got ${hex}`)
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function channel(c: number): number {
  const s = c / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex)
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** WCAG AA minimum: 4.5 for normal text, 3 for large text (24 px, or 18.66 px bold) and UI components. */
export function requiredRatio(kind: 'text' | 'large-text' | 'ui'): number {
  return kind === 'text' ? 4.5 : 3
}
