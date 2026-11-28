import type { Metadata } from 'next'
import { Badge, EmptyState, cx, focusRing } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { withUser } from '@/lib/db'
import { shortDate, walkWhen } from '@/lib/format'
import { listMyTickets } from '@/server/support'
import { OWNER_STATUS_LABEL, SUPPORT_TOPICS } from '@/server/adminSupportTopics'
import { ContactForm } from './ContactForm'

export const metadata: Metadata = { title: 'Contact us', robots: { index: false } }

/** O-17 contact (WP-2.13): the message form, and the owner's open and past tickets. */
export default async function ContactPage({ searchParams }: { searchParams: Promise<{ topic?: string; walk?: string }> }) {
  const s = await requireRole('owner')
  const q = await searchParams
  // Walks from the last 30 days and the next week, for the walk selector. Row-level security limits them to this household.
  const walks = await withUser(s.userId, async (c) =>
    (
      await c.query(
        `select sh.id, sh.scheduled_start, sv.name as service
         from public.shifts sh join public.services sv on sv.id = sh.service_id
         where sh.scheduled_start between now() - interval '30 days' and now() + interval '7 days'
         order by sh.scheduled_start desc limit 30`,
      )
    ).rows.map((r) => ({ id: r.id as string, label: `${walkWhen(new Date(r.scheduled_start).toISOString())}, ${r.service}` })),
  )
  const tickets = await listMyTickets(s.userId)
  const open = tickets.filter((t) => t.status !== 'resolved')
  const closed = tickets.filter((t) => t.status === 'resolved')
  const topic = SUPPORT_TOPICS.includes(q.topic as never) ? q.topic! : 'booking'
  const walk = walks.some((w) => w.id === q.walk) ? q.walk! : ''

  return (
    <>
      <div className="flex flex-col gap-xs">
        <a href="/app/help" className="text-small underline underline-offset-4">
          Back to help
        </a>
        <h1 className="font-serif text-title">Contact us</h1>
      </div>
      <ContactForm walks={walks} initialTopic={topic} initialWalk={walk} />
      <section aria-labelledby="my-tickets" className="flex flex-col gap-sm">
        <h2 id="my-tickets" className="text-heading">
          Your messages
        </h2>
        {tickets.length === 0 ? <EmptyState title="No messages yet." body="Messages you send us show up here with our replies." /> : null}
        {[...open, ...closed].length ? (
          <ul className="flex flex-col rounded-card border border-default bg-surface">
            {[...open, ...closed].map((t) => (
              <li key={t.id} className="border-t border-default first:border-t-0">
                <a href={`/app/help/contact/${t.id}`} className={cx('flex min-h-tap flex-wrap items-center gap-sm px-md py-sm hover:bg-accent-tint', focusRing)}>
                  <span className="flex-1 text-body font-bold">{t.subject}</span>
                  <Badge tone={t.status === 'waiting' ? 'accent' : t.status === 'resolved' ? 'neutral' : 'warning'}>{OWNER_STATUS_LABEL[t.status] ?? t.status}</Badge>
                  <span className="text-small text-secondary">{shortDate(t.lastMessageAt)}</span>
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </>
  )
}
