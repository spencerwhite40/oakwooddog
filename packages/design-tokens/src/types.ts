/** Shape of tokens.json. Kept by hand next to the file; the build tests check the file against it. */

export interface ColorToken {
  value: string
  name: string
  use: string
  aliasOf?: string
}

export interface FontToken {
  family: string
  fallback: string[]
  package: string
  weights: number[]
}

export interface TypeToken {
  font: 'serif' | 'sans' | 'script'
  size: number
  lineHeight: number
  weight: number
  letterSpacing?: number
  uppercase?: boolean
  use: string
}

export interface ValueToken<T = number> {
  value: T
  use: string
}

export interface ShadowLayer {
  x: number
  y: number
  blur: number
  spread: number
  color: string
  opacity: number
}

export interface ContrastPair {
  fg: string
  bg: string
  min: number
  use: string
}

export interface ContrastNote {
  fg: string
  bg: string
  why: string
  textOnly?: boolean
}

export interface Tokens {
  meta: { name: string; version: string; source: string; note: string }
  color: Record<string, ColorToken>
  font: { serif: FontToken; sans: FontToken; script: FontToken }
  type: Record<string, TypeToken>
  typeRules: { minSize: number; maxLineCh: number; largeTextMinRegular: number; largeTextMinBold: number }
  space: Record<string, number>
  size: Record<string, ValueToken>
  stroke: Record<string, ValueToken>
  radius: Record<string, ValueToken>
  shadow: Record<string, { use: string; layers: ShadowLayer[] }>
  motion: {
    duration: Record<string, ValueToken>
    easing: Record<string, { value: string; bezier: [number, number, number, number]; use: string }>
    reducedMotion: string
  }
  breakpoint: Record<string, number>
  aspect: Record<string, ValueToken<[number, number]>>
  contrast: { note: string; pairs: ContrastPair[]; decorative: ContrastNote[]; forbidden: ContrastNote[] }
}
