'use client'

import { useActionState, useState } from 'react'
import { Banner, Button, Checkbox, TextField } from '@opc/ui'
import {
  forgotAction,
  resendVerifyAction,
  resetAction,
  signInAction,
  signUpAction,
  type AuthFormState,
} from '@/server/authActions'

const empty: AuthFormState = {}

function Message({ state }: { state: AuthFormState }) {
  if (!state.message) return null
  return <Banner tone={state.ok ? 'success' : 'error'}>{state.message}</Banner>
}

/** A-02 and A-12. Remembers the email, never the password. */
export function SignInForm({ next, area, notice }: { next?: string; area?: 'admin'; notice?: string }) {
  const [state, action, pending] = useActionState(signInAction, empty)
  return (
    <form action={action} className="flex flex-col gap-md" noValidate>
      {notice ? <Banner tone="info">{notice}</Banner> : null}
      <Message state={state} />
      <input type="hidden" name="next" value={next ?? ''} />
      {area ? <input type="hidden" name="area" value={area} /> : null}
      <TextField label="Email" name="email" type="email" autoComplete="email" required defaultValue={state.values?.email} error={state.errors?.email} />
      <TextField label="Password" name="password" type="password" autoComplete="current-password" required error={state.errors?.password} />
      <Button type="submit" size="lg" fullWidth loading={pending}>
        Sign in
      </Button>
    </form>
  )
}

const RULES = [
  { test: (p: string) => p.length >= 12, label: 'At least 12 characters' },
  { test: (p: string) => /[a-zA-Z]/.test(p) && /\d/.test(p), label: 'Letters and at least one number' },
]

/** A-01. Password rules shown as you type. */
export function SignUpForm() {
  const [state, action, pending] = useActionState(signUpAction, empty)
  const [pw, setPw] = useState('')
  return (
    <form action={action} className="flex flex-col gap-md" noValidate>
      <Message state={state} />
      <div className="grid gap-md sm:grid-cols-2">
        <TextField label="First name" name="firstName" autoComplete="given-name" required defaultValue={state.values?.firstName} error={state.errors?.firstName} />
        <TextField label="Last name" name="lastName" autoComplete="family-name" required defaultValue={state.values?.lastName} error={state.errors?.lastName} />
      </div>
      <TextField label="Email" name="email" type="email" autoComplete="email" required defaultValue={state.values?.email} error={state.errors?.email} />
      <TextField label="Phone" name="phone" type="tel" autoComplete="tel" required defaultValue={state.values?.phone} error={state.errors?.phone} />
      <TextField
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        value={pw}
        onChange={(e) => setPw(e.target.value)}
        error={state.errors?.password}
      />
      <ul className="flex flex-col gap-xs text-small" aria-label="Password rules">
        {RULES.map((r) => (
          <li key={r.label} className={r.test(pw) ? 'text-success' : 'text-secondary'}>
            {r.test(pw) ? 'Done: ' : ''}
            {r.label}
          </li>
        ))}
      </ul>
      <Checkbox
        name="terms"
        required
        error={state.errors?.terms}
        label={
          <>
            I agree to the{' '}
            <a href="/terms" className="underline underline-offset-4" target="_blank">
              terms of service
            </a>{' '}
            and have read the{' '}
            <a href="/privacy" className="underline underline-offset-4" target="_blank">
              privacy policy
            </a>
            .
          </>
        }
      />
      <Button type="submit" size="lg" fullWidth loading={pending}>
        Create my account
      </Button>
    </form>
  )
}

export function ForgotForm() {
  const [state, action, pending] = useActionState(forgotAction, empty)
  return (
    <form action={action} className="flex flex-col gap-md" noValidate>
      <Message state={state} />
      {state.ok ? null : (
        <>
          <TextField label="Email" name="email" type="email" autoComplete="email" required defaultValue={state.values?.email} error={state.errors?.email} />
          <Button type="submit" size="lg" fullWidth loading={pending}>
            Send reset link
          </Button>
        </>
      )}
    </form>
  )
}

export function ResetForm() {
  const [state, action, pending] = useActionState(resetAction, empty)
  return (
    <form action={action} className="flex flex-col gap-md" noValidate>
      <Message state={state} />
      <TextField label="New password" name="password" type="password" autoComplete="new-password" required help="At least 12 characters" error={state.errors?.password} />
      <TextField label="Repeat the new password" name="confirm" type="password" autoComplete="new-password" required error={state.errors?.confirm} />
      <Button type="submit" size="lg" fullWidth loading={pending}>
        Save new password
      </Button>
    </form>
  )
}

export function ResendVerifyForm({ email }: { email?: string }) {
  const [state, action, pending] = useActionState(resendVerifyAction, empty)
  return (
    <form action={action} className="flex flex-col gap-md" noValidate>
      <Message state={state} />
      <TextField label="Email" name="email" type="email" autoComplete="email" required defaultValue={state.values?.email ?? email} error={state.errors?.email} />
      <Button type="submit" variant="secondary" fullWidth loading={pending}>
        Resend email
      </Button>
    </form>
  )
}
