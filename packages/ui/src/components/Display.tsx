import { useRef, useState, type ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Star } from 'lucide-react'
import { formatCents } from '@opc/core'
import { cx, focusRing, stateTransition } from '../lib/styles'
import { Icon } from './Icon'

export type AvatarSize = 'sm' | 'md' | 'lg'

export interface AvatarProps {
  /** Dog's or person's name: used for alt text and the initials fallback. */
  name: string
  src?: string
  size?: AvatarSize
  /** Extra alt text, for example "Biscuit, a golden retriever". Defaults to the name. */
  alt?: string
  className?: string
}

const avatarSize: Record<AvatarSize, string> = { sm: 'size-icon-bar text-caption', md: 'size-tap text-small', lg: 'size-2xl text-heading' }

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const first = parts[0]?.[0] ?? ''
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : ''
  return (first + last).toUpperCase()
}

/** Dog or person photo, 1:1 and round, with an initials fallback when there is no photo or it fails to load. */
export function Avatar({ name, src, size = 'md', alt, className }: AvatarProps) {
  const [failed, setFailed] = useState(false)
  const box = cx('inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full', avatarSize[size], className)
  if (src && !failed) {
    return <img src={src} alt={alt ?? name} onError={() => setFailed(true)} className={cx(box, 'aspect-avatar object-cover')} />
  }
  return (
    <span role="img" aria-label={alt ?? name} className={cx(box, 'bg-accent-tint font-bold text-primary')}>
      <span aria-hidden="true">{initials(name)}</span>
    </span>
  )
}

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

export interface RatingStarsProps {
  /** 0 to 5, halves allowed for read-only. */
  value: number
  /** Number of ratings, shown next to the stars when read-only. */
  count?: number
  /** Pass to make it an input. */
  onChange?: (value: number) => void
  label?: string
  className?: string
}

/** Read-only stars with a number, or a five-star input (radio group). */
export function RatingStars({ value, count, onChange, label = 'Rating', className }: RatingStarsProps) {
  if (!onChange) {
    const rounded = Math.round(value * 2) / 2
    return (
      <span role="img" aria-label={`${rounded} out of 5${count !== undefined ? `, ${count} ratings` : ''}`} className={cx('inline-flex items-center gap-xs', className)}>
        {[1, 2, 3, 4, 5].map((n) => (
          <span key={n} aria-hidden="true" data-fill={n <= rounded ? 'full' : n - 0.5 === rounded ? 'half' : 'empty'} className={n - 0.5 <= rounded ? 'text-primary' : 'text-secondary'}>
            <Icon icon={Star} className={n <= rounded ? 'fill-current' : n - 0.5 === rounded ? 'fill-accent-tint' : undefined} />
          </span>
        ))}
        <span aria-hidden="true" className="text-small text-secondary">
          {rounded}
          {count !== undefined ? ` (${count})` : ''}
        </span>
      </span>
    )
  }
  return <RatingInput value={value} onChange={onChange} label={label} className={className} />
}

function RatingInput({ value, onChange, label, className }: { value: number; onChange: (v: number) => void; label: string; className?: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const move = (to: number) => {
    onChange(to)
    refs.current[to - 1]?.focus()
  }
  return (
    <div role="radiogroup" aria-label={label} className={cx('inline-flex items-center', className)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          ref={(el) => {
            refs.current[n - 1] = el
          }}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} star${n === 1 ? '' : 's'}`}
          tabIndex={value === n || (value === 0 && n === 1) ? 0 : -1}
          onClick={() => onChange(n)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
              e.preventDefault()
              move(Math.min(5, Math.max(1, value + 1)))
            } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
              e.preventDefault()
              move(Math.max(1, value - 1))
            }
          }}
          className={cx('inline-flex size-tap items-center justify-center rounded-control text-primary', stateTransition, focusRing)}
        >
          <Icon icon={Star} size="bar" className={n <= value ? 'fill-current' : undefined} />
        </button>
      ))}
    </div>
  )
}
