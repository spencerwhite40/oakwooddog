'use client'

import { useActionState } from 'react'
import { Banner, Button, TextField } from '@opc/ui'
import { acceptInviteAction, type InviteFormState } from '@/server/inviteActions'

const empty: InviteFormState = {}

/** A-13. A signed-in invitee only confirms; anyone else names themselves and, with Supabase Auth, sets a password. */
export function InviteForm({ token, email, signedIn, needsPassword, cta }: { token: string; email: string; signedIn: boolean; needsPassword: boolean; cta: string }) {
  const [state, action, pending] = useActionState(acceptInviteAction, empty)
  return (
    <form action={action} className="flex flex-col gap-md" noValidate>
      {state.message ? <Banner tone="error">{state.message}</Banner> : null}
      <input type="hidden" name="token" value={token} />
      {signedIn ? null : (
        <>
          <TextField label="Email" name="email-shown" type="email" value={email} readOnly help="The invite is for this address." />
          <div className="grid gap-md sm:grid-cols-2">
            <TextField label="First name" name="firstName" autoComplete="given-name" required defaultValue={state.values?.firstName} error={state.errors?.firstName} />
            <TextField label="Last name" name="lastName" autoComplete="family-name" required defaultValue={state.values?.lastName} error={state.errors?.lastName} />
          </div>
          {needsPassword ? (
            <TextField label="Password" name="password" type="password" autoComplete="new-password" required help="At least 12 characters." error={state.errors?.password} />
          ) : null}
        </>
      )}
      <Button type="submit" size="lg" fullWidth loading={pending}>
        {cta}
      </Button>
    </form>
  )
}
