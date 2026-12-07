import { DATETIME } from '@/components/admin/styles'

/** A labelled native datetime-local field in Oakwood time, styled like the kit's text fields. */
export function DateTimeLocal({ id, label, value, onChange, error, help }: { id: string; label: string; value: string; onChange: (v: string) => void; error?: string; help?: string }) {
  const describedBy = [help ? `${id}-help` : null, error ? `${id}-error` : null].filter(Boolean).join(' ') || undefined
  return (
    <label className="flex flex-col gap-xs" htmlFor={id}>
      <span className="text-body font-bold text-primary">{label}</span>
      <input id={id} type="datetime-local" className={DATETIME} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby={describedBy} />
      {help ? (
        <span id={`${id}-help`} className="text-small text-secondary">
          {help}
        </span>
      ) : null}
      {error ? (
        <span id={`${id}-error`} className="text-small text-danger">
          {error}
        </span>
      ) : null}
    </label>
  )
}
