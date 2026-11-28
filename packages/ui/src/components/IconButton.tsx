import { forwardRef, type ButtonHTMLAttributes } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cx, focusRing, focusRingInverse, stateTransition } from '../lib/styles'
import { Icon } from './Icon'

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label'> {
  icon: LucideIcon
  /** Required: what the button does, read by screen readers and shown as a tooltip. */
  label: string
  /** default sits on cream or white; inverse sits on navy. */
  tone?: 'default' | 'inverse'
  /** Shows the label next to the icon. Important actions always show it (design system, Icons). */
  showLabel?: boolean
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, tone = 'default', showLabel = false, className, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={showLabel ? undefined : label}
      title={showLabel ? undefined : label}
      className={cx(
        'inline-flex min-h-tap min-w-tap items-center justify-center gap-sm rounded-control px-sm font-sans text-button',
        stateTransition,
        tone === 'inverse'
          ? cx(focusRingInverse, 'text-inverse hover:bg-inverse-deep active:bg-inverse-deep data-pressed:bg-inverse-deep')
          : cx(focusRing, 'text-primary hover:bg-accent-tint active:bg-accent-tint data-pressed:bg-accent-tint'),
        'disabled:cursor-not-allowed disabled:text-secondary disabled:bg-transparent',
        className,
      )}
      {...rest}
    >
      <Icon icon={icon} size="bar" />
      {showLabel && <span>{label}</span>}
    </button>
  )
})
