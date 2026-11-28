import { colors, radii, shadows, sizes, space, strokes, typography } from '@opc/design-tokens/native'

/** Every color, size and type style in the app comes from the design tokens. */
export { colors, sizes, space, strokes, typography }

/** Radius styles. The lint flags any borderRadius; these map the radius tokens, so they are the exception. */
export const round = {
  // design-exception: maps the control radius token
  control: { borderRadius: radii.control },
  // design-exception: maps the card radius token
  card: { borderRadius: radii.card },
  // design-exception: maps the pill radius token
  full: { borderRadius: radii.full },
} as const

/** The one shadow, without the web-only boxShadow string. */
export const float = {
  shadowColor: shadows.float.shadowColor,
  shadowOffset: shadows.float.shadowOffset,
  shadowOpacity: shadows.float.shadowOpacity,
  shadowRadius: shadows.float.shadowRadius,
  elevation: shadows.float.elevation,
}

export const hitSlop = { top: space.sm, bottom: space.sm, left: space.sm, right: space.sm }
