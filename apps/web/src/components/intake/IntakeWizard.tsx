'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Banner, Button, Card, ProgressBar, Stepper } from '@opc/ui'
import { INTAKE_STEPS, INTAKE_STEP_COUNT } from '@opc/core/schemas'
import type { IntakeData } from '@/server/intake'
import {
  AccessStep,
  AgreementsStep,
  BehaviorStep,
  HealthStep,
  HouseholdStep,
  PetsStep,
  PhotosStep,
  WalksStep,
  areaNotice,
  type StepOk,
  type StepProps,
} from './steps'

const STEP_VIEWS: Record<number, (p: StepProps) => ReactNode> = {
  1: HouseholdStep,
  2: PetsStep,
  3: PhotosStep,
  4: HealthStep,
  5: BehaviorStep,
  6: WalksStep,
  7: AccessStep,
  8: AgreementsStep,
}

const INTROS: Record<number, string> = {
  1: 'Who you are, where you live, and who to call in an emergency.',
  2: 'The basics for each dog. You can add more detail later.',
  3: 'Photos help your walker know your dog at a glance.',
  4: 'Vet, vaccines, medications and emergency care.',
  5: 'How your dog acts on a walk, so we match the right walker.',
  6: 'How you like walks to go.',
  7: 'How your walker gets in, and where things are.',
  8: 'The last step.',
}

/**
 * A-05 owner intake wizard (WP-2.3): stepper on the left on desktop, a progress bar on top on phones,
 * one card per step and a sticky Back and Next bar. Each Next saves the step on the server; leaving and
 * coming back resumes at the first open step.
 */
export function IntakeWizard({ data, revealHours }: { data: IntakeData; revealHours: number }) {
  const router = useRouter()
  const [current, setCurrent] = useState(data.progress.completedAt ? 1 : data.progress.step)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'success' | 'info' | 'warning'; text: string } | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const first = useRef(true)
  const completed = data.progress.completed
  const meta = INTAKE_STEPS[current - 1]!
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
    if (current === INTAKE_STEP_COUNT) {
      if (r.progress.completedAt) {
        router.push('/app?welcome=done')
        return
      }
      setNotice({ tone: 'warning', text: 'A few steps still need answers. Go to each step without a check mark.' })
      setCurrent(r.progress.step)
    } else setCurrent(current + 1)
    router.refresh()
  }

  const formId = `intake-step-${current}`
  return (
    <div className="flex flex-col gap-lg md:flex-row md:items-start">
      <aside className="hidden md:block md:w-1/4 md:shrink-0">
        <Stepper
          orientation="vertical"
          label="Profile steps"
          current={current - 1}
          steps={INTAKE_STEPS.map((s) => ({ label: s.label, description: completed.includes(s.n) ? 'Done' : undefined }))}
        />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col gap-md">
        <div className="md:hidden">
          <ProgressBar value={completed.length} max={INTAKE_STEP_COUNT} label={`Step ${current} of ${INTAKE_STEP_COUNT}: ${meta.label}`} valueText={`${completed.length} of ${INTAKE_STEP_COUNT} done`} />
        </div>
        {notice ? <Banner tone={notice.tone}>{notice.text}</Banner> : null}
        <Card as="section" padding="lg" aria-labelledby="step-title" className="flex flex-col gap-md">
          <div className="flex flex-col gap-xs">
            <p className="text-label text-secondary">
              Step {current} of {INTAKE_STEP_COUNT}
              {completed.includes(current) ? ', saved' : ''}
            </p>
            <h2 id="step-title" ref={heading} tabIndex={-1} className="font-serif text-title outline-none">
              {meta.label}
            </h2>
            <p className="text-body text-secondary">{INTROS[current]}</p>
          </div>
          <View key={`${current}`} data={data} formId={formId} onDone={onDone} setBusy={setBusy} revealHours={revealHours} />
        </Card>
        <div className="sticky bottom-0 z-20 -mx-md flex items-center justify-between gap-md border-t border-default bg-surface px-md py-sm md:mx-0 md:rounded-card md:border">
          <Button variant="secondary" disabled={current === 1 || busy} onClick={() => setCurrent(current - 1)}>
            Back
          </Button>
          <Button type="submit" form={formId} loading={busy} loadingLabel="Saving">
            {current === INTAKE_STEP_COUNT ? 'Finish' : 'Next'}
          </Button>
        </div>
      </div>
    </div>
  )
}
