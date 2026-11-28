import tokensJson from '../tokens.json'
import type { Tokens } from './types'

export * from './generated/native'
export * from './contrast'
export type * from './types'

/** The raw token file, typed. Prefer the named exports from native.ts in code. */
export const tokens: Tokens = tokensJson as unknown as Tokens

/** Semantic color names exactly as the design system writes them (bg-page, text-primary, ...). */
export type SemanticColor = keyof typeof tokensJson.color

/** CSS custom property for a semantic color, from tokens.css: cssVar('bg-page') -> var(--opc-color-bg-page). */
export function cssVar(color: SemanticColor): string {
  return `var(--opc-color-${color})`
}

/** Hex value of a semantic color. */
export function colorValue(color: SemanticColor): string {
  return tokens.color[color]!.value
}
