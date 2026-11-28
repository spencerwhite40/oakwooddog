'use client'

import { Button, Select, TextField } from '@opc/ui'
import { meetGreetAction } from '@/server/actions'
import { FormProblem, FormResult, Honeypot, usePublicForm } from './FormKit'

/** One tap instead of a typed answer; we confirm the exact time by email. */
export const MEET_TIMES = ['Weekday mornings', 'Weekday afternoons', 'Weekday evenings', 'Weekends', 'Any time works'] as const

/**
 * WP-1.4 / G-21: free meet-and-greet request. No account needed. Six short fields, as the skeleton's
 * G-21 allows (name, email, phone, dog, preferred time) plus the address for the service-area answer.
 * The dog count is confirmed at the visit, so the form does not ask for it.
 */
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
    <form action={f.formAction} onSubmit={f.onSubmit} noValidate className="flex flex-col gap-md" aria-label="Meet and greet request">
      <FormProblem state={f.state} />
      <div className="grid gap-md md:grid-cols-2">
        <TextField label="Your name" name="name" autoComplete="name" required defaultValue={f.value('name')} error={f.error('name')} />
        <TextField label="Email" name="email" type="email" autoComplete="email" required help="We send your time here." defaultValue={f.value('email')} error={f.error('email')} />
        <TextField
          label="Phone"
          name="phone"
          type="tel"
          autoComplete="tel"
          required
          help="We only call about your meet and greet."
          defaultValue={f.value('phone')}
          error={f.error('phone')}
        />
        <TextField
          label="Street address"
          name="address"
          autoComplete="street-address"
          required
          help="Where your dog lives. We confirm it is on our route."
          defaultValue={f.value('address')}
          error={f.error('address')}
        />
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
          Request my free meet and greet
        </Button>
        <p className="text-small text-secondary">Free. No account or card needed. You decide after the visit whether to book.</p>
      </div>
    </form>
  )
}
