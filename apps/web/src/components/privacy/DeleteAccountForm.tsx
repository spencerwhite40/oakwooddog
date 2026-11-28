'use client'

import { useActionState } from 'react'
import { Banner, Button, TextArea, TextField } from '@opc/ui'
import { closeInitial } from '@/lib/privacyForms'
import { closeAccountAction } from '@/server/privacyActions'

/**
 * P-18 the confirm step. The typed word and the recent sign-in are checked again on the server; this form only
 * shows the result. Errors sit on the field they belong to.
 */
export function DeleteAccountForm({ word }: { word: string }) {
  const [state, action, pending] = useActionState(closeAccountAction, closeInitial)
  return (
    <form action={action} className="flex flex-col gap-md" noValidate>
      {state.field === 'form' && state.message ? (
        <Banner tone="error" title="Your account is still open">
          {state.message}
        </Banner>
      ) : null}
      <TextArea label="Why are you leaving? (optional)" name="reason" maxLength={500} rows={3} help="This helps us do better. Only the Oakwood team reads it." />
      <TextField
        label={`Type ${word} to confirm`}
        name="confirm"
        required
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        error={state.field === 'confirm' ? state.message : undefined}
      />
      <Button type="submit" variant="danger" loading={pending}>
        Delete my account
      </Button>
    </form>
  )
}
