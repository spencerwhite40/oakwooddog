import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { formatCents } from '@opc/core'
import { Badge, Card, cx } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { photoUrl } from '@/server/support'
import { loadTicket } from '@/server/adminSupportData'
import { TICKET_STATUS_LABEL, topicLabel } from '@/server/adminSupportTopics'
import { nyDate, nyDateTime } from '@/components/admin/DataTable'
import { TicketActions } from '@/components/admin/TicketActions'
import { formatPhone } from '@/lib/format'

export const metadata: Metadata = { title: 'Ticket', robots: { index: false } }

/** Stored as <ticket>/<time>-<n>-<name>; show the name. */
const fileName = (path: string) => (path.split('/').pop() ?? path).replace(/^\d+-\d+-/, '')

/** D-10 ticket thread with reply, internal notes, assign and close, and the customer's context. */
export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireAdmin()
  const { id } = await params
  const t = await loadTicket(s.userId, id)
  if (!t) notFound()
  // Signed links one at a time; none without storage keys.
  const links: Record<string, string | null> = {}
  for (const m of t.messages) for (const p of m.photos ?? []) links[p] = await photoUrl(p)

  return (
    <>
      <div className="flex flex-col gap-xs">
        <a href="/admin/support" className="text-small underline underline-offset-4">
          Back to support
        </a>
        <h1 className="font-serif text-title">{t.ticket.subject}</h1>
        <p className="flex flex-wrap items-center gap-sm text-body text-secondary">
          <span>{t.ticket.ref}</span>
          <Badge
            tone={
              t.ticket.status === 'resolved'
                ? 'neutral'
                : t.ticket.status === 'open'
                  ? 'accent'
                  : 'success'
            }
          >
            {TICKET_STATUS_LABEL[t.ticket.status] ?? t.ticket.status}
          </Badge>
          <span>{topicLabel(t.ticket.topic)}</span>
          <span>Opened {nyDateTime(t.ticket.createdAt)}</span>
        </p>
      </div>
      <div className="grid grid-cols-1 gap-lg lg:grid-cols-3">
        <div className="flex flex-col gap-md lg:col-span-2">
          <ol className="flex flex-col gap-md" aria-label="Messages">
            {t.messages.map((m) => (
              <li key={m.id}>
                <Card
                  as="article"
                  className={cx(
                    'flex flex-col gap-sm',
                    m.sender === 'internal_note' && 'bg-warning-tint',
                    m.sender === 'admin' && 'bg-accent-tint',
                  )}
                >
                  <p className="flex flex-wrap items-center gap-sm text-small text-secondary">
                    <span className="font-bold text-primary">{m.author}</span>
                    {m.sender === 'internal_note' ? (
                      <Badge tone="warning">Internal note</Badge>
                    ) : null}
                    {m.sender === 'admin' ? (
                      <span>{m.emailedAt ? 'Emailed' : 'Not emailed'}</span>
                    ) : null}
                    <span>{nyDateTime(m.createdAt)}</span>
                  </p>
                  <p className="whitespace-pre-wrap text-body">{m.body}</p>
                  {m.photos?.length ? (
                    <ul className="flex flex-wrap gap-sm text-small">
                      {m.photos.map((p) => (
                        <li key={p}>
                          {links[p] ? (
                            <a
                              href={links[p]!}
                              className="underline underline-offset-4"
                              target="_blank"
                              rel="noreferrer"
                            >
                              Photo {fileName(p)}
                            </a>
                          ) : (
                            <span className="text-secondary">
                              Photo {fileName(p)} (storage not set up here)
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </Card>
              </li>
            ))}
          </ol>
          <TicketActions
            ticketId={t.ticket.id}
            status={t.ticket.status}
            assignedId={t.ticket.assignedId}
            admins={t.admins}
            email={t.ticket.email}
          />
        </div>
        <aside aria-labelledby="ctx">
          <Card className="flex flex-col gap-sm">
            <h2 id="ctx" className="text-heading">
              Customer
            </h2>
            <p className="text-body">
              {t.ticket.from}
              <br />
              <a href={`mailto:${t.ticket.email}`} className="underline underline-offset-4">
                {t.ticket.email}
              </a>
              {t.context.phone ? (
                <>
                  <br />
                  <a href={`tel:${t.context.phone}`} className="underline underline-offset-4">
                    {formatPhone(t.context.phone)}
                  </a>
                </>
              ) : null}
            </p>
            {t.context.householdId ? (
              <a
                href={`/admin/customers/${t.context.householdId}`}
                className="text-small underline underline-offset-4"
              >
                Open household
              </a>
            ) : (
              <p className="text-small text-secondary">
                {t.ticket.userId
                  ? `A ${t.ticket.role ?? 'user'} account`
                  : 'No account. Sent from the public form.'}
              </p>
            )}
            {t.context.shift ? (
              <div className="flex flex-col gap-xs border-t border-default pt-sm">
                <h3 className="font-sans text-label uppercase text-secondary">The walk</h3>
                <p className="text-small">
                  {nyDateTime(t.context.shift.start)}, {t.context.shift.service}
                  <br />
                  Walker: {t.context.shift.walker ?? 'not claimed'}. State: {t.context.shift.state}.
                </p>
              </div>
            ) : null}
            {t.context.recentOrders.length ? (
              <div className="flex flex-col gap-xs border-t border-default pt-sm">
                <h3 className="font-sans text-label uppercase text-secondary">Recent orders</h3>
                <ul className="text-small">
                  {t.context.recentOrders.map((o) => (
                    <li key={o.id}>
                      {nyDate(o.createdAt)}: {formatCents(o.amountCents)}, {o.status}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Card>
        </aside>
      </div>
    </>
  )
}
