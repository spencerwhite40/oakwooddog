'use client'

import { useActionState } from 'react'
import { Banner, Button, Checkbox, TextField } from '@opc/ui'
import { signAgreementAction } from '@/server/walkerActions'
import type { FormState } from '@/lib/walkerForms'
import { keepValues } from './keepValues'

const empty: FormState = {}

/** A-10 / WP-3.4: sign by typing your name. The server stores the version, the time, the name and the IP. */
export function AgreementForm({ version, defaultName }: { version: number; defaultName: string }) {
  const [state, action, pending] = useActionState(signAgreementAction, empty)
  return (
    <form action={action} onSubmit={keepValues(action)} className="flex flex-col gap-md" noValidate>
      {state.message ? <Banner tone="error">{state.message}</Banner> : null}
      <input type="hidden" name="version" value={version} />
      <Checkbox name="agree" label={`I have read version ${version} of the walker agreement and agree to it`} error={state.errors?.agree} required />
      <TextField
        label="Your full name"
        name="name"
        autoComplete="name"
        help="Typing your name is your signature."
        defaultValue={defaultName}
        error={state.errors?.name}
        required
      />
      <Button type="submit" size="lg" loading={pending} className="self-start">
        Sign the agreement
      </Button>
    </form>
  )
}
