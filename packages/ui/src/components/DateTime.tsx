'use client'

import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { cx, focusRing, stateTransition } from '../lib/styles'
import { describedBy, FieldError, FieldHelp, useFieldIds } from './FormField'
import { Skeleton } from './Skeleton'
import { TextField } from './TextField'

export interface DatePickerProps {
  label: ReactNode
  /** ISO date, yyyy-mm-dd. */
  value?: string
  defaultValue?: string
  onChange?: (value: string) => void
  /** First and last bookable dates, yyyy-mm-dd. */
  min?: string
  max?: string
  help?: ReactNode
  error?: ReactNode
  disabled?: boolean
  required?: boolean
  id?: string
  className?: string
}

/** Booking date. Basic version: the platform date input, limited to bookable dates. */
export function DatePicker({ onChange, ...props }: DatePickerProps) {
  return <TextField type="date" {...props} onChange={(e) => onChange?.(e.target.value)} />
}

export interface TimeSlot {
  /** 24-hour time, hh:mm. */
  value: string
  /** What people read, for example 4:30 PM. */
  label: string
  available: boolean
  /** Why the time cannot be booked, shown when someone picks it (G-10). */
  reason?: string
  /** A short tag under the time, for example "Best fit". */
  note?: string
}

export interface TimePickerProps {
  label: ReactNode
  slots: TimeSlot[]
  value?: string
  onChange?: (value: string) => void
  /** Times are being fetched: shows skeleton slots in the final layout. */
  loading?: boolean
  help?: ReactNode
  error?: ReactNode
  /** Shown when there are no slots at all. */
  emptyText?: ReactNode
  /** Called when a taken time is tapped, so the page can offer other times or a waitlist. */
  onUnavailable?: (value: string) => void
  /** A taken time the person asked about: outlined so they can see which one the suggestions are for. */
  wanted?: string
  id?: string
  className?: string
}

/**
 * Start time. Only bookable times can be chosen; unavailable times stay visible and say why
 * when tapped. A radio group: arrow keys move, Space or Enter picks.
 */
export function TimePicker({ label, slots, value, onChange, loading = false, help, error, emptyText = 'No times are open that day. Try another day.', onUnavailable, wanted, id, className }: TimePickerProps) {
  const ids = useFieldIds(id)
  const [why, setWhy] = useState<string | null>(null)
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const selectedIndex = slots.findIndex((s) => s.value === value)
  const tabIndexFor = (i: number) => (selectedIndex >= 0 ? (i === selectedIndex ? 0 : -1) : i === 0 ? 0 : -1)

  const choose = (s: TimeSlot) => {
    if (!s.available) {
      setWhy(s.reason ?? `${s.label} is not available.`)
      onUnavailable?.(s.value)
      return
    }
    setWhy(null)
    onChange?.(s.value)
  }

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (step === 0) return
    e.preventDefault()
    const next = (i + step + slots.length) % slots.length
    refs.current[next]?.focus()
  }

  return (
    <div className={cx('flex flex-col gap-xs', className)}>
      <span id={`${ids.id}-label`} className="text-body font-bold text-primary">
        {label}
      </span>
      {help ? <FieldHelp id={ids.helpId}>{help}</FieldHelp> : null}
      {loading ? (
        <div aria-busy="true" aria-labelledby={`${ids.id}-label`} className="grid grid-cols-3 gap-sm sm:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-tap rounded-control" />
          ))}
          <span className="sr-only">Loading times</span>
        </div>
      ) : slots.length === 0 ? (
        <p className="text-body text-secondary">{emptyText}</p>
      ) : (
        <div
          role="radiogroup"
          aria-labelledby={`${ids.id}-label`}
          aria-describedby={describedBy(help ? ids.helpId : false, error ? ids.errorId : false, why ? `${ids.id}-why` : false)}
          aria-invalid={error ? true : undefined}
          className="grid grid-cols-3 gap-sm sm:grid-cols-4"
        >
          {slots.map((s, i) => {
            const selected = s.value === value
            return (
              <button
                key={s.value}
                ref={(el) => {
                  refs.current[i] = el
                }}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-disabled={!s.available || undefined}
                tabIndex={tabIndexFor(i)}
                onClick={() => choose(s)}
                onKeyDown={(e) => onKey(e, i)}
                className={cx(
                  'min-h-tap rounded-control border px-sm text-button',
                  stateTransition,
                  focusRing,
                  selected
                    ? 'border-primary border-2 bg-accent-tint text-primary'
                    : s.available
                      ? 'border-control bg-surface text-primary hover:bg-accent-tint'
                      : s.value === wanted
                        ? 'border-2 border-dashed border-accent bg-page text-secondary line-through'
                        : cx('border-default bg-page text-secondary line-through', onUnavailable ? 'cursor-pointer' : 'cursor-not-allowed'),
                )}
              >
                {s.label}
                {s.note && s.available ? <span className="block text-small font-normal leading-tight text-success">{s.note}</span> : null}
                {!s.available && <span className="sr-only"> (not available)</span>}
              </button>
            )
          })}
        </div>
      )}
      <p id={`${ids.id}-why`} aria-live="polite" className="text-small text-secondary">
        {why}
      </p>
      {error ? <FieldError id={ids.errorId}>{error}</FieldError> : null}
    </div>
  )
}

export interface DateTimePickerProps {
  dateLabel?: ReactNode
  timeLabel?: ReactNode
  date?: string
  onDateChange?: (date: string) => void
  min?: string
  max?: string
  slots: TimeSlot[]
  time?: string
  onTimeChange?: (time: string) => void
  loadingTimes?: boolean
  error?: ReactNode
  className?: string
}

/** Day and time step of the booking flow: date first, then that day's bookable times. */
export function DateTimePicker({ dateLabel = 'Day', timeLabel = 'Start time', date, onDateChange, min, max, slots, time, onTimeChange, loadingTimes, error, className }: DateTimePickerProps) {
  return (
    <div className={cx('flex flex-col gap-lg', className)}>
      <DatePicker label={dateLabel} value={date} onChange={onDateChange} min={min} max={max} required />
      <TimePicker label={timeLabel} slots={slots} value={time} onChange={onTimeChange} loading={loadingTimes} error={error} />
    </div>
  )
}
