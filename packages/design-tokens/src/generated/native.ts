// GENERATED from packages/design-tokens/tokens.json by scripts/generate.ts. Do not edit.

/** Semantic colors (camelCase of the token name). */
export const colors = {
  bgPage: '#F8F5EE',
  bgSurface: '#FFFDF9',
  bgInverse: '#172648',
  bgInverseDeep: '#0F1A33',
  textPrimary: '#16213A',
  textSecondary: '#4F5872',
  textInverse: '#FFFDF9',
  borderDefault: '#E2DCCD',
  borderControl: '#4F5872',
  accent: '#C2A05A',
  accentTint: '#F2EAD6',
  actionPrimary: '#172648',
  actionDanger: '#8F2D2A',
  success: '#2F6B47',
  successTint: '#E5EEE6',
  warning: '#96671C',
  warningTint: '#F5ECD9',
  dangerTint: '#F4E3DE',
  focusRing: '#172648',
  focusRingInverse: '#FFFDF9'
} as const

/** Bundled font families by weight. */
export const fontFamilies = {
  serif: {
    '400': 'CormorantGaramond-Regular',
    '500': 'CormorantGaramond-Medium',
    '600': 'CormorantGaramond-SemiBold',
    '700': 'CormorantGaramond-Bold'
  },
  sans: {
    '400': 'Jost-Regular',
    '500': 'Jost-Medium',
    '700': 'Jost-Bold'
  },
  script: {
    '400': 'PinyonScript-Regular'
  }
} as const

/** Text styles, ready for a React Native StyleSheet. */
export const typography = {
  display: {
    fontFamily: 'CormorantGaramond-Regular',
    fontSize: 64,
    lineHeight: 68,
    fontWeight: '400'
  },
  flourish: {
    fontFamily: 'PinyonScript-Regular',
    fontSize: 40,
    lineHeight: 48,
    fontWeight: '400'
  },
  title: {
    fontFamily: 'CormorantGaramond-Regular',
    fontSize: 40,
    lineHeight: 46,
    fontWeight: '400'
  },
  price: {
    fontFamily: 'CormorantGaramond-Medium',
    fontSize: 28,
    lineHeight: 32,
    fontWeight: '500'
  },
  heading: {
    fontFamily: 'CormorantGaramond-Medium',
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '500'
  },
  body: {
    fontFamily: 'Jost-Regular',
    fontSize: 16,
    lineHeight: 26,
    fontWeight: '400'
  },
  secondary: {
    fontFamily: 'Jost-Regular',
    fontSize: 14,
    lineHeight: 22,
    fontWeight: '400'
  },
  caption: {
    fontFamily: 'Jost-Medium',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500'
  },
  button: {
    fontFamily: 'Jost-Medium',
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
    letterSpacing: 1.6,
    textTransform: 'uppercase'
  },
  label: {
    fontFamily: 'Jost-Medium',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    letterSpacing: 3.2,
    textTransform: 'uppercase'
  }
} as const

/** Spacing scale in px. Nothing else. */
export const space = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 48,
  '2xl': 88,
  '3xl': 144
} as const

/** Fixed sizes in px. */
export const sizes = {
  tap: 44,
  tapLg: 56,
  icon: 20,
  iconBar: 24,
  monogramMin: 24,
  content: 1120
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
  control: 2,
  card: 4,
  full: 9999
} as const

/** The one shadow. */
export const shadows = {
  float: {
    boxShadow: '0 1px 2px rgba(26,42,34,.04), 0 16px 40px rgba(26,42,34,.08)',
    shadowColor: '#1A2A22',
    shadowOffset: {
      width: 0,
      height: 16
    },
    shadowOpacity: 0.08,
    shadowRadius: 20,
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
  lg: 1120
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
