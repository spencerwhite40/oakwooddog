import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Badge, Card } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { loadTask, taskKindLabel } from '@/server/adminTasks'
import { nyDateTime } from '@/components/admin/DataTable'
import { TaskActions } from '@/components/admin/ops/TaskForms'

export const metadata: Metadata = { title: 'Task', robots: { index: false } }

const HISTORY_WORDS: Record<string, string> = {
  task_create: 'Created',
  task_complete: 'Marked done',
  task_dismiss: 'Dismissed',
  task_reopen: 'Reopened',
  task_snooze: 'Snoozed',
  task_assign: 'Assigned',
  task_note: 'Note',
}

/** D-11 task detail: what it is about, links to the walk, incident or hold, and the actions. */
export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireAdmin()
  const { id } = await params
  const d = await loadTask(s.userId, id)
  if (!d) notFound()
  const t = d.task
  const links = [
    t.incidentId ? { href: `/admin/incidents/${t.incidentId}`, label: 'Open the incident' } : null,
    t.weatherHoldId ? { href: '/admin/weather', label: 'Open weather holds' } : null,
    t.shiftId ? { href: `/admin/schedule?shift=${t.shiftId}`, label: 'Open the walk in the schedule' } : null,
    t.householdId ? { href: `/admin/customers/${t.householdId}`, label: 'Open the customer' } : null,
  ].filter((x): x is { href: string; label: string } => x !== null)
  return (
    <>
      <div className="flex flex-col gap-xs">
        <a href="/admin/tasks" className="text-small underline underline-offset-4">
          All tasks
        </a>
        <div className="flex flex-wrap items-center gap-sm">
          <h1 className="font-serif text-title">{t.title}</h1>
          <Badge tone={t.status === 'open' ? 'accent' : 'neutral'}>{t.status === 'open' ? 'Open' : t.status === 'done' ? 'Done' : 'Dismissed'}</Badge>
        </div>
        <p className="text-small text-secondary">
          {taskKindLabel(t.kind)}. Due {nyDateTime(t.dueAt)}
          {t.snoozedUntil && new Date(t.snoozedUntil) > new Date() ? `, snoozed until ${nyDateTime(t.snoozedUntil)}` : ''}. {t.assignee ? `Assigned to ${t.assignee}.` : 'Not assigned.'}
        </p>
      </div>
      <div className="grid gap-lg lg:grid-cols-3">
        <div className="flex flex-col gap-lg lg:col-span-2">
          <Card as="section" aria-labelledby="about-heading" className="flex flex-col gap-sm">
            <h2 id="about-heading" className="text-heading">
              About this task
            </h2>
            {t.note ? <p className="whitespace-pre-wrap text-body">{t.note}</p> : <p className="text-small text-secondary">No note.</p>}
            <p className="text-small text-secondary">
              Created {nyDateTime(t.createdAt)}
              {t.createdBy ? ` by ${t.createdBy}` : ' by the system'}.{t.resolvedAt ? ` Closed ${nyDateTime(t.resolvedAt)}${t.resolvedBy ? ` by ${t.resolvedBy}` : ''}.` : ''}
            </p>
            {links.length ? (
              <ul className="flex flex-wrap gap-md text-small">
                {links.map((l) => (
                  <li key={l.href}>
                    <a href={l.href} className="underline underline-offset-4">
                      {l.label}
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>
          <Card as="section" aria-labelledby="history-heading" className="flex flex-col gap-sm">
            <h2 id="history-heading" className="text-heading">
              History
            </h2>
            {d.history.length ? (
              <ol className="flex flex-col gap-xs border-l border-default pl-md text-small">
                {d.history.map((h, i) => (
                  <li key={i}>
                    <span className="font-bold">{HISTORY_WORDS[h.action] ?? h.action}</span>{' '}
                    <span className="text-secondary">
                      {nyDateTime(h.at)}
                      {h.by ? `, ${h.by}` : ''}
                    </span>
                    {h.reason ? <span className="block whitespace-pre-wrap">{h.reason}</span> : null}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-small text-secondary">Nothing yet.</p>
            )}
          </Card>
        </div>
        <Card as="section" aria-label="Task actions" className="flex flex-col gap-md">
          <TaskActions key={`${t.status}-${t.assignedTo}-${t.snoozedUntil}`} taskId={t.id} status={t.status} assignedTo={t.assignedTo} admins={d.admins} />
        </Card>
      </div>
    </>
  )
}
