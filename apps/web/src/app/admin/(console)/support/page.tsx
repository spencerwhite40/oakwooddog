import type { Metadata } from 'next'
import { Badge, Button, Select, TextField } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { listTickets } from '@/server/adminSupportData'
import { TICKET_STATUS_LABEL, TOPIC_OPTIONS, topicLabel } from '@/server/adminSupportTopics'
import { DataTable, nyDateTime } from '@/components/admin/DataTable'
import { replyDue, shortAge } from '@/components/admin/sla'

export const metadata: Metadata = { title: 'Support', robots: { index: false } }

/** D-10 support inbox (WP-2.13). Tickets waiting on us come first, oldest first, with the reply target. */
export default async function SupportInbox({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; topic?: string; assigned?: string; q?: string }>
}) {
  const s = await requireAdmin()
  const f = await searchParams
  const assigned = f.assigned === 'me' ? s.userId : f.assigned
  const cfg = await getConfig()
  const { rows, admins } = await listTickets(s.userId, {
    status: f.status,
    topic: f.topic,
    assigned,
    q: f.q,
  })
  const now = new Date()
  return (
    <>
      <h1 className="font-serif text-title">Support</h1>
      <form method="get" className="grid grid-cols-1 gap-md md:grid-cols-5 md:items-end">
        <Select
          id="f-status"
          name="status"
          label="Status"
          defaultValue={f.status ?? 'active'}
          options={[
            { value: 'active', label: 'Not resolved' },
            { value: 'open', label: 'Open' },
            { value: 'waiting', label: 'Waiting on customer' },
            { value: 'resolved', label: 'Resolved' },
            { value: 'all', label: 'All' },
          ]}
        />
        <Select
          id="f-topic"
          name="topic"
          label="Topic"
          defaultValue={f.topic ?? ''}
          options={[{ value: '', label: 'Any topic' }, ...TOPIC_OPTIONS]}
        />
        {admins.length > 1 ? (
          <Select
            id="f-assigned"
            name="assigned"
            label="Assigned to"
            defaultValue={f.assigned ?? ''}
            options={[
              { value: '', label: 'Anyone' },
              { value: 'me', label: 'Me' },
              { value: 'none', label: 'Nobody' },
              ...admins.map((a) => ({ value: a.id, label: a.name })),
            ]}
          />
        ) : null}
        <TextField id="f-q" name="q" type="search" label="Search" defaultValue={f.q ?? ''} />
        <div>
          <Button type="submit" variant="secondary">
            Filter
          </Button>
        </div>
      </form>
      <DataTable
        caption={`Tickets (${rows.length})`}
        headers={['Ticket', 'From', 'Topic', 'Status', 'Reply target', 'Assigned', 'Last message']}
        empty="No tickets match. Nothing is waiting."
        rows={rows.map((r) => {
          const waitingOnUs = r.status !== 'resolved' && r.lastSender === 'user'
          const due = waitingOnUs ? replyDue(r.lastMessageAt, cfg.support.replyBusinessDays) : null
          const late = due ? due < now : false
          return {
            key: r.id,
            cells: [
              <span key="t" className="flex flex-col">
                <a
                  href={`/admin/support/${r.id}`}
                  className="font-bold underline underline-offset-4"
                >
                  {r.subject}
                </a>
                <span className="text-secondary">{r.ref}</span>
              </span>,
              <span key="f" className="flex flex-col">
                {r.from}
                {r.role ? (
                  <span className="text-secondary">{r.role}</span>
                ) : (
                  <span className="text-secondary">No account</span>
                )}
              </span>,
              topicLabel(r.topic),
              TICKET_STATUS_LABEL[r.status] ?? r.status,
              due ? (
                <Badge key="d" tone={late ? 'danger' : 'neutral'}>
                  {late
                    ? `Late, waiting ${shortAge(r.lastMessageAt, now)}`
                    : `By ${nyDateTime(due.toISOString())}`}
                </Badge>
              ) : (
                <span key="d" className="text-secondary">
                  {r.status === 'resolved' ? 'Done' : 'Their turn'}
                </span>
              ),
              r.assignedTo ?? 'Nobody',
              <span key="l" className="flex flex-col">
                {nyDateTime(r.lastMessageAt)}
                <span className="text-secondary">
                  {r.lastSender === 'user' ? 'From the customer' : 'From us'}
                </span>
              </span>,
            ],
          }
        })}
      />
    </>
  )
}
