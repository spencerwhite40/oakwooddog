import type { LucideIcon } from 'lucide-react'
import { strokes } from '@opc/design-tokens'
import { cx } from '../lib/styles'

export interface IconProps {
  icon: LucideIcon
  /** inline is 20 px (next to text), bar is 24 px (top bar, bottom nav). */
  size?: 'inline' | 'bar'
  className?: string
  /** Icons are decorative by default; pair them with a word (design system, Icons). */
  label?: string
}

/** Lucide icon at the system's sizes and 1.75 stroke. Color follows the text color. */
export function Icon({ icon: Glyph, size = 'inline', className, label }: IconProps) {
  return (
    <Glyph
      className={cx(size === 'bar' ? 'size-icon-bar' : 'size-icon', 'shrink-0', className)}
      strokeWidth={strokes.icon}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? 'img' : undefined}
      focusable="false"
    />
  )
}
