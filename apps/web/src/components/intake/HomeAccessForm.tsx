'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { Banner, Button, RadioGroup, TextArea, TextField } from '@opc/ui'
import {
  ACCESS_METHODS,
  ACCESS_METHOD_WORDS,
  ACCESS_REQUIRED,
  SECRET_ACCESS_FIELDS,
  SECRET_ACCESS_LABELS,
  type SecretAccessField,
} from '@opc/core/schemas'
import { revealHomeAccessAction } from '@/server/intakeActions'
import type { Errors } from '@/components/dogs/forms'

export type AccessView = {
  method: (typeof ACCESS_METHODS)[number]
  secrets: Record<SecretAccessField, { saved: boolean; masked: string | null }>
  parkingNotes: string | null
  petLocationInHome: string | null
  leashLocation: string | null
  wasteBagsLocation: string | null
  waterFoodLocation: string | null
  keyReady: boolean
}

export type AccessSaveResult = { ok: true } | { ok: false; message: string; errors?: Errors }

/** Which secret fields show for a method: its own detail first, then the alarm and entry notes. */
function fieldsFor(method: AccessView['method']): SecretAccessField[] {
  const own = ACCESS_REQUIRED[method]
  return [...own, ...(['alarmInfo', 'entryInstructions'] as const).filter((f) => !own.includes(f))]
}

const SHORT: SecretAccessField[] = ['lockboxCode', 'garageCode', 'doorCode']

/** Plain-language guidance shown with the access fields (WP-2.5). */
export function AccessGuidance({ revealHours = 24 }: { revealHours?: number }) {
  return (
    <Banner tone="info" title="Who sees this">
      <ul className="flex list-disc flex-col gap-xs pl-lg">
        <li>Only the walker who takes your walk sees these details, from when they take the walk until {revealHours} hours after it.</li>
        <li>We store codes encrypted and show them here masked. Every time someone opens them, we record it.</li>
        <li>Never send codes or key spots in chat. Keep them here, where you can change them any time.</li>
      </ul>
    </Banner>
  )
}

/**
 * The home access fields, used by intake step 7 and by O-14. Saved secrets show masked with a Show
 * button; typing a new value replaces it, and Remove clears it. Values are never put back in the form.
 */
export function HomeAccessForm({
  initial,
  formId,
  save,
  submitLabel,
  onSaved,
  onBusy,
  revealHours,
}: {
  initial: AccessView | null
  revealHours?: number
  formId: string
  save: (input: unknown) => Promise<AccessSaveResult>
  /** Shows a submit button inside the form (O-14). The wizard uses its own sticky Next. */
  submitLabel?: string
  onSaved?: () => void
  onBusy?: (busy: boolean) => void
}) {
  const [method, setMethod] = useState<AccessView['method']>(initial?.method ?? 'owner_home')
  const [secrets, setSecrets] = useState<Partial<Record<SecretAccessField, string>>>({})
  const [clear, setClear] = useState<SecretAccessField[]>([])
  const [shown, setShown] = useState<Partial<Record<SecretAccessField, string>>>({})
  const [plain, setPlain] = useState({
    parkingNotes: initial?.parkingNotes ?? '',
    petLocationInHome: initial?.petLocationInHome ?? '',
    leashLocation: initial?.leashLocation ?? '',
    wasteBagsLocation: initial?.wasteBagsLocation ?? '',
    waterFoodLocation: initial?.waterFoodLocation ?? '',
  })
  const [errors, setErrors] = useState<Errors>({})
  const [message, setMessage] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [pending, setPending] = useState(false)

  // Revealed values hide again after 30 seconds.
  useEffect(() => {
    if (!Object.keys(shown).length) return
    const t = setTimeout(() => setShown({}), 30_000)
    return () => clearTimeout(t)
  }, [shown])

  async function reveal(f: SecretAccessField) {
    if (shown[f] != null) return setShown(({ [f]: _, ...rest }) => rest)
    const r = await revealHomeAccessAction(f)
    if (r.ok) setShown((s) => ({ ...s, [f]: r.data.value ?? '' }))
    else setMessage(r.message)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setPending(true)
    onBusy?.(true)
    setMessage(null)
    setSaved(false)
    const r = await save({ method, secrets, clear, ...plain })
    setPending(false)
    onBusy?.(false)
    if (r.ok) {
      setErrors({})
      setSecrets({})
      setClear([])
      setShown({})
      setSaved(true)
      onSaved?.()
    } else {
      setErrors(r.errors ?? {})
      setMessage(r.message)
    }
  }

  const required = ACCESS_REQUIRED[method]
  return (
    <form id={formId} onSubmit={submit} className="flex flex-col gap-md" noValidate>
      <AccessGuidance revealHours={revealHours} />
      {initial && !initial.keyReady ? (
        <Banner tone="warning" title="Saving access details is not set up yet">
          You can finish the rest. Contact us and we will set this up before your first walk.
        </Banner>
      ) : null}
      {message ? <Banner tone="error">{message}</Banner> : null}
      {saved && submitLabel ? <Banner tone="success">Access details saved.</Banner> : null}
      <RadioGroup
        legend="How will your walker get in?"
        name={`${formId}-method`}
        required
        value={method}
        onChange={(v) => setMethod(v as AccessView['method'])}
        options={ACCESS_METHODS.map((m) => ({ value: m, label: ACCESS_METHOD_WORDS[m] }))}
        error={errors.method}
      />
      {fieldsFor(method).map((f) => {
        const s = initial?.secrets[f]
        const isCleared = clear.includes(f)
        const savedNote =
          s?.saved && !isCleared ? (
            <span className="flex flex-wrap items-center gap-sm">
              <span>
                Saved: <span className="font-bold text-primary">{shown[f] ?? s.masked}</span>
              </span>
              <Button variant="ghost" onClick={() => reveal(f)}>
                {shown[f] != null ? 'Hide' : 'Show'}
                <span className="sr-only"> {SECRET_ACCESS_LABELS[f].toLowerCase()}</span>
              </Button>
              <Button variant="ghost" onClick={() => setClear((c) => [...c, f])}>
                Remove<span className="sr-only"> {SECRET_ACCESS_LABELS[f].toLowerCase()}</span>
              </Button>
            </span>
          ) : isCleared ? (
            <span className="flex flex-wrap items-center gap-sm">
              <span>This will be removed when you save.</span>
              <Button variant="ghost" onClick={() => setClear((c) => c.filter((x) => x !== f))}>
                Keep it
              </Button>
            </span>
          ) : undefined
        const props = {
          id: `${formId}-${f}`,
          label: s?.saved && !isCleared ? `New ${SECRET_ACCESS_LABELS[f].toLowerCase()}` : SECRET_ACCESS_LABELS[f],
          required: required.includes(f) && !(s?.saved && !isCleared),
          help: savedNote ?? (s?.saved ? undefined : required.includes(f) ? 'Your walker needs this to get in.' : 'Optional.'),
          value: secrets[f] ?? '',
          autoComplete: 'off',
          spellCheck: false,
          onChange: (e: { target: { value: string } }) => setSecrets((x) => ({ ...x, [f]: e.target.value })),
          error: errors[`secrets.${f}`],
        }
        return SHORT.includes(f) ? <TextField key={f} {...props} /> : <TextArea key={f} rows={2} {...props} />
      })}
      <div className="grid gap-md sm:grid-cols-2">
        <TextField id={`${formId}-parking`} label="Parking" value={plain.parkingNotes} onChange={(e) => setPlain({ ...plain, parkingNotes: e.target.value })} error={errors.parkingNotes} />
        <TextField
          id={`${formId}-pet`}
          label="Where your dog will be"
          help="Crate, kitchen, backyard."
          value={plain.petLocationInHome}
          onChange={(e) => setPlain({ ...plain, petLocationInHome: e.target.value })}
          error={errors.petLocationInHome}
        />
        <TextField
          id={`${formId}-leash`}
          label="Leash and harness"
          value={plain.leashLocation}
          onChange={(e) => setPlain({ ...plain, leashLocation: e.target.value })}
          error={errors.leashLocation}
        />
        <TextField
          id={`${formId}-bags`}
          label="Waste bags"
          value={plain.wasteBagsLocation}
          onChange={(e) => setPlain({ ...plain, wasteBagsLocation: e.target.value })}
          error={errors.wasteBagsLocation}
        />
        <TextField
          id={`${formId}-water`}
          label="Water and food"
          value={plain.waterFoodLocation}
          onChange={(e) => setPlain({ ...plain, waterFoodLocation: e.target.value })}
          error={errors.waterFoodLocation}
        />
      </div>
      {submitLabel ? (
        <div>
          <Button type="submit" variant="secondary" loading={pending}>
            {submitLabel}
          </Button>
        </div>
      ) : null}
    </form>
  )
}
