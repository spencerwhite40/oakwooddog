import type { Metadata } from 'next'
import { Badge, buttonClasses } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadTaskBoard, taskKindLabel, type TaskRow } from '@/server/adminTasks'
import { nyDateTime } from '@/components/admin/DataTable'
import { NewTaskForm } from '@/components/admin/ops/TaskForms'

export const metadata: Metadata = { title: 'Tasks', robots: { index: false } }

const COLUMNS = [
  { key: 'today', title: 'Due today', empty: 'Nothing due today.' },
  { key: 'week', title: 'This week', empty: 'Nothing else this week.' },
  { key: 'later', title: 'Later', empty: 'Nothing later.' },
] as const

function TaskCard({ t, now, team }: { t: TaskRow; now: Date; team: boolean }) {
  const snoozed = t.snoozedUntil && new Date(t.snoozedUntil) > now
  const overdue = !snoozed && new Date(t.dueAt) < now
  return (
    <li>
      <a
        href={`/admin/tasks/${t.id}`}
        className="flex min-h-tap flex-col gap-xs rounded-control border border-default bg-surface p-sm text-small"
      >
        <span className="flex flex-wrap items-center gap-xs">
          {t.kind === 'manual' || taskKindLabel(t.kind) === t.title ? null : (
            <Badge tone={t.kind === 'incident' ? 'danger' : 'accent'}>
              {taskKindLabel(t.kind)}
            </Badge>
          )}
          <span className="font-bold">{t.title}</span>
        </span>
        <span className={overdue ? 'text-danger' : 'text-secondary'}>
          {snoozed
            ? `Snoozed until ${nyDateTime(t.snoozedUntil)}`
            : `${overdue ? 'Overdue since' : 'Due'} ${nyDateTime(t.dueAt)}`}
          {team ? (t.assignee ? `. ${t.assignee}` : '. Unassigned') : ''}
        </span>
      </a>
    </li>
  )
}

/** D-11 task board: Due today, This week and Later, with auto-created and manual tasks. */
export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<{ mine?: string }>
}) {
  const s = await requireAdmin()
  const cfg = await getConfig()
  const mine = (await searchParams).mine === '1'
  const board = await loadTaskBoard(s.userId, cfg.timezone, { mine })
  const now = new Date()
  const team = board.admins.length > 1
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-md">
        <h1 className="font-serif text-title">Tasks</h1>
        {team ? (
          <nav aria-label="Task filter" className="flex gap-xs">
            <a
              href="/admin/tasks"
              className={buttonClasses(mine ? 'ghost' : 'secondary')}
              aria-current={mine ? undefined : 'page'}
            >
              Everyone
            </a>
            <a
              href="/admin/tasks?mine=1"
              className={buttonClasses(mine ? 'secondary' : 'ghost')}
              aria-current={mine ? 'page' : undefined}
            >
              Mine
            </a>
          </nav>
        ) : null}
      </div>
      <div className="grid gap-lg md:grid-cols-3">
        {COLUMNS.map((c) => (
          <section key={c.key} aria-labelledby={`col-${c.key}`} className="flex flex-col gap-sm">
            <h2 id={`col-${c.key}`} className="text-heading">
              {c.title}{' '}
              <span className="text-small font-normal text-secondary">({board[c.key].length})</span>
            </h2>
            {board[c.key].length ? (
              <ul className="flex flex-col gap-xs">
                {board[c.key].map((t) => (
                  <TaskCard key={t.id} t={t} now={now} team={team} />
                ))}
              </ul>
            ) : (
              <p className="text-small text-secondary">{c.empty}</p>
            )}
          </section>
        ))}
      </div>
      <NewTaskForm admins={board.admins} />
    </>
  )
}
