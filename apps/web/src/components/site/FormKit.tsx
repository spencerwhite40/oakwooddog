'use client'

import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Banner } from '@opc/ui'
import type { FormState } from '@/server/publicForms'

type Action = (prev: FormState, fd: FormData) => Promise<FormState>

export const IDLE: FormState = { status: 'idle' }

/**
 * Wires a public form to its server action. With JavaScript the submit is sent without React's
 * automatic form reset, so typed answers stay put on an error. Without JavaScript the action still
 * posts, and the returned values refill the fields (I2: forms never lose input on error).
 *
 * After an error, focus moves to the first field that needs attention, and each field's message clears
 * as soon as the person edits that field, so a corrected answer never still looks wrong.
 */
export function usePublicForm(action: Action, initial: FormState = IDLE) {
  const [state, formAction, pending] = useActionState(action, initial)
  const [edited, setEdited] = useState<ReadonlySet<string>>(() => new Set())
  const formRef = useRef<HTMLFormElement>(null)
  useEffect(() => {
    setEdited(new Set())
    if (state.status !== 'error') return
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [state])
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    startTransition(() => formAction(fd))
  }
  const onInput = (e: FormEvent<HTMLFormElement>) => {
    const name = (e.target as HTMLInputElement).name
    if (name && state.status === 'error' && !edited.has(name)) setEdited((prev) => new Set(prev).add(name))
  }
  const value = (k: string, fallback = '') => (state.status === 'error' ? (state.values[k] ?? fallback) : fallback)
  const error = (k: string) => (state.status === 'error' && !edited.has(k) ? state.fields[k] : undefined)
  return { state, formAction, onSubmit, onInput, formRef, pending, value, error }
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

/** What the person sees after sending: it takes the form's place in its card, and focus moves to it. */
export function FormResult({ state, children }: { state: FormState; children?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null)
  const done = state.status === 'done'
  useEffect(() => {
    if (!done) return
    ref.current?.focus({ preventScroll: true })
    ref.current?.scrollIntoView({ block: 'center' })
  }, [done])
  if (state.status !== 'done') return null
  return (
    <div className="flex flex-col gap-md" data-testid="form-result" role="status">
      <span aria-hidden="true" className="block h-px w-xl bg-accent" />
      <h2 ref={ref} className="font-serif text-heading font-normal outline-none md:text-title" tabIndex={-1}>
        {state.title}
      </h2>
      <p className="max-w-prose text-body text-secondary">{state.body}</p>
      {children}
    </div>
  )
}
