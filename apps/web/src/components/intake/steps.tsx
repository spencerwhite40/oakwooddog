'use client'

import { useState, type FormEvent, type ReactNode } from 'react'
import { Banner, Button, Checkbox, Modal, Select, Switch, TextArea, TextField } from '@opc/ui'
import { formatCents } from '@opc/core'
import { AGREEMENTS, MAX_ACTIVE_DOGS, MAX_DOGS_PER_VISIT } from '@opc/core/schemas'
import type { IntakeData, StepResult } from '@/server/intake'
import { archiveDogAction, saveIntakeStepAction } from '@/server/intakeActions'
import { BasicsFields, BehaviorFields, CareFields, HealthFields } from '@/components/dogs/DogFields'
import { DogFiles } from '@/components/dogs/DogFiles'
import { AddressPicker } from '@/components/AddressPicker'
import {
  basicsFrom,
  basicsInput,
  behaviorFrom,
  behaviorInput,
  careFrom,
  healthFrom,
  healthInput,
  scoped,
  type BasicsForm,
  type Errors,
} from '@/components/dogs/forms'
import { HomeAccessForm } from './HomeAccessForm'

export type StepOk = Extract<StepResult, { ok: true }>
export type StepProps = {
  data: IntakeData
  formId: string
  onDone: (r: StepOk) => void
  setBusy: (busy: boolean) => void
  revealHours: number
}

const errorsOf = (r: object): Errors => (('errors' in r ? r.errors : undefined) as Errors | undefined) ?? {}

/** Saves one step through the server action and keeps its errors. */
function useStep(n: number, { onDone, setBusy }: Pick<StepProps, 'onDone' | 'setBusy'>) {
  const [errors, setErrors] = useState<Errors>({})
  const [message, setMessage] = useState<string | null>(null)
  async function run(input: unknown) {
    setBusy(true)
    setMessage(null)
    try {
      const r = await saveIntakeStepAction(n, input)
      if (r.ok) {
        setErrors({})
        onDone(r as StepOk)
      } else {
        setErrors(errorsOf(r))
        setMessage(r.message)
      }
    } catch {
      setMessage('We could not save this step. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  const banner = message ? <Banner tone="error">{message}</Banner> : null
  return { errors, banner, run }
}

function Form({ id, onSubmit, children }: { id: string; onSubmit: () => void; children: ReactNode }) {
  return (
    <form
      id={id}
      noValidate
      className="flex flex-col gap-lg"
      onSubmit={(e: FormEvent) => {
        e.preventDefault()
        onSubmit()
      }}
    >
      {children}
    </form>
  )
}

function DogSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-md border-t border-default pt-md first:border-t-0 first:pt-0">
      <h3 className="font-serif text-heading">{title}</h3>
      {children}
    </section>
  )
}

// ---------- 1. owner and household ----------

export type HouseholdValues = {
  firstName: string
  lastName: string
  phone: string
  address1: string
  address2: string
  city: string
  state: string
  zip: string
  emergencyContactName: string
  emergencyContactPhone: string
}

export const householdValues = (h: IntakeData['household']): HouseholdValues => ({
  firstName: h.firstName,
  lastName: h.lastName,
  phone: h.phone,
  address1: h.address1,
  address2: h.address2,
  city: h.city,
  state: h.state,
  zip: h.zip,
  emergencyContactName: h.emergencyContactName,
  emergencyContactPhone: h.emergencyContactPhone,
})

/** Owner, address and emergency contact fields: intake step 1 and O-14. */
export function HouseholdFields({ value: v, onChange, errors: e }: { value: HouseholdValues; onChange: (v: HouseholdValues) => void; errors: Errors }) {
  const set = (k: keyof HouseholdValues) => (x: { target: { value: string } }) => onChange({ ...v, [k]: x.target.value })
  return (
    <>
      <div className="grid gap-md sm:grid-cols-2">
        <TextField label="First name" autoComplete="given-name" required value={v.firstName} onChange={set('firstName')} error={e.firstName} />
        <TextField label="Last name" autoComplete="family-name" required value={v.lastName} onChange={set('lastName')} error={e.lastName} />
      </div>
      <TextField label="Mobile phone" type="tel" autoComplete="tel" required help="For walk updates and anything urgent." value={v.phone} onChange={set('phone')} error={e.phone} />
      <fieldset className="flex flex-col gap-md">
        <legend className="mb-xs text-heading">Home address</legend>
        <AddressPicker
          label="Street address"
          required
          value={v.address1}
          onChange={(x) => onChange({ ...v, address1: x })}
          onPick={(a) => onChange({ ...v, address1: a.line, address2: a.unit || v.address2, city: 'Oakwood', state: 'OH', zip: a.zip })}
          help="Start typing and pick your home from the list."
          error={e.address1}
        />
        <TextField label="Apartment or unit" autoComplete="address-line2" help="Optional." value={v.address2} onChange={set('address2')} error={e.address2} />
        <div className="grid gap-md sm:grid-cols-3">
          <TextField label="City" autoComplete="address-level2" required value={v.city} onChange={set('city')} error={e.city} />
          <TextField label="State" autoComplete="address-level1" required maxLength={2} value={v.state} onChange={set('state')} error={e.state} />
          <TextField label="ZIP code" autoComplete="postal-code" inputMode="numeric" required value={v.zip} onChange={set('zip')} error={e.zip} />
        </div>
        <p className="text-small text-secondary">We serve homes in the City of Oakwood. Picking your home from the list fills in the rest.</p>
      </fieldset>
      <fieldset className="flex flex-col gap-md">
        <legend className="mb-xs text-heading">Emergency contact</legend>
        <p className="text-small text-secondary">Someone we can call if we cannot reach you.</p>
        <div className="grid gap-md sm:grid-cols-2">
          <TextField label="Name" autoComplete="off" required value={v.emergencyContactName} onChange={set('emergencyContactName')} error={e.emergencyContactName} />
          <TextField label="Phone" type="tel" autoComplete="off" required value={v.emergencyContactPhone} onChange={set('emergencyContactPhone')} error={e.emergencyContactPhone} />
        </div>
      </fieldset>
    </>
  )
}

export function HouseholdStep(p: StepProps) {
  const [v, setV] = useState(() => householdValues(p.data.household))
  const { errors, banner, run } = useStep(1, p)
  return (
    <Form id={p.formId} onSubmit={() => run(v)}>
      {banner}
      <HouseholdFields value={v} onChange={setV} errors={errors} />
    </Form>
  )
}

/** What the address check found, in owner words. */
export function areaNotice(area: StepOk['area']): { tone: 'success' | 'info' | 'warning'; title?: string; text: string } | null {
  if (!area) return null
  if (area.kind === 'inside') return { tone: 'success', title: 'Saved', text: 'Good news: your home is in Oakwood, right in our neighborhood.' }
  if (area.kind === 'outside')
    return { tone: 'info', text: `Your home is just outside our service area. You can still book, with a ${formatCents(area.feeCents)} fee on each visit.` }
  return { tone: 'info', text: "We couldn't place your address on the map yet. We'll check it by hand before your meet and greet." }
}

// ---------- 2. pet profiles ----------

let newKey = 0

export function PetsStep(p: StepProps) {
  const [dogs, setDogs] = useState<BasicsForm[]>(() => (p.data.dogs.length ? p.data.dogs.map((d) => basicsFrom(d)) : [basicsFrom(undefined, `new-${newKey++}`)]))
  const [removing, setRemoving] = useState<BasicsForm | null>(null)
  const [removeError, setRemoveError] = useState<string | null>(null)
  const { errors, banner, run } = useStep(2, p)
  const patch = (i: number) => (x: Partial<BasicsForm>) => setDogs((all) => all.map((d, j) => (j === i ? { ...d, ...x } : d)))

  async function confirmRemove() {
    if (!removing) return
    if (removing.id) {
      const r = await archiveDogAction(removing.id, true)
      if (!r.ok) return setRemoveError(r.message)
    }
    setDogs((all) => all.filter((d) => d.key !== removing.key))
    setRemoving(null)
  }

  return (
    <Form id={p.formId} onSubmit={() => run({ dogs: dogs.map(basicsInput) })}>
      <Banner tone="info" title={`Up to ${MAX_DOGS_PER_VISIT} dogs on each visit`}>
        Add every dog in your home, up to {MAX_ACTIVE_DOGS}. Each walk or check-in takes up to {MAX_DOGS_PER_VISIT} of them, and you choose which ones when you book.
      </Banner>
      {banner}
      {errors.dogs ? <Banner tone="error">{errors.dogs}</Banner> : null}
      {dogs.map((d, i) => (
        <DogSection key={d.key} title={d.name.trim() || `Dog ${i + 1}`}>
          <BasicsFields idPrefix={`dog-${d.key}`} value={d} onChange={patch(i)} errors={scoped(errors, `dogs.${i}.`)} />
          {dogs.length > 1 ? (
            <div>
              <Button variant="ghost" onClick={() => (d.id ? setRemoving(d) : setDogs((all) => all.filter((x) => x.key !== d.key)))}>
                Remove {d.name.trim() || `dog ${i + 1}`}
              </Button>
            </div>
          ) : null}
        </DogSection>
      ))}
      {dogs.length < MAX_ACTIVE_DOGS ? (
        <div>
          <Button variant="secondary" onClick={() => setDogs((all) => [...all, basicsFrom(undefined, `new-${newKey++}`)])}>
            Add another dog
          </Button>
        </div>
      ) : (
        <p className="text-small text-secondary">You have added the most dogs one account can hold.</p>
      )}
      <Modal
        open={removing != null}
        onClose={() => setRemoving(null)}
        title={`Remove ${removing?.name || 'this dog'}?`}
        description="We will archive the profile. You can bring it back from the Dogs page."
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoving(null)}>
              Keep
            </Button>
            <Button variant="danger" onClick={confirmRemove}>
              Archive {removing?.name || 'dog'}
            </Button>
          </>
        }
      >
        {removeError ? <Banner tone="error">{removeError}</Banner> : null}
      </Modal>
    </Form>
  )
}

// ---------- 3. photos and records ----------

export function PhotosStep(p: StepProps) {
  const { banner, run } = useStep(3, p)
  return (
    <Form id={p.formId} onSubmit={() => run({})}>
      <p className="text-body">Add at least 3 photos of each dog. Photos are private: only you, our team and the walker on your walk can see them.</p>
      {banner}
      {p.data.dogs.map((d) => (
        <DogSection key={d.id} title={d.name}>
          <DogFiles dogId={d.id} dogName={d.name} kind="photo" files={p.data.files} />
          <h4 className="text-body font-bold">Vaccine record</h4>
          <DogFiles dogId={d.id} dogName={d.name} kind="vaccine_record" files={p.data.files} />
        </DogSection>
      ))}
    </Form>
  )
}

// ---------- 4. health and care ----------

export function HealthStep(p: StepProps) {
  const [dogs, setDogs] = useState(() => p.data.dogs.map(healthFrom))
  const h = p.data.household
  const [auth, setAuth] = useState(h.emergencyVetAuthorized)
  const [limit, setLimit] = useState(h.emergencyVetLimitCents ? String(h.emergencyVetLimitCents / 100) : '')
  const { errors, banner, run } = useStep(4, p)
  const sameVet = () => setDogs((all) => all.map((d) => ({ ...d, vetName: all[0]!.vetName, vetPhone: all[0]!.vetPhone })))
  return (
    <Form
      id={p.formId}
      onSubmit={() =>
        run({
          dogs: dogs.map(healthInput),
          emergency: { emergencyVetAuthorized: auth, emergencyVetLimitCents: Math.round(Number(limit || 0) * 100) },
        })
      }
    >
      {banner}
      {dogs.map((d, i) => (
        <DogSection key={d.id} title={p.data.dogs[i]!.name}>
          <HealthFields idPrefix={`health-${d.id}`} value={d} onChange={(x) => setDogs((all) => all.map((y, j) => (j === i ? { ...y, ...x } : y)))} errors={scoped(errors, `dogs.${i}.`)} />
          {i === 0 && dogs.length > 1 ? (
            <div>
              <Button variant="ghost" onClick={sameVet}>
                Use this vet for every dog
              </Button>
            </div>
          ) : null}
        </DogSection>
      ))}
      <section className="flex flex-col gap-md border-t border-default pt-md">
        <h3 className="font-serif text-heading">Emergency vet care</h3>
        <p className="text-body">If your dog is hurt and we cannot reach you, may we take them to a vet and pay up to a limit you set? You repay what we spend.</p>
        <Switch label="Yes, authorize emergency vet care" checked={auth} onChange={setAuth} />
        {auth ? (
          <TextField
            label="Spending limit in dollars"
            type="number"
            inputMode="numeric"
            min={1}
            required
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            error={errors['emergency.emergencyVetLimitCents']}
          />
        ) : null}
      </section>
    </Form>
  )
}

// ---------- 5. behavior ----------

export function BehaviorStep(p: StepProps) {
  const [dogs, setDogs] = useState(() => p.data.dogs.map(behaviorFrom))
  const { errors, banner, run } = useStep(5, p)
  return (
    <Form id={p.formId} onSubmit={() => run({ dogs: dogs.map(behaviorInput) })}>
      <p className="text-body">There are no wrong answers. Walkers use this to keep every dog safe and happy.</p>
      {banner}
      {dogs.map((d, i) => (
        <DogSection key={d.id} title={p.data.dogs[i]!.name}>
          <BehaviorFields idPrefix={`behavior-${d.id}`} value={d} onChange={(x) => setDogs((all) => all.map((y, j) => (j === i ? { ...y, ...x } : y)))} errors={scoped(errors, `dogs.${i}.`)} />
        </DogSection>
      ))}
    </Form>
  )
}

// ---------- 6. walk preferences ----------

export function WalksStep(p: StepProps) {
  const h = p.data.household
  const [v, setV] = useState({
    preferredService: h.preferredService ?? '',
    preferredTimes: h.preferredTimes,
    routePreferences: h.routePreferences,
    otherPetsNotes: p.data.access?.otherPetsNotes ?? '',
  })
  const [dogs, setDogs] = useState(() => p.data.dogs.map(careFrom))
  const { errors: e, banner, run } = useStep(6, p)
  return (
    <Form id={p.formId} onSubmit={() => run({ ...v, preferredService: v.preferredService || null, dogs })}>
      {banner}
      <Select
        label="Visit you expect to book most"
        placeholder="Not sure yet"
        value={v.preferredService}
        onChange={(x) => setV({ ...v, preferredService: x.target.value as typeof v.preferredService })}
        options={[
          { value: 'walk30', label: '30-minute walk' },
          { value: 'walk60', label: '60-minute walk' },
          { value: 'checkin15', label: '15-minute check-in' },
        ]}
        error={e.preferredService}
      />
      <TextField label="Days and times that suit you" help="For example, weekdays around noon." value={v.preferredTimes} onChange={(x) => setV({ ...v, preferredTimes: x.target.value })} error={e.preferredTimes} />
      <TextArea label="Route preferences" rows={2} help="Favorite streets or parks, or places to avoid." value={v.routePreferences} onChange={(x) => setV({ ...v, routePreferences: x.target.value })} error={e.routePreferences} />
      <TextArea label="Other pets in the home" rows={2} help="Cats, other dogs who stay home, birds." value={v.otherPetsNotes} onChange={(x) => setV({ ...v, otherPetsNotes: x.target.value })} error={e.otherPetsNotes} />
      {dogs.map((d, i) => (
        <DogSection key={d.id} title={`Notes for ${p.data.dogs[i]!.name}`}>
          <CareFields idPrefix={`care-${d.id}`} value={d} onChange={(x) => setDogs((all) => all.map((y, j) => (j === i ? { ...y, ...x } : y)))} errors={scoped(e, `dogs.${i}.`)} />
        </DogSection>
      ))}
    </Form>
  )
}

// ---------- 7. home access ----------

export function AccessStep(p: StepProps) {
  const [message, setMessage] = useState<string | null>(null)
  return (
    <>
      {message ? <Banner tone="error">{message}</Banner> : null}
      <HomeAccessForm
        initial={p.data.access}
        formId={p.formId}
        revealHours={p.revealHours}
        onBusy={p.setBusy}
        save={async (input) => {
          setMessage(null)
          const r = await saveIntakeStepAction(7, input)
          if (r.ok) {
            p.onDone(r as StepOk)
            return { ok: true }
          }
          return { ok: false, message: r.message, errors: errorsOf(r) }
        }}
      />
    </>
  )
}

// ---------- 8. agreements ----------

const DOC_HREF: Record<string, string> = { terms: '/terms', cancellation: '/cancellation', privacy: '/privacy' }
const DOC_NAME: Record<string, string> = { terms: 'Terms of service', cancellation: 'Cancellation policy', privacy: 'Privacy policy' }

export function AgreementsStep(p: StepProps) {
  const [v, setV] = useState<Record<string, boolean>>(() => ({ ...p.data.agreements }))
  const { errors, banner, run } = useStep(8, p)
  return (
    <Form id={p.formId} onSubmit={() => run(v)}>
      <p className="text-body">Please read each one. Each box is its own agreement, and we keep a record of the version you agreed to.</p>
      {banner}
      <ul className="flex flex-col gap-md">
        {AGREEMENTS.map((a) => (
          <li key={a.key} className="flex flex-col gap-xs">
            <Checkbox
              id={`agree-${a.key}`}
              label={a.label}
              checked={Boolean(v[a.key])}
              onChange={(e) => setV({ ...v, [a.key]: e.target.checked })}
              error={errors[a.key]}
            />
            <a href={DOC_HREF[a.doc]} target="_blank" rel="noreferrer" className="pl-xl text-small underline underline-offset-4">
              Read the {DOC_NAME[a.doc]?.toLowerCase()}
            </a>
          </li>
        ))}
      </ul>
    </Form>
  )
}
