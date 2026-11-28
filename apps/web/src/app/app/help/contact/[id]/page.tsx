import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Badge, Card, cx } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { walkWhen } from '@/lib/format'
import { loadMyTicket } from '@/server/support'
import { OWNER_STATUS_LABEL, topicLabel } from '@/server/adminSupportTopics'
import { ReplyForm } from '../ReplyForm'

export const metadata: Metadata = { title: 'Your message', robots: { index: false } }

/** O-17 ticket thread. Row-level security returns only the owner's own ticket, and never internal notes. */
export default async function MyTicketPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireRole('owner')
  const { id } = await params
  const t = await loadMyTicket(s.userId, id)
  if (!t) notFound()
  return (
    <>
      <div className="flex flex-col gap-xs">
        <a href="/app/help/contact" className="text-small underline underline-offset-4">
          Back to your messages
        </a>
        <h1 className="font-serif text-title">{t.subject}</h1>
        <p className="flex flex-wrap items-center gap-sm text-small text-secondary">
          <Badge tone={t.status === 'waiting' ? 'accent' : t.status === 'resolved' ? 'neutral' : 'warning'}>{OWNER_STATUS_LABEL[t.status] ?? t.status}</Badge>
          <span>{topicLabel(t.topic)}</span>
          <span>Reference {t.ref}</span>
        </p>
      </div>
      <ol className="flex flex-col gap-md" aria-label="Messages">
        {t.messages.map((m) => (
          <li key={m.id}>
            <Card as="article" className={cx('flex flex-col gap-xs', m.sender === 'admin' && 'bg-accent-tint')}>
              <p className="text-small text-secondary">
                <span className="font-bold text-primary">{m.sender === 'admin' ? 'Oakwood Pet Care' : 'You'}</span> {walkWhen(m.createdAt)}
              </p>
              <p className="whitespace-pre-wrap text-body">{m.body}</p>
              {m.photos?.length ? (
                <p className="text-small text-secondary">
                  {m.photos.length} photo{m.photos.length === 1 ? '' : 's'} attached
                </p>
              ) : null}
            </Card>
          </li>
        ))}
      </ol>
      <Card as="section" aria-labelledby="reply-h" className="flex flex-col gap-md">
        <h2 id="reply-h" className="text-heading">
          {t.status === 'resolved' ? 'Need more help? Reply to reopen' : 'Reply'}
        </h2>
        <ReplyForm ticketId={t.id} />
      </Card>
    </>
  )
}
