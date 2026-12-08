import { Stepper } from '@opc/ui'
import { clock } from './words'

export type StepView = { key: 'arrived' | 'walking' | 'halfway' | 'home'; label: string; at: string | null }

/**
 * G-06 status tracker: Arrived, Walking, Halfway, Heading home, with the current one marked and the time each
 * was reached. Before arrival a plain status line shows instead (Confirmed or Booked).
 */
export function WalkSteps({ steps, current, state }: { steps: StepView[]; current: StepView['key'] | null; state: string }) {
  if (!current) {
    return <p className="text-body font-bold">{state === 'claimed' ? 'Confirmed. We will let you know the moment your walker arrives.' : state === 'open' ? 'Booked. We will confirm it with you shortly.' : 'Not started yet.'}</p>
  }
  const idx = steps.findIndex((s) => s.key === current)
  // A finished walk shows every step done.
  const done = state === 'complete'
  return (
    <Stepper
      label="Walk progress"
      current={done ? steps.length : idx}
      steps={steps.map((s) => ({ label: s.label, description: s.at ? clock(s.at) : undefined }))}
    />
  )
}
