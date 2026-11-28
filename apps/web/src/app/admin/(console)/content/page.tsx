import type { Metadata } from 'next'
import { Banner, Card } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { quizQuestions, trainingModules, TRAINING_CONTENT_VERSION } from '@/content/training'
import { FAQ_GROUPS, faqs } from '@/content/faq'

export const metadata: Metadata = { title: 'Content and training', robots: { index: false } }

/**
 * D-18 content and training, read only. The training modules, quiz and FAQ live in code (src/content), so a
 * change ships with a code review; this page shows exactly what walkers and visitors see today (docs/decisions.md).
 */
export default async function ContentAdmin() {
  await requireAdmin()
  const cfg = await getConfig()
  const modules = trainingModules(cfg)
  const questions = quizQuestions(cfg)
  const faq = faqs(cfg)
  return (
    <>
      <div className="flex flex-col gap-xs">
        <h1 className="font-serif text-title">Content and training</h1>
        <p className="text-body text-secondary">
          Training version {cfg.training.version} (content version {TRAINING_CONTENT_VERSION}). Pass mark {cfg.training.passPct}%.
        </p>
      </div>
      <Banner tone="info" title="Read only">
        This content lives in the app code, so changes go through a developer. Raising the training version in Pricing and settings asks every walker to retake the quiz.
      </Banner>

      <section aria-labelledby="modules" className="flex flex-col gap-md">
        <h2 id="modules" className="text-heading">
          Training modules ({modules.length})
        </h2>
        {modules.map((m, i) => (
          <Card key={m.key} as="article" aria-labelledby={`m-${m.key}`} className="flex flex-col gap-sm">
            <h3 id={`m-${m.key}`} className="text-heading">
              {i + 1}. {m.title}
            </h3>
            <p className="text-body text-secondary">{m.summary}</p>
            <details>
              <summary className="min-h-tap cursor-pointer text-label">Show the module</summary>
              <div className="flex flex-col gap-md pt-sm">
                {m.sections.map((sec) => (
                  <div key={sec.heading} className="flex flex-col gap-xs">
                    <h4 className="text-body font-bold">{sec.heading}</h4>
                    {sec.body.map((p) => (
                      <p key={p} className="text-body">
                        {p}
                      </p>
                    ))}
                  </div>
                ))}
              </div>
            </details>
          </Card>
        ))}
      </section>

      <section aria-labelledby="quiz" className="flex flex-col gap-md">
        <h2 id="quiz" className="text-heading">
          Quiz questions ({questions.length})
        </h2>
        <ol className="flex flex-col gap-md">
          {questions.map((q, i) => (
            <li key={q.id}>
              <Card className="flex flex-col gap-xs">
                <p className="text-body font-bold">
                  {i + 1}. {q.prompt}
                </p>
                <p className="text-small text-secondary">Module: {modules.find((m) => m.key === q.module)?.title ?? q.module}</p>
                <ul className="flex flex-col gap-xs text-body">
                  {q.options.map((o, j) => (
                    <li key={o} className={j === q.answer ? 'font-bold' : undefined}>
                      {j === q.answer ? 'Correct: ' : ''}
                      {o}
                    </li>
                  ))}
                </ul>
              </Card>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="faq" className="flex flex-col gap-md">
        <h2 id="faq" className="text-heading">
          FAQ ({faq.length})
        </h2>
        {FAQ_GROUPS.map((g) => {
          const items = faq.filter((f) => f.group === g.id)
          if (!items.length) return null
          return (
            <Card key={g.id} as="section" aria-labelledby={`faq-${g.id}`} className="flex flex-col gap-sm">
              <h3 id={`faq-${g.id}`} className="text-heading">
                {g.label}
              </h3>
              <dl className="flex flex-col gap-sm">
                {items.map((f) => (
                  <div key={f.id} className="flex flex-col gap-xs">
                    <dt className="text-body font-bold">{f.q}</dt>
                    <dd className="text-body">{f.a}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          )
        })}
      </section>
    </>
  )
}
