'use client'

import { useRef } from 'react'
import { Star } from 'lucide-react'
import { cx, focusRing, stateTransition } from '../lib/styles'
import { Icon } from './Icon'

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
