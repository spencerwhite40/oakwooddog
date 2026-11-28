import type { CSSProperties } from 'react'
import { colors, radii, space, strokes, typography } from '@opc/design-tokens/native'

/**
 * Email styles. Mail clients ignore CSS variables and stylesheets, so values are inlined, and every one comes
 * from the design tokens (packages/design-tokens) rather than being typed here.
 */

// design-exception: mail clients need a literal font stack; Jost is the brand face with system fallbacks.
const SANS = "Jost, 'Futura', Helvetica, Arial, sans-serif"
// design-exception: same for the serif display face.
const SERIF = "'Cormorant Garamond', Garamond, Georgia, serif"

/** Width of the message column in px; mail clients render narrower than the web content width. */
const COLUMN = 560

const text = (t: keyof typeof typography, family = SANS): CSSProperties => ({
  fontFamily: family,
  fontSize: typography[t].fontSize,
  lineHeight: `${typography[t].lineHeight}px`,
  fontWeight: Number(typography[t].fontWeight),
  margin: 0,
})

export const s = {
  body: { backgroundColor: colors.bgPage, margin: 0, padding: `${space.lg}px ${space.sm}px`, color: colors.textPrimary },
  column: { width: '100%', maxWidth: COLUMN, margin: '0 auto' },
  brand: { ...text('heading', SERIF), color: colors.textPrimary, padding: `0 0 ${space.sm}px` },
  rule: { borderTop: `${strokes.ruleHero}px solid ${colors.accent}`, margin: `0 0 ${space.lg}px` },
  card: {
    backgroundColor: colors.bgSurface,
    border: `${strokes.rule}px solid ${colors.borderDefault}`,
    // design-exception: inline radius for mail clients; the value is the card radius token.
    borderRadius: radii.card,
    padding: `${space.lg}px`,
  },
  heading: { ...text('title', SERIF), color: colors.textPrimary, margin: `0 0 ${space.md}px` },
  p: { ...text('body'), color: colors.textPrimary, margin: `0 0 ${space.md}px` },
  muted: { ...text('secondary'), color: colors.textSecondary, margin: `0 0 ${space.sm}px` },
  quote: {
    ...text('body'),
    color: colors.textPrimary,
    borderLeft: `${strokes.ruleHero * 2}px solid ${colors.accentTint}`,
    padding: `0 0 0 ${space.md}px`,
    margin: `0 0 ${space.md}px`,
    whiteSpace: 'pre-wrap',
  } as CSSProperties,
  button: {
    ...text('button'),
    display: 'inline-block',
    backgroundColor: colors.actionPrimary,
    color: colors.textInverse,
    textDecoration: 'none',
    padding: `${space.sm + space.xs}px ${space.lg}px`,
    // design-exception: inline radius for mail clients; the value is the control radius token.
    borderRadius: radii.control,
  },
  table: { width: '100%', borderCollapse: 'collapse', margin: `0 0 ${space.md}px` } as CSSProperties,
  cell: { ...text('body'), color: colors.textPrimary, padding: `${space.xs}px 0`, borderBottom: `${strokes.rule}px solid ${colors.borderDefault}` },
  amount: { ...text('body'), color: colors.textPrimary, padding: `${space.xs}px 0`, textAlign: 'right', borderBottom: `${strokes.rule}px solid ${colors.borderDefault}` } as CSSProperties,
  total: { ...text('heading'), color: colors.textPrimary, padding: `${space.sm}px 0 0` },
  totalAmount: { ...text('heading'), color: colors.textPrimary, padding: `${space.sm}px 0 0`, textAlign: 'right' } as CSSProperties,
  footer: { ...text('caption'), color: colors.textSecondary, padding: `${space.lg}px 0 0` },
  link: { color: colors.textPrimary, textDecoration: 'underline' },
} satisfies Record<string, CSSProperties>
