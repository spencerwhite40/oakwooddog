// GENERATED from packages/design-tokens/tokens.json by scripts/generate.ts. Do not edit.

/** Semantic colors (camelCase of the token name). */
export const colors = {
  bgPage: '#FBF8F1',
  bgSurface: '#FFFFFF',
  bgInverse: '#1B2A4A',
  bgInverseDeep: '#131E36',
  textPrimary: '#1B2A4A',
  textSecondary: '#4A5673',
  textInverse: '#FFFFFF',
  borderDefault: '#D8D2C2',
  borderControl: '#4A5673',
  accent: '#D9A520',
  accentTint: '#F3E4B5',
  actionPrimary: '#1B2A4A',
  actionDanger: '#B3261E',
  success: '#2E7D4F',
  successTint: '#E3F1E8',
  warning: '#B7791F',
  warningTint: '#F8EBCF',
  dangerTint: '#F6DEDB',
  focusRing: '#1B2A4A',
  focusRingInverse: '#FFFFFF'
} as const

/** Bundled font families by weight. */
export const fontFamilies = {
  serif: {
    '400': 'DMSerifDisplay-Regular'
  },
  sans: {
    '400': 'DMSans-Regular',
    '500': 'DMSans-Medium',
    '700': 'DMSans-Bold'
  }
} as const

/** Text styles, ready for a React Native StyleSheet. */
export const typography = {
  display: {
    fontFamily: 'DMSerifDisplay-Regular',
    fontSize: 40,
    lineHeight: 44,
    fontWeight: '400'
  },
  title: {
    fontFamily: 'DMSerifDisplay-Regular',
    fontSize: 32,
    lineHeight: 38,
    fontWeight: '400'
  },
  price: {
    fontFamily: 'DMSerifDisplay-Regular',
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '400'
  },
  heading: {
    fontFamily: 'DMSans-Bold',
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '700'
  },
  body: {
    fontFamily: 'DMSans-Regular',
    fontSize: 16,
    lineHeight: 24,
    fontWeight: '400'
  },
  secondary: {
    fontFamily: 'DMSans-Regular',
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '400'
  },
  caption: {
    fontFamily: 'DMSans-Medium',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500'
  },
  button: {
    fontFamily: 'DMSans-Bold',
    fontSize: 16,
    lineHeight: 24,
    fontWeight: '700'
  },
  label: {
    fontFamily: 'DMSans-Bold',
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '700',
    letterSpacing: 1.2,
    textTransform: 'uppercase'
  }
} as const

/** Spacing scale in px. Nothing else. */
export const space = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 40,
  '2xl': 64
} as const

/** Fixed sizes in px. */
export const sizes = {
  tap: 44,
  tapLg: 56,
  icon: 20,
  iconBar: 24,
  monogramMin: 24,
  content: 1080
} as const

/** Line widths in px. */
export const strokes = {
  icon: 1.75,
  focusRing: 2,
  focusOffset: 2,
  rule: 1,
  ruleHero: 2,
  route: 4
} as const

/** Corner radii in px; full is a pill. */
export const radii = {
  control: 8,
  card: 12,
  full: 9999
} as const

/** The one shadow. */
export const shadows = {
  float: {
    boxShadow: '0 1px 2px rgba(27,42,74,.08), 0 4px 12px rgba(27,42,74,.06)',
    shadowColor: '#1B2A4A',
    shadowOffset: {
      width: 0,
      height: 4
    },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 3
  }
} as const

/** Motion durations in ms. */
export const durations = {
  state: 150,
  enter: 250
} as const

/** Motion easings as cubic-bezier control points. */
export const easings = {
  out: [
    0,
    0,
    0.58,
    1
  ]
} as const

/** Width breakpoints in px. */
export const breakpoints = {
  sm: 480,
  md: 768,
  lg: 1080
} as const

/** Photo aspect ratios as width / height. */
export const aspectRatios = {
  photo: 1.3333333333333333,
  avatar: 1
} as const

export type ColorName = keyof typeof colors
export type TypeStyle = keyof typeof typography
export type SpaceName = keyof typeof space
export type RadiusName = keyof typeof radii
