import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { LoaderCircle } from 'lucide-react'
import { cx, focusRing, stateTransition } from '../lib/styles'
import { Icon } from './Icon'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
export type ButtonSize = 'md' | 'lg'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** primary is the one navy button on a screen. */
  variant?: ButtonVariant
  /** md is 44 px tall; lg is the walker app's 56 px. */
  size?: ButtonSize
  /** Shows a progress icon, keeps the label, and ignores presses until done. */
  loading?: boolean
  /** Read by screen readers while loading. */
  loadingLabel?: string
  leadingIcon?: LucideIcon
  trailingIcon?: LucideIcon
  fullWidth?: boolean
  children: ReactNode
}

const variants: Record<ButtonVariant, string> = {
  primary:
    'bg-action-primary text-inverse border border-primary hover:bg-inverse-deep active:bg-inverse-deep data-hover:bg-inverse-deep data-pressed:bg-inverse-deep',
  secondary:
    'bg-surface text-primary border border-primary hover:bg-accent-tint active:bg-accent-tint data-hover:bg-accent-tint data-pressed:bg-accent-tint',
  ghost:
    'bg-transparent text-primary border border-transparent underline-offset-4 hover:underline hover:bg-page active:bg-accent-tint data-hover:underline data-hover:bg-page data-pressed:bg-accent-tint',
  danger:
    'bg-action-danger text-inverse border border-danger underline-offset-4 hover:underline active:border-primary active:border-2 data-hover:underline data-pressed:border-primary data-pressed:border-2',
}

export const buttonClasses = (variant: ButtonVariant = 'primary', size: ButtonSize = 'md', fullWidth = false) =>
  cx(
    'inline-flex items-center justify-center gap-sm rounded-control px-lg font-sans text-button uppercase select-none',
    size === 'lg' ? 'min-h-tap-lg' : 'min-h-tap',
    'min-w-tap',
    fullWidth && 'w-full',
    stateTransition,
    focusRing,
    variants[variant],
    'disabled:cursor-not-allowed disabled:bg-page disabled:text-secondary disabled:border-default aria-disabled:cursor-not-allowed',
  )

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    loadingLabel = 'Working',
    leadingIcon,
    trailingIcon,
    fullWidth = false,
    disabled,
    onClick,
    className,
    type = 'button',
    children,
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled}
      aria-disabled={loading || undefined}
      aria-busy={loading || undefined}
      // Only a loading button needs its own handler. Attaching one always would make every <Button> rendered
      // by a server page throw ("Event handlers cannot be passed to Client Component props").
      onClick={loading ? (e) => e.preventDefault() : onClick}
      className={cx(buttonClasses(variant, size, fullWidth), className)}
      {...rest}
    >
      {loading ? (
        <span className="inline-flex motion-safe:animate-spin">
          <Icon icon={LoaderCircle} />
        </span>
      ) : (
        leadingIcon && <Icon icon={leadingIcon} />
      )}
      <span>{children}</span>
      {loading && <span className="sr-only">{loadingLabel}</span>}
      {!loading && trailingIcon && <Icon icon={trailingIcon} />}
    </button>
  )
})
