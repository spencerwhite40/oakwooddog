'use client'

import { Button, Select, TextArea, TextField } from '@opc/ui'
import { meetGreetAction } from '@/server/actions'
import { FormProblem, FormResult, Honeypot, usePublicForm } from './FormKit'

/** WP-1.4 / G-21: free meet-and-greet request. No account needed. */
export function MeetGreetForm({ maxDogs }: { maxDogs: number }) {
  const f = usePublicForm(meetGreetAction)
  if (f.state.status === 'done') {
    return (
      <FormResult state={f.state}>
        <p>
          <a href="/pricing" className="text-body underline underline-offset-4">
            See prices while you wait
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
        <TextField label="Email" name="email" type="email" autoComplete="email" required defaultValue={f.value('email')} error={f.error('email')} />
        <TextField label="Phone" name="phone" type="tel" autoComplete="tel" required help="We only call about your meet and greet." defaultValue={f.value('phone')} error={f.error('phone')} />
        <TextField
          label="Street address"
          name="address"
          autoComplete="street-address"
          required
          help="Where your dog lives. We check it against our service area."
          defaultValue={f.value('address')}
          error={f.error('address')}
        />
      </div>
      <Select
        label="Number of dogs"
        name="dogCount"
        defaultValue={f.value('dogCount', '1')}
        error={f.error('dogCount')}
        options={Array.from({ length: maxDogs }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
        className="md:max-w-prose"
      />
      <TextArea
        label="About your dogs"
        name="dogsText"
        required
        help="Names, breeds, ages, and anything we should know."
        defaultValue={f.value('dogsText')}
        error={f.error('dogsText')}
      />
      <TextArea
        label="Days and times that work"
        name="preferredTimes"
        required
        rows={2}
        help="For example: weekday evenings after 5."
        defaultValue={f.value('preferredTimes')}
        error={f.error('preferredTimes')}
      />
      <Honeypot />
      <div>
        <Button type="submit" variant="primary" loading={f.pending}>
          Request a meet and greet
        </Button>
      </div>
    </form>
  )
}
