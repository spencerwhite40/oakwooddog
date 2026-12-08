'use client'

import { useState, type FormEvent, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Footprints } from 'lucide-react'
import { Badge, Banner, Button, Card, EmptyState, Tabs, buttonClasses } from '@opc/ui'
import { SIZE_WORDS } from '@opc/core/schemas'
import { updateDogAction } from '@/server/intakeActions'
import type { DogSection } from '@/server/dogs'
import { BasicsFields, BehaviorFields, CareFields, HealthFields } from './DogFields'
import { DogFiles } from './DogFiles'
import {
  LEASH_WORDS,
  REACTIVE_WORDS,
  RECALL_WORDS,
  SEX_WORDS,
  YNU_WORDS,
  ageWords,
  basicsFrom,
  basicsInput,
  behaviorFrom,
  behaviorInput,
  careFrom,
  healthFrom,
  healthInput,
  type DogView,
  type Errors,
  type FileView,
} from './forms'

export type HistoryView = { id: string; when: string; stateWord: string; serviceName: string; walkerFirstName: string | null }

const errorsOf = (r: object): Errors => (('errors' in r ? r.errors : undefined) as Errors | undefined) ?? {}

/** A read-only list of facts. Empty answers read "Not set" so gaps are easy to spot. */
function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-sm sm:grid-cols-2">
      {rows.map(([k, v]) => (
        <div key={k} className="flex flex-col">
          <dt className="text-small text-secondary">{k}</dt>
          <dd className="text-body">{v === null || v === undefined || v === '' ? <span className="text-secondary">Not set</span> : v}</dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * One editable section of O-09: shows the facts, then the fields after Edit. Saving goes through
 * updateDogAction for that section only; Cancel puts the form back as it was.
 */
function Section<T>({
  dogId,
  section,
  title,
  initial,
  toInput,
  view,
  fields,
  readOnly = false,
}: {
  readOnly?: boolean
  dogId: string
  section: DogSection
  title: string
  initial: () => T
  toInput: (v: T) => unknown
  view: ReactNode
  fields: (v: T, onChange: (patch: Partial<T>) => void, errors: Errors) => ReactNode
}) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState<T>(initial)
  const [errors, setErrors] = useState<Errors>({})
  const [message, setMessage] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [pending, setPending] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setPending(true)
    setMessage(null)
    try {
      const r = await updateDogAction(dogId, section, toInput(v))
      if (!r.ok) {
        setErrors(errorsOf(r))
        setMessage(r.message)
        return
      }
      setErrors({})
      setEditing(false)
      setSaved(true)
      router.refresh()
    } catch {
      setMessage('We could not save. Check your connection and try again.')
    } finally {
      setPending(false)
    }
  }

  function cancel() {
    setV(initial())
    setErrors({})
    setMessage(null)
    setEditing(false)
  }

  return (
    <Card className="flex flex-col gap-md">
      <div className="flex flex-wrap items-center justify-between gap-sm">
        <h2 className="font-serif text-heading">{title}</h2>
        {!editing && !readOnly ? (
          <Button
            variant="secondary"
            onClick={() => {
              setSaved(false)
              setV(initial())
              setEditing(true)
            }}
          >
            Edit
          </Button>
        ) : null}
      </div>
      {saved && !editing ? <Banner tone="success">Saved. Your walker sees the change on the next walk.</Banner> : null}
      {editing ? (
        <form noValidate onSubmit={submit} className="flex flex-col gap-md" aria-label={`Edit ${title.toLowerCase()}`}>
          {message ? <Banner tone="error">{message}</Banner> : null}
          {fields(v, (patch) => setV((cur) => ({ ...cur, ...patch })), errors)}
          <div className="flex flex-wrap gap-sm">
            <Button type="submit" loading={pending} loadingLabel="Saving">
              Save changes
            </Button>
            <Button variant="secondary" onClick={cancel} disabled={pending}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        view
      )}
    </Card>
  )
}

const yesNo = (b: boolean | null) => (b == null ? null : b ? 'Yes' : 'No')

/** O-09 dog profile tabs: About, Care notes, Medical and Walk history. */
export function DogProfileTabs({ dog, files, history, vaccinesOk }: { dog: DogView; files: FileView[]; history: HistoryView[]; vaccinesOk: boolean }) {
  const records = files.filter((f) => f.kind === 'vaccine_record')
  // Archived dogs are read-only until restored.
  const readOnly = dog.archived
  const about = (
    <div className="flex flex-col gap-md">
      <Section
        readOnly={readOnly}
        dogId={dog.id}
        section="basics"
        title="Basics"
        initial={() => basicsFrom(dog)}
        toInput={basicsInput}
        view={
          <Facts
            rows={[
              ['Name', dog.name],
              ['Breed', dog.breed],
              ['Sex', dog.sex ? SEX_WORDS[dog.sex] : null],
              ['Spayed or neutered', yesNo(dog.neutered)],
              ['Age', ageWords(dog.birthDate)],
              ['Weight', dog.weightLb ? `${dog.weightLb} lb` : null],
              ['Size', dog.sizeClass ? SIZE_WORDS[dog.sizeClass] : null],
              ['Color and markings', dog.colorMarkings],
              ['Microchip', dog.microchip],
            ]}
          />
        }
        fields={(v, on, e) => <BasicsFields idPrefix={`basics-${dog.id}`} value={v} onChange={on} errors={e} />}
      />
      <Section
        readOnly={readOnly}
        dogId={dog.id}
        section="behavior"
        title="Temperament"
        initial={() => behaviorFrom(dog)}
        toInput={behaviorInput}
        view={
          <Facts
            rows={[
              ['Bite history', dog.leashBehavior ? (dog.biteHistory ? `Yes. ${dog.biteDetails ?? ''}` : 'No') : null],
              ['Reacts to', dog.reactiveTo.length ? dog.reactiveTo.map((r) => REACTIVE_WORDS[r] ?? r).join(', ') : dog.leashBehavior ? 'Nothing listed' : null],
              ['On the leash', dog.leashBehavior ? LEASH_WORDS[dog.leashBehavior] : null],
              ['Recall', dog.recall ? RECALL_WORDS[dog.recall] : null],
              ['Good with dogs', dog.goodWithDogs ? YNU_WORDS[dog.goodWithDogs] : null],
              ['Good with people', dog.goodWithPeople ? YNU_WORDS[dog.goodWithPeople] : null],
              ['Good with kids', dog.goodWithKids ? YNU_WORDS[dog.goodWithKids] : null],
              ['Fears and triggers', dog.fearsTriggers],
              ['Escape risk', dog.escapeRisk ? 'Yes' : 'No'],
              ['Eats things outside', dog.eatsThingsOutside ? 'Yes' : 'No'],
              ['Walk pace', dog.walkPace],
              ['Treats allowed', dog.treatsAllowed ? 'Yes' : 'No'],
            ]}
          />
        }
        fields={(v, on, e) => <BehaviorFields idPrefix={`behavior-${dog.id}`} value={v} onChange={on} errors={e} />}
      />
    </div>
  )

  const care = (
    <Section
      readOnly={readOnly}
      dogId={dog.id}
      section="care"
      title="Care notes"
      initial={() => careFrom(dog)}
      toInput={(v) => v}
      view={
        <Facts
          rows={[
            ['Potty notes', dog.pottyNotes],
            ['Special instructions', dog.specialInstructions],
          ]}
        />
      }
      fields={(v, on, e) => <CareFields idPrefix={`care-${dog.id}`} value={v} onChange={on} errors={e} />}
    />
  )

  const medical = (
    <div className="flex flex-col gap-md">
      <Section
        readOnly={readOnly}
        dogId={dog.id}
        section="health"
        title="Health"
        initial={() => healthFrom(dog)}
        toInput={healthInput}
        view={
          <Facts
            rows={[
              ['Vet', [dog.vetName, dog.vetPhone].filter(Boolean).join(', ')],
              ['Vaccines up to date', dog.vetName ? (dog.vaccinesCurrent ? `Yes${dog.vaccineExpiry ? `, until ${dog.vaccineExpiry}` : ''}` : 'No') : null],
              ['Medications', dog.medications],
              ['Allergies', dog.allergies],
              ['Feeding', dog.feedingInstructions],
              ['Health conditions', dog.healthConditions],
              ['Mobility', dog.mobilityNotes],
            ]}
          />
        }
        fields={(v, on, e) => <HealthFields idPrefix={`health-${dog.id}`} value={v} onChange={on} errors={e} />}
      />
      <Card className="flex flex-col gap-md">
        <div className="flex flex-wrap items-center justify-between gap-sm">
          <h2 className="font-serif text-heading">Vaccine records</h2>
          <Badge tone={vaccinesOk ? 'success' : 'neutral'}>{vaccinesOk ? 'Vaccines on file' : 'No vaccine record yet'}</Badge>
        </div>
        <p className="text-body text-secondary">Add a photo or PDF of the latest vaccine record, or have it handy at your introduction and we will add it for you.</p>
        {readOnly ? null : <DogFiles dogId={dog.id} dogName={dog.name} kind="vaccine_record" files={records} />}
      </Card>
    </div>
  )

  const walks = history.length ? (
    <Card className="flex flex-col gap-sm">
      <h2 className="font-serif text-heading">Walk history</h2>
      <ul className="flex flex-col">
        {history.map((h) => (
          <li key={h.id} className="flex flex-wrap items-center justify-between gap-sm border-t border-default py-sm first:border-t-0">
            <div className="flex flex-col">
              <span className="text-body font-bold">{h.when}</span>
              <span className="text-small text-secondary">
                {h.serviceName}
                {h.walkerFirstName ? ` with ${h.walkerFirstName}` : ''}
              </span>
            </div>
            <div className="flex items-center gap-sm">
              <Badge tone="neutral">{h.stateWord}</Badge>
              <a href={`/app/walks/${h.id}`} className={buttonClasses('ghost')}>
                View
              </a>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  ) : (
    <EmptyState
      icon={Footprints}
      title={`No walks for ${dog.name} yet`}
      body="Walks you book show here, with photos and notes from your walker."
      action={
        <a href="/app/book" className={buttonClasses('primary')}>
          Book a walk
        </a>
      }
    />
  )

  return (
    <Tabs
      label={`${dog.name}'s profile`}
      defaultValue="about"
      tabs={[
        { id: 'about', label: 'About', content: about },
        { id: 'care', label: 'Care', content: care },
        { id: 'medical', label: 'Medical', content: medical },
        { id: 'walks', label: 'Walks', content: walks },
      ]}
    />
  )
}
