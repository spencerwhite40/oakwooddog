import { notFound } from 'next/navigation'
import { Card } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadTraining } from '@/lib/walkerTraining'
import { ModuleDoneButton } from '@/components/walker/TrainingForms'
import { PageHead } from '@/components/walker/WalkerParts'

export const metadata = { title: 'Training module' }

/** One W-13 reading page. Finishing it marks it read and moves to the next module. */
export default async function ModulePage({ params }: { params: Promise<{ module: string }> }) {
  const s = await requireRole('walker')
  const { module } = await params
  const cfg = await getConfig()
  const t = await loadTraining(s.userId, cfg)
  const i = t.modules.findIndex((m) => m.key === module)
  if (i < 0) notFound()
  const m = t.modules[i]!
  const last = i === t.modules.length - 1
  return (
    <>
      <p className="text-small text-secondary">
        <a href="/walker/training" className="underline underline-offset-4">
          Training
        </a>{' '}
        / Module {i + 1} of {t.modules.length}
      </p>
      <PageHead title={m.title} lead={m.summary} />
      <Card padding="lg" className="flex max-w-prose flex-col gap-lg">
        {m.sections.map((sec) => (
          <section key={sec.heading} className="flex flex-col gap-sm">
            <h2 className="text-heading">{sec.heading}</h2>
            {sec.body.map((p, k) => (
              <p key={k} className="text-body">
                {p}
              </p>
            ))}
          </section>
        ))}
      </Card>
      {m.read && t.passed ? null : <ModuleDoneButton module={m.key} label={last ? 'Done, go to the quiz' : 'Done, next module'} />}
    </>
  )
}
