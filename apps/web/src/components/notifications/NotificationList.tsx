'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { formatClock } from '@opc/core'
import { Bell } from 'lucide-react'
import { Button, Chip, EmptyState, cx } from '@opc/ui'
import { markAllReadAction, markReadAction } from '@/app/app/notifications/actions'
import type { NotificationItem } from '@/server/notifications'

const time = (iso: string) => formatClock(new Date(iso), 'America/New_York')

/** O-19 list, grouped by day, with unread markers, an unread filter and mark all read. Each item deep-links. */
export function NotificationList({ groups, unread }: { groups: { label: string; items: NotificationItem[] }[]; unread: number }) {
  const router = useRouter()
  const [onlyUnread, setOnlyUnread] = useState(false)
  const [busy, setBusy] = useState(false)
  const shown = groups.map((g) => ({ ...g, items: g.items.filter((i) => !onlyUnread || !i.read) })).filter((g) => g.items.length)
  if (!groups.length) {
    return (
      <EmptyState
        icon={Bell}
        title="No updates yet"
        body="When a walk is confirmed, your walker arrives, or a photo comes in, it shows here and reaches you the way you chose."
      />
    )
  }
  return (
    <div className="flex flex-col gap-md">
      <div className="flex flex-wrap items-center justify-between gap-sm">
        <Chip selected={onlyUnread} onToggle={setOnlyUnread}>
          Unread only
        </Chip>
        <Button
          variant="secondary"
          disabled={!unread}
          loading={busy}
          onClick={async () => {
            setBusy(true)
            await markAllReadAction()
            setBusy(false)
            router.refresh()
          }}
        >
          Mark all read
        </Button>
      </div>
      {shown.length === 0 ? <p className="text-body text-secondary">{onlyUnread ? 'You are all caught up.' : 'No notifications yet.'}</p> : null}
      {shown.map((g) => (
        <section key={g.label} aria-label={g.label} className="flex flex-col gap-sm">
          <h2 className="text-label uppercase text-secondary">{g.label}</h2>
          <ul className="flex flex-col gap-sm">
            {g.items.map((n) => {
              const inner = (
                <>
                  <span className="flex items-center justify-between gap-sm">
                    <span className={cx('text-body', !n.read && 'font-bold')}>
                      {!n.read ? <span className="sr-only">Unread: </span> : null}
                      {n.title}
                    </span>
                    <span className="text-caption text-secondary">{time(n.at)}</span>
                  </span>
                  <span className="text-small">{n.body}</span>
                </>
              )
              const box = cx('flex min-h-tap flex-col gap-xs rounded-card border p-md', n.read ? 'border-default bg-surface' : 'border-accent bg-accent-tint')
              return (
                <li key={n.id}>
                  {n.href ? (
                    <a href={n.href} className={cx(box, 'hover:bg-accent-tint')} onClick={() => (n.read ? undefined : void markReadAction([n.id]))}>
                      {inner}
                    </a>
                  ) : (
                    <div className={box}>{inner}</div>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
