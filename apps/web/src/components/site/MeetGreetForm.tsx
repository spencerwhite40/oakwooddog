'use client'

import { useState } from 'react'
import { Button, Select, TextField } from '@opc/ui'
import { AddressPicker } from '@/components/AddressPicker'
import { meetGreetAction } from '@/server/actions'
import { FormProblem, FormResult, Honeypot, usePublicForm } from './FormKit'

/** One tap instead of a typed answer; we confirm the exact time by email. */
export const MEET_TIMES = ['Weekday mornings', 'Weekday afternoons', 'Weekday evenings', 'Weekends', 'Any time works'] as const

/**
 * WP-1.4 / G-21: free meet-and-greet request. No account needed. Six short fields, as the skeleton's
 * G-21 allows (name, email, phone, dog, preferred time) plus the address for the service-area answer.
 * The dog count is confirmed at the visit, so the form does not ask for it.
 */
/** Uncontrolled forms keep their values on the server's reply; this keeps the typed address the same way. */
function AddressField({ initial, error }: { initial?: string; error?: string }) {
  const [v, setV] = useState(initial ?? '')
  return <AddressPicker label="Street address" name="address" required value={v} onChange={setV} help="Your home in Oakwood. Start typing and pick it from the list." error={error} />
}

export function MeetGreetForm({ maxDogs }: { maxDogs: number }) {
  const f = usePublicForm(meetGreetAction)
  if (f.state.status === 'done') {
    return (
      <FormResult state={f.state}>
        <p>
          <a href="/what-to-expect" className="text-body underline underline-offset-4">
            See what a walk looks like while you wait
          </a>
        </p>
      </FormResult>
    )
  }
  return (
    <form ref={f.formRef} action={f.formAction} onSubmit={f.onSubmit} onInput={f.onInput} onChange={f.onInput} noValidate className="flex flex-col gap-md" aria-label="Introduction request">
      <FormProblem state={f.state} />
      <div className="grid gap-md md:grid-cols-2">
        <TextField label="Your name" name="name" autoComplete="name" required defaultValue={f.value('name')} error={f.error('name')} />
        <TextField label="Email" name="email" type="email" autoComplete="email" required help="To confirm a time." defaultValue={f.value('email')} error={f.error('email')} />
        <TextField
          label="Phone"
          name="phone"
          type="tel"
          autoComplete="tel"
          required
          help="Only about your visit."
          defaultValue={f.value('phone')}
          error={f.error('phone')}
        />
        <AddressField initial={f.value('address')} error={f.error('address')} />
        <TextField
          label="Your dog's name and breed"
          name="dogsText"
          required
          help={maxDogs > 1 ? 'Two dogs? Name both.' : undefined}
          defaultValue={f.value('dogsText')}
          error={f.error('dogsText')}
        />
        <Select
          label="When suits you best"
          name="preferredTimes"
          required
          placeholder="Choose one"
          defaultValue={f.value('preferredTimes')}
          error={f.error('preferredTimes')}
          options={MEET_TIMES.map((t) => ({ value: t, label: t }))}
        />
      </div>
      <Honeypot />
      <div className="flex flex-col items-start gap-sm">
        <Button type="submit" variant="primary" size="lg" loading={f.pending}>
          Request my introduction
        </Button>
        <p className="text-small text-secondary">Complimentary. No card needed.</p>
      </div>
    </form>
  )
}
