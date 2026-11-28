import { forwardRef, type ReactNode, type SelectHTMLAttributes } from 'react'
import { ChevronDown } from 'lucide-react'
import { controlBase, cx, focusRing, stateTransition } from '../lib/styles'
import { FormField } from './FormField'
import { Icon } from './Icon'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'children'> {
  label: ReactNode
  options: SelectOption[]
  /** Shown first with an empty value until a choice is made. */
  placeholder?: string
  help?: ReactNode
  error?: ReactNode
}

/** Native select: the open state, keyboard and screen-reader behavior come from the platform. */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, options, placeholder, help, error, required, disabled, id, className, ...rest },
  ref,
) {
  return (
    <FormField label={label} help={help} error={error} required={required} disabled={disabled} id={id} className={className}>
      {(control) => (
        <div className="relative">
          <select ref={ref} className={cx(controlBase, focusRing, stateTransition, 'appearance-none pr-xl')} {...control} {...rest}>
            {placeholder !== undefined && (
              <option value="" disabled={required}>
                {placeholder}
              </option>
            )}
            {options.map((o) => (
              <option key={o.value} value={o.value} disabled={o.disabled}>
                {o.label}
              </option>
            ))}
          </select>
          <span className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-sm text-secondary">
            <Icon icon={ChevronDown} />
          </span>
        </div>
      )}
    </FormField>
  )
})
