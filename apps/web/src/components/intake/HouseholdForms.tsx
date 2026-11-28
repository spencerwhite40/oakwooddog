'use client'

import { useState, type FormEvent, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Banner, Button, Card, Switch, TextArea, TextField } from '@opc/ui'
import type { IntakeData } from '@/server/intake'
import { saveHomeAccessAction, saveHouseholdAction, saveHouseholdCareAction } from '@/server/intakeActions'
import type { Errors } from '@/components/dogs/forms'
import { HomeAccessForm, type AccessView } from './HomeAccessForm'
import { HouseholdFields, areaNotice, householdValues } from './steps'

const errorsOf = (r: object): Errors => (('errors' in r ? r.errors : undefined) as Errors | undefined) ?? {}

type Notice = { tone: 'success' | 'info' | 'warning' | 'error'; text: string } | null

/** One O-14 section: a card with its own form and its own Save button. */
function SectionForm({
  id,
  title,
  intro,
  notice,
  pending,
  onSubmit,
  children,
}: {
  id: string
  title: string
  intro?: ReactNode
  notice: Notice
  pending: boolean
  onSubmit: () => void
  children: ReactNode
}) {
  return (
    <Card className="flex flex-col gap-md">
      <h2 id={`${id}-title`} className="font-serif text-heading">
        {title}
      </h2>
      {intro ? <div className="text-body text-secondary">{intro}</div> : null}
      <form
        aria-labelledby={`${id}-title`}
        noValidate
        className="flex flex-col gap-md"
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
          onSubmit()
        }}
      >
        {notice ? (
          <Banner tone={notice.tone}>{notice.text}</Banner>
        ) : null}
        {children}
        <div>
          <Button type="submit" loading={pending} loadingLabel="Saving">
            Save changes
          </Button>
        </div>
      </form>
    </Card>
  )
}

/** O-14 household and emergency contact. Saving a new address checks the service area again. */
export function HouseholdDetailsForm({ household }: { household: IntakeData['household'] }) {
  const router = useRouter()
  const [v, setV] = useState(() => householdValues(household))
  const [errors, setErrors] = useState<Errors>({})
  const [notice, setNotice] = useState<Notice>(null)
  const [pending, setPending] = useState(false)

  async function submit() {
    setPending(true)
    setNotice(null)
    try {
      const r = await saveHouseholdAction(v)
      if (!r.ok) {
        setErrors(errorsOf(r))
        setNotice({ tone: 'error', text: r.message })
        return
      }
      setErrors({})
      const area = r.addressChanged ? areaNotice(r.area) : null
      setNotice(area ?? { tone: 'success', text: 'Saved.' })
      router.refresh()
    } catch {
      setNotice({ tone: 'error', text: 'We could not save. Check your connection and try again.' })
    } finally {
      setPending(false)
    }
  }

  return (
    <SectionForm id="household" title="You and your home" notice={notice} pending={pending} onSubmit={submit}>
      <HouseholdFields value={v} onChange={setV} errors={errors} />
      <p className="text-small text-secondary">If you move with walks already booked, we will review those walks with you.</p>
    </SectionForm>
  )
}

/** O-14 vet and emergency care: one vet for every dog, the emergency vet limit and good times to reach the owner. */
export function HouseholdCareForm({ household, vetName, vetPhone }: { household: IntakeData['household']; vetName: string; vetPhone: string }) {
  const router = useRouter()
  const [vet, setVet] = useState({ vetName, vetPhone })
  const [contact, setContact] = useState(household.preferredContactTimes)
  const [auth, setAuth] = useState(household.emergencyVetAuthorized)
  const [limit, setLimit] = useState(household.emergencyVetLimitCents ? String(household.emergencyVetLimitCents / 100) : '')
  const [errors, setErrors] = useState<Errors>({})
  const [notice, setNotice] = useState<Notice>(null)
  const [pending, setPending] = useState(false)

  async function submit() {
    setPending(true)
    setNotice(null)
    try {
      const r = await saveHouseholdCareAction({
        ...vet,
        preferredContactTimes: contact,
        emergencyVetAuthorized: auth,
        emergencyVetLimitCents: Math.round(Number(limit || 0) * 100),
      })
      if (!r.ok) {
        setErrors(errorsOf(r))
        setNotice({ tone: 'error', text: r.message })
        return
      }
      setErrors({})
      setNotice({ tone: 'success', text: 'Saved.' })
      router.refresh()
    } catch {
      setNotice({ tone: 'error', text: 'We could not save. Check your connection and try again.' })
    } finally {
      setPending(false)
    }
  }

  return (
    <SectionForm
      id="care"
      title="Vet and emergencies"
      intro="Saving a vet here sets it for every dog. You can still set a different vet on a dog's own page."
      notice={notice}
      pending={pending}
      onSubmit={submit}
    >
      <div className="grid gap-md sm:grid-cols-2">
        <TextField label="Vet clinic" value={vet.vetName} onChange={(e) => setVet({ ...vet, vetName: e.target.value })} error={errors.vetName} />
        <TextField label="Vet phone" type="tel" value={vet.vetPhone} onChange={(e) => setVet({ ...vet, vetPhone: e.target.value })} error={errors.vetPhone} />
      </div>
      <TextArea
        label="Best times to reach you"
        help="For example, weekdays after 5 or any time by text."
        value={contact}
        onChange={(e) => setContact(e.target.value)}
        error={errors.preferredContactTimes}
      />
      <Switch label="Authorize emergency vet care if we cannot reach you" checked={auth} onChange={setAuth} />
      {auth ? (
        <TextField
          label="Spending limit in dollars"
          type="number"
          inputMode="numeric"
          min={1}
          required
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
          error={errors.emergencyVetLimitCents}
        />
      ) : null}
    </SectionForm>
  )
}

/** O-14 home access: the same fields as intake step 7, saved through the encrypted home access action. */
export function HouseholdAccessForm({ initial, revealHours }: { initial: AccessView | null; revealHours: number }) {
  const router = useRouter()
  return (
    <Card className="flex flex-col gap-md">
      <h2 className="font-serif text-heading">Home access</h2>
      <HomeAccessForm
        initial={initial}
        formId="household-access"
        revealHours={revealHours}
        submitLabel="Save access details"
        save={async (input) => {
          const r = await saveHomeAccessAction(input)
          return r.ok ? { ok: true } : { ok: false, message: r.message, errors: errorsOf(r) }
        }}
        onSaved={() => router.refresh()}
      />
    </Card>
  )
}
