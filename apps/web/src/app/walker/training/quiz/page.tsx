import { Banner, buttonClasses } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { publicQuiz } from '@/content/training'
import { loadTraining } from '@/lib/walkerTraining'
import { clock } from '@/lib/walkerFormat'
import { QuizForm } from '@/components/walker/TrainingForms'
import { PageHead } from '@/components/walker/WalkerParts'

export const metadata = { title: 'Training quiz' }

/** W-13 quiz. Questions without answers go to the page; the server grades. */
export default async function QuizPage() {
  const s = await requireRole('walker')
  const cfg = await getConfig()
  const t = await loadTraining(s.userId, cfg)
  if (t.passed)
    return (
      <>
        <PageHead title="Training quiz" />
        <Banner tone="success">You already passed. The open board is unlocked.</Banner>
        <a href="/walker/board" className={buttonClasses('primary', 'lg')}>
          Go to the open board
        </a>
      </>
    )
  if (!t.allRead)
    return (
      <>
        <PageHead title="Training quiz" />
        <Banner tone="info">Read every module first. The quiz covers all of them.</Banner>
        <a href="/walker/training" className={buttonClasses('primary', 'lg')}>
          Back to the modules
        </a>
      </>
    )
  if (t.retakeAt)
    return (
      <>
        <PageHead title="Training quiz" />
        <Banner tone="info" title={`Last try: ${t.lastAttempt?.scorePct ?? 0}%`}>
          Take a short break and look over the modules. You can try again at {clock(t.retakeAt)}.
        </Banner>
        <a href="/walker/training" className={buttonClasses('secondary', 'lg')}>
          Review the modules
        </a>
      </>
    )
  return (
    <>
      <PageHead title="Training quiz" />
      <QuizForm questions={publicQuiz(cfg)} passPct={t.passPct} />
    </>
  )
}
