import { useId, type ReactNode } from 'react'
import { CircleExclamationPoint } from 'lucide-react'
import { cx } from '../lib/styles'
import { Icon } from './Icon'

/** Props a FormField hands to its control so label, help and error are wired up. */
export interface FieldControlProps {
  id: string
  'aria-describedby': string | undefined
  'aria-invalid': true | undefined
  'aria-required': true | undefined
  required: boolean | undefined
  disabled: boolean | undefined
}

export interface FormFieldProps {
  label: ReactNode
  /** One helper line under the label (I2: every field has a helper line). */
  help?: ReactNode
  /** Error text: names the problem and what to do next. Shown under the field, announced. */
  error?: ReactNode
  required?: boolean
  disabled?: boolean
  /** Use a given id instead of a generated one. */
  id?: string
  className?: string
  /** Render the control with the wiring props. */
  children: (control: FieldControlProps) => ReactNode
}

export function useFieldIds(id?: string) {
  const auto = useId()
  const base = id ?? `f${auto.replace(/[^a-zA-Z0-9_-]/g, '')}`
  return { id: base, helpId: `${base}-help`, errorId: `${base}-error` }
}

export function describedBy(...ids: (string | false | undefined)[]): string | undefined {
  const s = ids.filter(Boolean).join(' ')
  return s === '' ? undefined : s
}

/** Field error line: danger text with an icon and a live region so it is announced. */
export function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="flex items-start gap-xs text-small text-danger" role="alert">
      <Icon icon={CircleExclamationPoint} />
      <span>{children}</span>
    </p>
  )
}

export function FieldHelp({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="text-small text-secondary">
      {children}
    </p>
  )
}

/** Label above, help line, the control, then the error. Every input has a visible label. */
export function FormField({ label, help, error, required, disabled, id, className, children }: FormFieldProps) {
  const ids = useFieldIds(id)
  const hasError = Boolean(error)
  return (
    <div className={cx('flex flex-col gap-xs', className)}>
      <label htmlFor={ids.id} className="text-body font-bold text-primary">
        {label}
        {required ? <span className="text-secondary font-normal"> (required)</span> : null}
      </label>
      {help ? <FieldHelp id={ids.helpId}>{help}</FieldHelp> : null}
      {children({
        id: ids.id,
        'aria-describedby': describedBy(help ? ids.helpId : false, hasError && ids.errorId),
        'aria-invalid': hasError || undefined,
        'aria-required': required || undefined,
        required,
        disabled,
      })}
      {hasError ? <FieldError id={ids.errorId}>{error}</FieldError> : null}
    </div>
  )
}
