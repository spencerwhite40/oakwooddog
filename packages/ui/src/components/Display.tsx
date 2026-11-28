import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Star } from 'lucide-react'
import { formatCents } from '@opc/core'
import { cx, focusRing, stateTransition } from '../lib/styles'
import { Icon } from './Icon'

export { Avatar, initials, type AvatarProps, type AvatarSize } from './Avatar'

export interface EmptyStateProps {
  icon?: LucideIcon
  /** Says what belongs here. */
  title: ReactNode
  body?: ReactNode
  /** The one next action, for example a Book a walk button. */
  action?: ReactNode
  className?: string
}

/** What to do when nothing is here: one sentence and one action. */
export function EmptyState({ icon, title, body, action, className }: EmptyStateProps) {
  return (
    <div className={cx('flex flex-col items-center gap-sm rounded-card border border-default bg-surface p-xl text-center', className)}>
      {icon ? (
        <span className="flex size-2xl items-center justify-center rounded-full bg-accent-tint text-primary">
          <Icon icon={icon} size="bar" />
        </span>
      ) : null}
      <p className="text-heading text-primary">{title}</p>
      {body ? <p className="max-w-prose text-body text-secondary">{body}</p> : null}
      {action ? <div className="pt-sm">{action}</div> : null}
    </div>
  )
}

export interface MoneyProps {
  /** Integer cents. */
  cents: number
  /** price is the serif Price style; inline inherits the surrounding text. */
  variant?: 'price' | 'inline'
  /** Always show cents, for receipts that line up. Default follows the voice rule: cents only when not whole. */
  alwaysCents?: boolean
  className?: string
}

/** A dollar amount, formatted by @opc/core (dollar sign always, cents only when not whole). */
export function Money({ cents, variant = 'inline', alwaysCents, className }: MoneyProps) {
  return <span className={cx('tabular-nums', variant === 'price' && 'font-serif text-price text-primary', className)}>{formatCents(cents, { alwaysCents })}</span>
}

export type PriceLineVariant = 'default' | 'total' | 'discount' | 'credit'

export interface PriceLineProps {
  label: ReactNode
  /** Integer cents. Discounts and credits are passed as positive amounts and shown as minus. */
  cents: number
  note?: ReactNode
  variant?: PriceLineVariant
  alwaysCents?: boolean
}

/** One row of a price breakdown or receipt (G-03). Every fee is its own line. */
export function PriceLine({ label, cents, note, variant = 'default', alwaysCents }: PriceLineProps) {
  const negative = variant === 'discount' || variant === 'credit'
  const amount = negative ? -Math.abs(cents) : cents
  const total = variant === 'total'
  return (
    <div className={cx('flex items-baseline justify-between gap-md py-sm', total && 'border-t border-default pt-md')}>
      <dt className="flex min-w-0 flex-col">
        <span className={cx(total ? 'text-heading' : 'text-body', 'text-primary')}>{label}</span>
        {note ? <span className="text-small text-secondary">{note}</span> : null}
      </dt>
      <dd className={cx('shrink-0 text-right text-primary', !total && 'text-body')}>
        <Money cents={amount} variant={total ? 'price' : 'inline'} alwaysCents={alwaysCents} />
        {negative ? <span className="sr-only"> {variant === 'credit' ? 'credit' : 'discount'}</span> : null}
      </dd>
    </div>
  )
}

/** Container for PriceLines: a description list with an accessible name. */
export function Receipt({ label = 'Price breakdown', children, className }: { label?: string; children: ReactNode; className?: string }) {
  return (
    <dl aria-label={label} className={cx('flex flex-col', className)}>
      {children}
    </dl>
  )
}

export { RatingStars, type RatingStarsProps } from './RatingStars'
