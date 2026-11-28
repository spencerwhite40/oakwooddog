import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Badge, Card, EmptyState, buttonClasses, linkClasses } from '@opc/ui'
import { env, has } from '@/lib/env'
import { devOutbox } from '@/lib/mail'
import { EMAIL_KINDS, renderEmail, SAMPLE_DATA, type EmailKind } from '@/emails'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Dev mail', robots: { index: false } }

/**
 * The dev outbox: every email the app sent without a Resend key, newest first, plus a preview of each template
 * with sample data. Never available in production.
 */
export default async function DevMail({ searchParams }: { searchParams: Promise<{ preview?: string }> }) {
  if (env().APP_ENV === 'production') notFound()
  const { preview } = await searchParams
  const kind = EMAIL_KINDS.includes(preview as EmailKind) ? (preview as EmailKind) : null
  const sample = kind ? await renderEmail(kind, SAMPLE_DATA[kind] as never) : null
  const mails = [...devOutbox()].reverse()
  return (
    <main className="mx-auto flex max-w-content flex-col gap-lg bg-page p-lg">
      <h1 className="font-serif text-title">Dev mail</h1>
      <p className="text-body text-secondary">
        {has.mail() ? 'RESEND_API_KEY is set, so mail goes to Resend and this list stays empty.' : 'No RESEND_API_KEY is set, so mail stays here. This list resets when the server restarts.'}
      </p>
      <section aria-labelledby="templates" className="flex flex-col gap-sm">
        <h2 id="templates" className="text-heading">
          Template previews
        </h2>
        <ul className="flex flex-wrap gap-sm">
          {EMAIL_KINDS.map((k) => (
            <li key={k}>
              <a href={`/dev/mail?preview=${k}`} className={buttonClasses(k === kind ? 'primary' : 'secondary')} aria-current={k === kind ? 'true' : undefined}>
                {k}
              </a>
            </li>
          ))}
        </ul>
        {sample ? <MailView subject={sample.subject} to="sample@example.test" html={sample.html} text={sample.text} /> : null}
      </section>
      <section aria-labelledby="sent" className="flex flex-col gap-sm">
        <h2 id="sent" className="text-heading">
          Sent ({mails.length})
        </h2>
        {mails.length === 0 ? <EmptyState title="Nothing sent yet." body="Mail the app sends shows up here." /> : null}
        {mails.map((m) => (
          <MailView key={m.id} subject={m.subject} to={[m.to].flat().join(', ')} at={m.at} tag={m.tag} html={m.html} text={m.text} />
        ))}
      </section>
      <a href="/dev/mail" className={linkClasses()}>
        Refresh
      </a>
    </main>
  )
}

function MailView(m: { subject: string; to: string; at?: string; tag?: string; html?: string; text: string }) {
  return (
    <Card as="article" className="flex flex-col gap-sm">
      <h3 className="text-heading">{m.subject}</h3>
      <p className="flex flex-wrap items-center gap-sm text-small text-secondary">
        To {m.to}
        {m.at ? <span>{new Date(m.at).toLocaleString('en-US', { timeZone: 'America/New_York' })}</span> : null}
        {m.tag ? <Badge>{m.tag}</Badge> : null}
      </p>
      {m.html ? <iframe title={`HTML version of ${m.subject}`} srcDoc={m.html} sandbox="" className="h-screen w-full rounded-control border border-default bg-surface" /> : null}
      <details>
        <summary className="min-h-tap cursor-pointer text-button">Plain text</summary>
        <pre className="whitespace-pre-wrap text-small">{m.text}</pre>
      </details>
    </Card>
  )
}
