'use client'

import { useState, useTransition } from 'react'
import { Button, Card, Checkbox, TextArea, TextField, useToast } from '@opc/ui'
import { saveConfigSection } from '@/server/adminPricing'

export type ConfigFieldView = { path: string; label: string; kind: 'cents' | 'number' | 'boolean' | 'text' | 'json' | 'readonly'; value: string; help?: string }
export type ConfigSectionView = { key: string; title: string; help: string; fields: ConfigFieldView[] }

const fieldId = (key: string, path: string) => `cfg-${key}-${path.replace(/[^\w]+/g, '-')}`

/** One config section (D-18). Saves through saveConfigSection, which validates the whole config and audits the change. */
export function ConfigSectionForm({ section }: { section: ConfigSectionView }) {
  const [values, setValues] = useState(() => Object.fromEntries(section.fields.map((f) => [f.path, f.value])))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [pending, start] = useTransition()
  const toast = useToast()
  const editable = section.fields.filter((f) => f.kind !== 'readonly')

  return (
    <Card as="section" aria-labelledby={`cfg-${section.key}`} className="flex flex-col gap-md">
      <div className="flex flex-col gap-xs">
        <h2 id={`cfg-${section.key}`} className="text-heading">
          {section.title}
        </h2>
        <p className="text-small text-secondary">{section.help}</p>
      </div>
      <form
        className="flex flex-col gap-md"
        onSubmit={(e) => {
          e.preventDefault()
          setMessage(null)
          start(async () => {
            const submitted = Object.fromEntries(editable.map((f) => [f.path, values[f.path] ?? '']))
            const r = await saveConfigSection(section.key, submitted, reason || undefined)
            if (r.ok) {
              setErrors({})
              setReason('')
              toast.show(`${section.title} saved`, 'success')
            } else {
              setErrors(r.fields ?? {})
              setMessage(r.message)
            }
          })
        }}
      >
        <div className="grid grid-cols-1 gap-md md:grid-cols-2">
          {section.fields.map((f) => {
            const id = fieldId(section.key, f.path)
            const set = (v: string) => setValues((s) => ({ ...s, [f.path]: v }))
            if (f.kind === 'readonly')
              return (
                <div key={f.path} className="flex flex-col gap-xs">
                  <p className="text-label text-secondary">{f.label}</p>
                  <p className="text-small">{f.value}</p>
                  {f.help ? <p className="text-small text-secondary">{f.help}</p> : null}
                </div>
              )
            if (f.kind === 'boolean')
              return <Checkbox key={f.path} id={id} label={f.label} help={f.help} error={errors[f.path]} checked={values[f.path] === 'true'} onChange={(e) => set(e.target.checked ? 'true' : 'false')} />
            if (f.kind === 'json')
              return <TextArea key={f.path} id={id} label={f.label} help={f.help ?? 'JSON'} error={errors[f.path]} value={values[f.path]} onChange={(e) => set(e.target.value)} rows={4} />
            return (
              <TextField
                key={f.path}
                id={id}
                label={f.kind === 'cents' ? `${f.label} ($)` : f.label}
                help={f.help}
                error={errors[f.path]}
                inputMode={f.kind === 'text' ? undefined : 'decimal'}
                value={values[f.path]}
                onChange={(e) => set(e.target.value)}
              />
            )
          })}
        </div>
        <TextField id={`cfg-${section.key}-reason`} label="Why the change (optional)" help="Saved in the audit log with the old and new values." value={reason} onChange={(e) => setReason(e.target.value)} />
        {message ? (
          <p role="alert" className="text-small text-danger">
            {message}
          </p>
        ) : null}
        {editable.length > 0 ? (
          <div>
            <Button type="submit" variant="secondary" loading={pending}>
              Save {section.title.toLowerCase()}
            </Button>
          </div>
        ) : null}
      </form>
    </Card>
  )
}
