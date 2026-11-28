import { forwardRef, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react'
import { controlBase, cx, focusRing, stateTransition } from '../lib/styles'
import { FormField } from './FormField'

interface FieldText {
  label: ReactNode
  help?: ReactNode
  error?: ReactNode
}

export interface TextFieldProps extends FieldText, Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  type?: 'text' | 'email' | 'tel' | 'password' | 'url' | 'search' | 'number' | 'date' | 'time'
}

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { label, help, error, required, disabled, id, className, type = 'text', ...rest },
  ref,
) {
  return (
    <FormField label={label} help={help} error={error} required={required} disabled={disabled} id={id} className={className}>
      {(control) => (
        <input
          ref={ref}
          type={type}
          className={cx(controlBase, focusRing, stateTransition)}
          {...control}
          {...rest}
        />
      )}
    </FormField>
  )
})

export interface TextAreaProps extends FieldText, TextareaHTMLAttributes<HTMLTextAreaElement> {}

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea(
  { label, help, error, required, disabled, id, className, rows = 4, ...rest },
  ref,
) {
  return (
    <FormField label={label} help={help} error={error} required={required} disabled={disabled} id={id} className={className}>
      {(control) => (
        <textarea ref={ref} rows={rows} className={cx(controlBase, focusRing, stateTransition, 'resize-y')} {...control} {...rest} />
      )}
    </FormField>
  )
})
