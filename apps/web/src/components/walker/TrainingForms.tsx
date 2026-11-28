'use client'

import { useActionState } from 'react'
import { Banner, Button, Card, RadioGroup, buttonClasses } from '@opc/ui'
import { markModuleReadAction, submitQuizAction } from '@/server/walkerActions'
import type { FormState, QuizState } from '@/lib/walkerForms'
import { keepValues } from './keepValues'

const emptyForm: FormState = {}
const emptyQuiz: QuizState = {}

/** End of a module: mark it read and go to the next one (or the quiz). */
export function ModuleDoneButton({ module, label }: { module: string; label: string }) {
  const [state, action, pending] = useActionState(markModuleReadAction, emptyForm)
  return (
    <form action={action} className="flex flex-col gap-sm">
      {state.message ? <Banner tone="error">{state.message}</Banner> : null}
      <input type="hidden" name="module" value={module} />
      <Button type="submit" size="lg" loading={pending} className="self-start">
        {label}
      </Button>
    </form>
  )
}

export type QuizView = { id: string; prompt: string; options: string[] }[]

/** W-13 quiz. The server grades it; the page never sees the answers. */
export function QuizForm({ questions, passPct }: { questions: QuizView; passPct: number }) {
  const [state, action, pending] = useActionState(submitQuizAction, emptyQuiz)
  if (state.passed)
    return (
      <div className="flex flex-col gap-md" aria-live="polite">
        <Banner tone="success" title="You passed">
          {state.message}
        </Banner>
        <a href="/walker/board" className={buttonClasses('primary', 'lg')}>
          Go to the open board
        </a>
      </div>
    )
  const wrong = new Set(state.wrong ?? [])
  return (
    <form action={action} onSubmit={keepValues(action)} className="flex flex-col gap-lg" noValidate>
      <p className="text-body text-secondary">
        {questions.length} questions. You need {passPct}% to pass.
      </p>
      {state.message ? (
        <div aria-live="polite">
          <Banner tone={state.retakeAt ? 'info' : 'error'}>{state.message}</Banner>
        </div>
      ) : null}
      <ol className="flex flex-col gap-md">
        {questions.map((q, n) => (
          <Card as="li" key={q.id}>
            <RadioGroup
              legend={`${n + 1}. ${q.prompt}`}
              name={q.id}
              options={q.options.map((o, i) => ({ value: String(i), label: o }))}
              required
              error={state.errors?.[q.id] ?? (wrong.has(q.id) ? 'Not quite. Look at this one again.' : undefined)}
            />
          </Card>
        ))}
      </ol>
      <Button type="submit" size="lg" loading={pending} className="self-start">
        Submit my answers
      </Button>
    </form>
  )
}
