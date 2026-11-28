'use client'

import { forwardRef, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import { cx, focusRing, stateTransition } from '../lib/styles'
import { describedBy, FieldError, FieldHelp, useFieldIds } from './FormField'
import { Icon } from './Icon'

const boxBase = cx(
  'peer relative shrink-0 appearance-none size-icon border-2 border-control bg-surface',
  'checked:border-primary checked:bg-action-primary',
  'disabled:cursor-not-allowed disabled:border-default disabled:bg-page',
  'aria-[invalid=true]:border-danger',
  focusRing,
  stateTransition,
)

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: ReactNode
  help?: ReactNode
  error?: ReactNode
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { label, help, error, id, className, disabled, ...rest },
  ref,
) {
  const ids = useFieldIds(id)
  return (
    <div className={cx('flex flex-col gap-xs', className)}>
      <label htmlFor={ids.id} className={cx('flex min-h-tap items-center gap-sm text-body text-primary', disabled ? 'cursor-not-allowed text-secondary' : 'cursor-pointer')}>
        <span className="relative inline-flex">
          <input
            ref={ref}
            id={ids.id}
            type="checkbox"
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy(help ? ids.helpId : false, error ? ids.errorId : false)}
            className={cx(boxBase, 'rounded-none')}
            {...rest}
          />
          <span className="pointer-events-none absolute inset-0 hidden items-center justify-center text-inverse peer-checked:flex">
            <Icon icon={Check} />
          </span>
        </span>
        <span>{label}</span>
      </label>
      {help ? <FieldHelp id={ids.helpId}>{help}</FieldHelp> : null}
      {error ? <FieldError id={ids.errorId}>{error}</FieldError> : null}
    </div>
  )
})

export interface RadioOption {
  value: string
  label: ReactNode
  help?: ReactNode
  disabled?: boolean
}

export interface RadioGroupProps {
  /** The group's visible question (rendered as the legend). */
  legend: ReactNode
  name: string
  options: RadioOption[]
  value?: string
  defaultValue?: string
  onChange?: (value: string) => void
  help?: ReactNode
  error?: ReactNode
  disabled?: boolean
  required?: boolean
  className?: string
  id?: string
}

/** Single choice. Native radios inside a fieldset: arrow keys move between options. */
export function RadioGroup({ legend, name, options, value, defaultValue, onChange, help, error, disabled, required, className, id }: RadioGroupProps) {
  const ids = useFieldIds(id)
  const [inner, setInner] = useState(defaultValue)
  const current = value ?? inner
  return (
    <fieldset
      className={cx('flex flex-col gap-xs', className)}
      disabled={disabled}
      aria-describedby={describedBy(help ? ids.helpId : false, error ? ids.errorId : false)}
      aria-invalid={error ? true : undefined}
      aria-required={required || undefined}
    >
      <legend className="mb-xs text-body font-bold text-primary">
        {legend}
        {required ? <span className="text-secondary font-normal"> (required)</span> : null}
      </legend>
      {help ? <FieldHelp id={ids.helpId}>{help}</FieldHelp> : null}
      {options.map((o, i) => {
        const optId = `${ids.id}-${i}`
        return (
          <label key={o.value} htmlFor={optId} className={cx('flex min-h-tap items-center gap-sm text-body', disabled || o.disabled ? 'cursor-not-allowed text-secondary' : 'cursor-pointer text-primary')}>
            <span className="relative inline-flex">
              <input
                id={optId}
                type="radio"
                name={name}
                value={o.value}
                checked={current === undefined ? undefined : current === o.value}
                disabled={o.disabled}
                required={required}
                aria-invalid={error ? true : undefined}
                onChange={() => {
                  setInner(o.value)
                  onChange?.(o.value)
                }}
                className={cx(boxBase, 'rounded-full')}
              />
              <span className="pointer-events-none absolute inset-0 hidden items-center justify-center peer-checked:flex">
                <span className="size-sm rounded-full bg-surface" />
              </span>
            </span>
            <span className="flex flex-col">
              <span>{o.label}</span>
              {o.help ? <span className="text-small text-secondary">{o.help}</span> : null}
            </span>
          </label>
        )
      })}
      {error ? <FieldError id={ids.errorId}>{error}</FieldError> : null}
    </fieldset>
  )
}

export interface SwitchProps {
  label: ReactNode
  checked?: boolean
  defaultChecked?: boolean
  onChange?: (checked: boolean) => void
  disabled?: boolean
  help?: ReactNode
  error?: ReactNode
  id?: string
  className?: string
}

/** On/off setting that applies at once (the catalog's Toggle). role=switch, Space or Enter toggles. */
export function Switch({ label, checked, defaultChecked = false, onChange, disabled, help, error, id, className }: SwitchProps) {
  const ids = useFieldIds(id)
  const [inner, setInner] = useState(defaultChecked)
  const on = checked ?? inner
  return (
    <div className={cx('flex flex-col gap-xs', className)}>
      <div className="flex min-h-tap items-center justify-between gap-md">
        <label htmlFor={ids.id} id={`${ids.id}-label`} className={cx('text-body', disabled ? 'text-secondary' : 'text-primary')}>
          {label}
        </label>
        <button
          id={ids.id}
          type="button"
          role="switch"
          aria-checked={on}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(help ? ids.helpId : false, error ? ids.errorId : false)}
          disabled={disabled}
          onClick={() => {
            setInner(!on)
            onChange?.(!on)
          }}
          className={cx('group inline-flex min-h-tap min-w-tap shrink-0 items-center justify-center rounded-full disabled:cursor-not-allowed', focusRing)}
        >
          <span
            className={cx(
              'inline-flex h-icon-bar w-tap items-center rounded-full border-2 px-xs',
              on ? 'border-primary bg-action-primary justify-end' : 'border-control bg-surface justify-start',
              'group-disabled:border-default group-disabled:bg-page',
              error && 'border-danger',
              stateTransition,
            )}
          >
            <span className={cx('size-md rounded-full', on ? 'bg-surface' : 'bg-text-secondary')} />
          </span>
        </button>
      </div>
      {help ? <FieldHelp id={ids.helpId}>{help}</FieldHelp> : null}
      {error ? <FieldError id={ids.errorId}>{error}</FieldError> : null}
    </div>
  )
}

/** The design system catalog calls the switch a Toggle. */
export const Toggle = Switch
