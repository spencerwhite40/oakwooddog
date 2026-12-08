import type { Metadata } from 'next'
import { Badge, Banner, Card, type BadgeTone } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { loadGoLive, type CheckStatus } from '@/server/goLive'
import { STRIPE_EVENTS, stripeWebhookUrl } from '@/server/goLiveTests'
import { nyDateTime } from '@/components/admin/DataTable'
import { GoLiveTestButton } from '@/components/admin/GoLiveTestButton'

export const metadata: Metadata = { title: 'Go-live', robots: { index: false } }
export const dynamic = 'force-dynamic'

const STATUS: Record<CheckStatus, { tone: BadgeTone; word: string }> = {
  ok: { tone: 'success', word: 'Connected' },
  missing: { tone: 'danger', word: 'Missing' },
  warning: { tone: 'warning', word: 'Needs attention' },
  info: { tone: 'neutral', word: 'Optional' },
}

/**
 * Go-live: every outside service and launch step in one list, with what each unlocks, the exact Render
 * setting names, and a test button where one helps. Secrets are never shown. The full steps are in
 * docs/go-live-render.md.
 */
export default async function GoLivePage() {
  await requireAdmin()
  const g = await loadGoLive()
  return (
    <>
      <div className="flex flex-col gap-xs">
        <h1 className="font-serif text-title">Go-live</h1>
        <p className="text-body text-secondary">
          {g.ready} of {g.total} ready. Paste each setting in Render (your service, Environment), save, and the site restarts with it. Then come back
          here and press the test button.
        </p>
      </div>

      {g.blockers.length ? (
        <Banner tone="info" title="Before switching to production">
          <span className="block">Production will not start until these are fixed:</span>
          <ul className="mt-xs list-disc pl-lg">
            {g.blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </Banner>
      ) : (
        <Banner tone="success" title="Every required setting is in place">
          Production can start. Finish with the launch-day test list in the guide.
        </Banner>
      )}

      <ul className="flex flex-col gap-md" aria-label="Services">
        {g.checks.map((c) => (
          <li key={c.id}>
            <Card as="article" aria-labelledby={`check-${c.id}`} className="flex flex-col gap-sm">
              <div className="flex flex-wrap items-center justify-between gap-sm">
                <h2 id={`check-${c.id}`} className="font-sans text-body font-bold">
                  {c.title}
                  {c.required ? <span className="text-small font-normal text-secondary"> · required</span> : null}
                </h2>
                <Badge tone={STATUS[c.status].tone}>{STATUS[c.status].word}</Badge>
              </div>
              <p className="text-body">{c.now}</p>
              <p className="text-small text-secondary">{c.unlocks}</p>
              {c.vars.length ? (
                <p className="text-small">
                  Render settings:{' '}
                  {c.vars.map((v, i) => (
                    <span key={v}>
                      {i ? ', ' : ''}
                      <code className="rounded-control bg-page px-xs font-mono">{v}</code>
                    </span>
                  ))}
                </p>
              ) : null}
              {c.id === 'stripe' ? (
                <details className="text-small">
                  <summary className="min-h-tap cursor-pointer underline underline-offset-4">Webhook details for Stripe</summary>
                  <p className="mt-xs">
                    Endpoint URL: <code className="rounded-control bg-page px-xs font-mono">{stripeWebhookUrl()}</code>
                  </p>
                  <p className="mt-xs">Events: {STRIPE_EVENTS.join(', ')}.</p>
                </details>
              ) : null}
              {c.test ? <GoLiveTestButton kind={c.test} /> : null}
            </Card>
          </li>
        ))}
      </ul>

      <section aria-labelledby="jobs-heading" className="flex flex-col gap-sm">
        <h2 id="jobs-heading" className="text-heading">
          Scheduled job heartbeats
        </h2>
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-small">
            <thead>
              <tr className="border-b border-default">
                <th scope="col" className="p-sm">
                  Job
                </th>
                <th scope="col" className="p-sm">
                  Last run
                </th>
                <th scope="col" className="p-sm">
                  Result
                </th>
              </tr>
            </thead>
            <tbody>
              {g.jobs.map((j) => (
                <tr key={j.job} className="border-b border-default last:border-0">
                  <td className="p-sm">
                    <span className="block font-semibold">{j.words}</span>
                    <span className="text-secondary">{j.job}</span>
                  </td>
                  <td className="p-sm">{j.lastStartedAt ? nyDateTime(j.lastStartedAt.toISOString()) : 'Never'}</td>
                  <td className="p-sm">
                    {j.lastOk === null ? (
                      <Badge tone="neutral">Not yet</Badge>
                    ) : j.lastOk ? (
                      <Badge tone={j.stale ? 'warning' : 'success'}>{j.stale ? 'Late' : 'OK'}</Badge>
                    ) : (
                      <Badge tone="danger">Failed</Badge>
                    )}
                    {j.lastOk === false && j.lastError ? <span className="mt-xs block text-secondary">{j.lastError}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </section>
    </>
  )
}
