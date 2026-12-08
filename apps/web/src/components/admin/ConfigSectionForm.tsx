'use client'

import { useState, useTransition } from 'react'
import { ChevronDown } from 'lucide-react'
import { Button, Card, Checkbox, Icon, TextArea, TextField, useToast } from '@opc/ui'
import { saveConfigSection } from '@/server/adminPricing'

export type ConfigFieldView = { path: string; label: string; kind: 'cents' | 'number' | 'boolean' | 'text' | 'json' | 'readonly'; value: string; help?: string }
export type ConfigSectionView = { key: string; title: string; help: string; fields: ConfigFieldView[] }

const fieldId = (key: string, path: string) => `cfg-${key}-${path.replace(/[^\w]+/g, '-')}`

/**
 * Plain-language labels for the generated ones that read like config keys ("Late fee pct", "Center lng").
 * Keyed by the generated label; anything not listed shows as generated.
 */
const READABLE: Record<string, string> = {
  'Free hours': 'Free cancellation window (hours)',
  'Late fee pct': 'Late fee (% of price)',
  'Very late hours': 'Very late window (hours)',
  'Very late fee pct': 'Very late fee (% of price)',
  'Owner no show fee pct': 'Owner no-show fee (% of price)',
  'Walker cancel bonus max pct of fee': 'Walker cancel bonus cap (% of fee)',
  Expires: 'Credit expires',
  'Min visits per week': 'Minimum visits per week',
  'Min weeks': 'Minimum weeks',
  'Band min': 'Pay band minimum',
  'Band max': 'Pay band maximum',
  'Modifier max': 'Modifier maximum',
  'No show': 'No-show',
  'No show grace minutes': 'No-show grace minutes',
  'Ack minutes': 'Minutes to acknowledge',
  'Pass pct': 'Pass mark (%)',
  Version: 'Training version',
  'Center lat': 'Center latitude',
  'Center lng': 'Center longitude',
  'Oakwood radius miles': 'Oakwood radius (miles)',
  'Arrival radius m': 'Arrival radius (meters)',
  'Walk start distance m': 'Walk start distance (meters)',
  'Good accuracy m': 'Good GPS accuracy (meters)',
  'Server arrival tolerance m': 'Server arrival tolerance (meters)',
  Count: 'Routes to suggest',
  'Min meters': 'Shortest route (meters)',
  'Max meters': 'Longest route (meters)',
  Weekday: 'Payout weekday (0 is Sunday, 1 is Monday)',
}
const readable = (label: string) => READABLE[label] ?? label
/** Read-only values are stored as keys like weekly_in_advance; show them as words. */
const readableValue = (v: string) => (/^[a-z]+(_[a-z]+)+$/.test(v) ? (v.charAt(0).toUpperCase() + v.slice(1)).replace(/_/g, ' ') : v)

/** One config section (D-18). Saves through saveConfigSection, which validates the whole config and audits the change. */
export function ConfigSectionForm({ section, collapsible = false }: { section: ConfigSectionView; collapsible?: boolean }) {
  const [values, setValues] = useState(() => Object.fromEntries(section.fields.map((f) => [f.path, f.value])))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [pending, start] = useTransition()
  const toast = useToast()
  const editable = section.fields.filter((f) => f.kind !== 'readonly')

  const head = (
    <div className="flex flex-col gap-xs">
      <h2 id={`cfg-${section.key}`} className="text-heading">
        {section.title}
      </h2>
      <p className="text-small text-secondary">{section.help}</p>
    </div>
  )
  const form = (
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
                  <p className="text-body font-bold text-primary">{readable(f.label)}</p>
                  <p className="text-small">{readableValue(f.value)}</p>
                  {f.help ? <p className="text-small text-secondary">{f.help}</p> : null}
                </div>
              )
            if (f.kind === 'boolean')
              return <Checkbox key={f.path} id={id} label={readable(f.label)} help={f.help} error={errors[f.path]} checked={values[f.path] === 'true'} onChange={(e) => set(e.target.checked ? 'true' : 'false')} />
            if (f.kind === 'json')
              return <TextArea key={f.path} id={id} label={readable(f.label)} help={f.help ?? 'JSON'} error={errors[f.path]} value={values[f.path]} onChange={(e) => set(e.target.value)} rows={4} />
            return (
              <TextField
                key={f.path}
                id={id}
                label={f.kind === 'cents' ? `${readable(f.label)} ($)` : readable(f.label)}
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
  )
  if (!collapsible)
    return (
      <Card as="section" aria-labelledby={`cfg-${section.key}`} className="flex flex-col gap-md">
        {head}
        {form}
      </Card>
    )
  // A long settings page stays scannable on a phone: each section opens on a tap.
  return (
    <Card as="section" aria-labelledby={`cfg-${section.key}`} padding="none">
      <details className="group">
        <summary className="flex min-h-tap cursor-pointer list-none items-start justify-between gap-md p-md [&::-webkit-details-marker]:hidden">
          {head}
          <Icon icon={ChevronDown} className="mt-xs shrink-0 text-secondary transition-transform group-open:rotate-180" />
        </summary>
        <div className="border-t border-default p-md">{form}</div>
      </details>
    </Card>
  )
}
