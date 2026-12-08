'use client'

import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Banner, Button, Card, ProgressBar, Stepper } from '@opc/ui'
import { INTAKE_FLOW, INTAKE_STEPS, INTAKE_STEP_COUNT } from '@opc/core/schemas'
import type { IntakeData } from '@/server/intake'
import {
  AgreementsStep,
  BehaviorStep,
  HealthStep,
  HouseholdStep,
  PetsStep,
  WalksStep,
  areaNotice,
  type StepOk,
  type StepProps,
} from './steps'

const STEP_VIEWS: Record<number, (p: StepProps) => ReactNode> = {
  1: HouseholdStep,
  2: PetsStep,
  4: HealthStep,
  5: BehaviorStep,
  6: WalksStep,
  8: AgreementsStep,
}

const INTROS: Record<number, string> = {
  1: 'Who you are, where you live, and who to call in an emergency.',
  2: 'The basics for each dog.',
  4: 'Vet, vaccines, medications and emergency care.',
  5: 'How your dog acts around people, kids and other dogs.',
  6: 'Feeding, potty and the little things that make the day go well.',
  8: 'Last step. Then you can book.',
}

/**
 * A-05 owner intake wizard (WP-2.3): stepper on the left on desktop, a progress bar on top on phones,
 * one card per step and a sticky Back and Next bar. Each Next saves the step on the server; leaving and
 * coming back resumes at the first open step.
 */
export function IntakeWizard({ data, revealHours }: { data: IntakeData; revealHours: number }) {
  const router = useRouter()
  const flow: readonly number[] = INTAKE_FLOW
  const [current, setCurrent] = useState(data.progress.completedAt || !flow.includes(data.progress.step) ? 1 : data.progress.step)
  const pos = flow.indexOf(current)
  const [busy, setBusy] = useState(false)
  const [advancing, startTransition] = useTransition()
  const [notice, setNotice] = useState<{ tone: 'success' | 'info' | 'warning'; title?: string; text: string } | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const first = useRef(true)
  const completed = data.progress.completed.filter((n) => flow.includes(n))
  const meta = INTAKE_STEPS.find((x) => x.n === current)!
  const View = STEP_VIEWS[current]!

  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    heading.current?.focus()
    window.scrollTo({ top: 0 })
  }, [current])

  function onDone(r: StepOk) {
    setNotice(current === 1 ? areaNotice(r.area) : null)
    if (pos === flow.length - 1) {
      if (r.progress.completedAt) {
        router.push('/app/book?welcome=1')
        return
      }
      setNotice({ tone: 'warning', text: 'A few steps still need answers. Go to each step without a check mark.' })
    }
    const next = pos === flow.length - 1 ? (flow.includes(r.progress.step) ? r.progress.step : flow[0]!) : flow[pos + 1]!
    // Move on only together with the fresh data: the next step reads what this one just saved (the dogs added on
    // step 2 are the ones step 3 asks about), so showing it before the refresh lands would show it empty.
    startTransition(() => {
      router.refresh()
      setCurrent(next)
    })
  }

  const formId = `intake-step-${current}`
  return (
    <div className="flex flex-col gap-lg md:flex-row md:items-start">
      <aside className="hidden md:block md:w-1/4 md:shrink-0">
        <Stepper
          orientation="vertical"
          label="Profile steps"
          current={pos}
          steps={flow.map((n) => INTAKE_STEPS.find((x) => x.n === n)!).map((s) => ({ label: s.label, description: completed.includes(s.n) ? 'Done' : undefined }))}
        />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col gap-md">
        <div className="md:hidden">
          <ProgressBar value={completed.length} max={INTAKE_STEP_COUNT} label="Your profile" valueText={`${completed.length} of ${INTAKE_STEP_COUNT} done`} />
        </div>
        {notice ? <Banner tone={notice.tone} title={notice.title}>{notice.text}</Banner> : null}
        <Card as="section" padding="lg" aria-labelledby="step-title" className="flex flex-col gap-md">
          <div className="flex flex-col gap-xs">
            <p className="text-label text-secondary">
              Step {pos + 1} of {INTAKE_STEP_COUNT}
              {completed.includes(current) ? ', saved' : ''}
            </p>
            <h2 id="step-title" ref={heading} tabIndex={-1} className="font-serif text-title outline-none">
              {meta.label}
            </h2>
            <p className="text-body text-secondary">{INTROS[current]}</p>
          </div>
          <View key={`${current}:${data.dogs.map((d) => d.id).join(',')}`} data={data} formId={formId} onDone={onDone} setBusy={setBusy} revealHours={revealHours} />
        </Card>
        <div className="sticky bottom-0 z-20 -mx-md flex items-center justify-between gap-md border-t border-default bg-surface px-md py-sm md:mx-0 md:rounded-card md:border">
          <Button variant="secondary" disabled={pos === 0 || busy || advancing} onClick={() => setCurrent(flow[pos - 1]!)}>
            Back
          </Button>
          <Button type="submit" form={formId} loading={busy || advancing} loadingLabel="Saving">
            {pos === flow.length - 1 ? 'Finish and book' : 'Save and continue'}
          </Button>
        </div>
      </div>
    </div>
  )
}
