'use client'

import { startTransition, useActionState, type FormEvent, type ReactNode } from 'react'
import { Banner, Card } from '@opc/ui'
import type { FormState } from '@/server/publicForms'

type Action = (prev: FormState, fd: FormData) => Promise<FormState>

export const IDLE: FormState = { status: 'idle' }

/**
 * Wires a public form to its server action. With JavaScript the submit is sent without React's
 * automatic form reset, so typed answers stay put on an error. Without JavaScript the action still
 * posts, and the returned values refill the fields (I2: forms never lose input on error).
 */
export function usePublicForm(action: Action, initial: FormState = IDLE) {
  const [state, formAction, pending] = useActionState(action, initial)
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    startTransition(() => formAction(fd))
  }
  const value = (k: string, fallback = '') => (state.status === 'error' ? (state.values[k] ?? fallback) : fallback)
  const error = (k: string) => (state.status === 'error' ? state.fields[k] : undefined)
  return { state, formAction, onSubmit, pending, value, error }
}

/** Hidden field bots fill in. People never see or reach it. */
export function Honeypot() {
  return (
    <div aria-hidden="true" className="sr-only">
      <label>
        Leave this empty
        <input type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
      </label>
    </div>
  )
}

/** The form-level problem line, shown above the fields. */
export function FormProblem({ state }: { state: FormState }) {
  if (state.status !== 'error') return null
  return <Banner tone="error" title={state.message} />
}

/** What the person sees after sending. */
export function FormResult({ state, children }: { state: FormState; children?: ReactNode }) {
  if (state.status !== 'done') return null
  return (
    <Card className="flex flex-col gap-sm" data-testid="form-result">
      <h2 className="font-serif text-title" tabIndex={-1}>
        {state.title}
      </h2>
      <p className="max-w-prose text-body">{state.body}</p>
      {children}
    </Card>
  )
}
