'use client'

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import { cx, focusRing, stateTransition } from '../lib/styles'
import { Icon } from './Icon'

export interface TabItem {
  id: string
  label: ReactNode
  content: ReactNode
  disabled?: boolean
}

export interface TabsProps {
  tabs: TabItem[]
  /** Accessible name of the tab list. */
  label: string
  value?: string
  defaultValue?: string
  onChange?: (id: string) => void
  className?: string
}

/** Switch views within a screen. Arrow keys, Home and End move between tabs (automatic activation). */
export function Tabs({ tabs, label, value, defaultValue, onChange, className }: TabsProps) {
  const base = useId()
  const [inner, setInner] = useState(defaultValue ?? tabs.find((t) => !t.disabled)?.id)
  const current = value ?? inner
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const select = (id: string) => {
    setInner(id)
    onChange?.(id)
  }
  const enabled = tabs.map((t, i) => (t.disabled ? -1 : i)).filter((i) => i >= 0)
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const pos = enabled.indexOf(i)
    let to: number | undefined
    if (e.key === 'ArrowRight') to = enabled[(pos + 1) % enabled.length]
    else if (e.key === 'ArrowLeft') to = enabled[(pos - 1 + enabled.length) % enabled.length]
    else if (e.key === 'Home') to = enabled[0]
    else if (e.key === 'End') to = enabled[enabled.length - 1]
    if (to === undefined) return
    e.preventDefault()
    const tab = tabs[to]
    if (!tab) return
    refs.current[to]?.focus()
    select(tab.id)
  }
  return (
    <div className={cx('flex flex-col gap-md', className)}>
      <div role="tablist" aria-label={label} className="flex gap-xs overflow-x-auto border-b border-default">
        {tabs.map((t, i) => {
          const selected = t.id === current
          return (
            <button
              key={t.id}
              ref={(el) => {
                refs.current[i] = el
              }}
              id={`${base}-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${base}-panel-${t.id}`}
              tabIndex={selected ? 0 : -1}
              disabled={t.disabled}
              onClick={() => select(t.id)}
              onKeyDown={(e) => onKey(e, i)}
              className={cx(
                '-mb-px min-h-tap whitespace-nowrap border-b-2 px-md text-button',
                stateTransition,
                focusRing,
                selected ? 'border-primary text-primary' : 'border-transparent text-secondary hover:text-primary',
                'disabled:cursor-not-allowed disabled:text-secondary',
              )}
            >
              {t.label}
            </button>
          )
        })}
      </div>
      {tabs.map((t) => (
        <div
          key={t.id}
          id={`${base}-panel-${t.id}`}
          role="tabpanel"
          aria-labelledby={`${base}-tab-${t.id}`}
          hidden={t.id !== current}
          tabIndex={0}
          className={cx('rounded-control', focusRing)}
        >
          {t.id === current ? t.content : null}
        </div>
      ))}
    </div>
  )
}

export type StepState = 'upcoming' | 'current' | 'done'

export interface StepperProps {
  steps: { label: ReactNode; description?: ReactNode }[]
  /** Index of the current step, from 0. Steps before it are done. */
  current: number
  /** horizontal for phones and the booking bar; vertical for the desktop intake wizard (I2). */
  orientation?: 'horizontal' | 'vertical'
  /** Accessible name, for example "Booking progress". */
  label?: string
  className?: string
}

export function stepState(index: number, current: number): StepState {
  return index < current ? 'done' : index === current ? 'current' : 'upcoming'
}

const stateWord: Record<StepState, string> = { done: 'done', current: 'current step', upcoming: 'not started' }

/** Booking and onboarding progress: upcoming, current, done, each with a number or check and a word. */
export function Stepper({ steps, current, orientation = 'horizontal', label = 'Progress', className }: StepperProps) {
  const vertical = orientation === 'vertical'
  return (
    <nav aria-label={label} className={className}>
      <ol className={cx('flex', vertical ? 'flex-col gap-md' : 'flex-row items-start gap-sm')}>
        {steps.map((s, i) => {
          const st = stepState(i, current)
          return (
            <li
              key={i}
              aria-current={st === 'current' ? 'step' : undefined}
              data-state={st}
              className={cx('flex min-w-0 gap-sm', vertical ? 'flex-row items-start' : 'flex-1 flex-col items-center text-center')}
            >
              <span
                className={cx(
                  'flex size-tap shrink-0 items-center justify-center rounded-full border-2 text-button',
                  st === 'done' && 'border-primary bg-action-primary text-inverse',
                  st === 'current' && 'border-primary bg-accent-tint text-primary',
                  st === 'upcoming' && 'border-control bg-surface text-secondary',
                )}
              >
                {st === 'done' ? <Icon icon={Check} /> : i + 1}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className={cx('text-small', st === 'upcoming' ? 'text-secondary' : 'font-bold text-primary')}>{s.label}</span>
                {s.description && vertical ? <span className="text-small text-secondary">{s.description}</span> : null}
                <span className="sr-only">, {stateWord[st]}</span>
              </span>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

export interface ProgressBarProps {
  value: number
  max?: number
  /** Visible label and accessible name. */
  label: ReactNode
  /** Visible value text, for example "3 of 8". Defaults to a percentage. */
  valueText?: string
  className?: string
}

/** Determinate progress (the intake wizard on phones). Exempt from reduced motion. */
export function ProgressBar({ value, max = 100, label, valueText, className }: ProgressBarProps) {
  const id = useId()
  const clamped = Math.min(Math.max(value, 0), max)
  const pct = max === 0 ? 0 : Math.round((clamped / max) * 100)
  const text = valueText ?? `${pct}%`
  return (
    <div className={cx('flex flex-col gap-xs', className)}>
      <div className="flex justify-between gap-sm text-small">
        <span id={id} className="font-bold text-primary">
          {label}
        </span>
        <span className="text-secondary">{pct === 100 ? 'Complete' : text}</span>
      </div>
      <div
        role="progressbar"
        aria-labelledby={id}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={clamped}
        aria-valuetext={text}
        className="h-sm w-full overflow-hidden rounded-full bg-accent-tint"
      >
        <div
          data-motion="essential"
          className={cx('h-full rounded-full transition-[width] duration-enter ease-out', pct === 100 ? 'bg-success' : 'bg-action-primary')}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  )
}
