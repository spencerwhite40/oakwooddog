import { CircleCheck, Lock } from 'lucide-react'
import { Badge, Banner, Card, Icon, ProgressBar, buttonClasses, cx } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadTraining } from '@/lib/walkerTraining'
import { clock, when } from '@/lib/walkerFormat'
import { PageHead } from '@/components/walker/WalkerParts'

export const metadata = { title: 'Training' }

/** W-13 training (WP-3.14): module list with progress, then the quiz. The board stays locked until it is passed. */
export default async function TrainingPage() {
  const s = await requireRole('walker')
  const cfg = await getConfig()
  const t = await loadTraining(s.userId, cfg)
  const read = t.modules.filter((m) => m.read).length
  const next = t.modules.find((m) => !m.read)
  return (
    <>
      <PageHead title="Training" lead={`${t.modules.length} short modules, then a quiz. You need ${t.passPct}% to pass.`} />
      {t.passed ? (
        <Banner tone="success" title="Passed">
          You passed {t.passedAt ? when(t.passedAt) : ''}. You can read the modules again any time.
        </Banner>
      ) : t.lastAttempt && !t.lastAttempt.passed ? (
        <Banner tone="info" title={`Last try: ${t.lastAttempt.scorePct}%`}>
          {t.retakeAt ? `You can take the quiz again at ${clock(t.retakeAt)}.` : 'You can take the quiz again now.'}
        </Banner>
      ) : null}
      <ProgressBar label="Modules read" value={read} max={t.modules.length} valueText={`${read} of ${t.modules.length}`} />
      <ol className="flex flex-col gap-sm">
        {t.modules.map((m, i) => (
          <Card as="li" key={m.key} padding="none">
            <a href={`/walker/training/${m.key}`} className="flex min-h-tap-lg items-center gap-md p-md hover:bg-accent-tint">
              <span className={cx('shrink-0', m.read ? 'text-success' : 'text-secondary')}>
                <Icon icon={CircleCheck} size="bar" label={m.read ? 'Read' : 'Not read yet'} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-body font-bold">
                  {i + 1}. {m.title}
                </span>
                <span className="text-small text-secondary">{m.summary}</span>
              </span>
              {m.key === next?.key ? <Badge tone="accent">Up next</Badge> : null}
            </a>
          </Card>
        ))}
      </ol>
      {t.passed ? null : t.allRead ? (
        <a href="/walker/training/quiz" className={cx(buttonClasses('primary', 'lg'), 'self-start')}>
          Take the quiz
        </a>
      ) : (
        <div className="flex flex-col gap-sm">
          <p className="flex items-center gap-xs text-small text-secondary">
            <Icon icon={Lock} />
            The quiz opens once you have read every module.
          </p>
          {next ? (
            <a href={`/walker/training/${next.key}`} className={cx(buttonClasses('primary', 'lg'), 'self-start')}>
              Start the next module
            </a>
          ) : null}
        </div>
      )}
    </>
  )
}
