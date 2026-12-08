'use client'

import { Button, TextArea, TextField } from '@opc/ui'
import { walkerInterestAction } from '@/server/actions'
import { FormProblem, FormResult, Honeypot, usePublicForm } from './FormKit'

/** WP-1.5: walker interest. Non-residents are stored and flagged, never turned away. */
export function WalkerInterestForm() {
  const f = usePublicForm(walkerInterestAction)
  if (f.state.status === 'done') return <FormResult state={f.state} />
  return (
    <form ref={f.formRef} action={f.formAction} onSubmit={f.onSubmit} onInput={f.onInput} onChange={f.onInput} noValidate className="flex flex-col gap-md" aria-label="Walker interest">
      <FormProblem state={f.state} />
      <div className="grid gap-md md:grid-cols-2">
        <TextField label="Your name" name="name" autoComplete="name" required defaultValue={f.value('name')} error={f.error('name')} />
        <TextField label="Email" name="email" type="email" autoComplete="email" required defaultValue={f.value('email')} error={f.error('email')} />
        <TextField label="Phone" name="phone" type="tel" autoComplete="tel" required defaultValue={f.value('phone')} error={f.error('phone')} />
        <TextField
          label="Home address"
          name="address"
          autoComplete="street-address"
          required
          help="Walkers live in Oakwood. We use this to confirm it."
          defaultValue={f.value('address')}
          error={f.error('address')}
        />
      </div>
      <TextArea
        label="Anything else"
        name="notes"
        help="Optional. When you are usually free, and your experience with dogs."
        defaultValue={f.value('notes')}
        error={f.error('notes')}
      />
      <Honeypot />
      <div>
        <Button type="submit" variant="primary" loading={f.pending}>
          Apply now
        </Button>
      </div>
    </form>
  )
}
