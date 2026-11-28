'use client'

import { useEffect, useRef, useState } from 'react'
import { Bell as BellIcon } from 'lucide-react'
import { Icon, cx, focusRingInverse } from '@opc/ui'
import { markReadAction } from '@/app/app/notifications/actions'
import type { NotificationItem } from '@/server/notifications'

const when = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))

/** G-15 bell in the owner top bar: unread count and a dropdown of the five latest, with a link to O-19. */
export function Bell({ unread, latest }: { unread: number; latest: NotificationItem[] }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])
  const label = unread ? `Notifications, ${unread} unread` : 'Notifications'
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((o) => !o)}
        className={cx('relative flex min-h-tap min-w-tap items-center justify-center rounded-control text-inverse', focusRingInverse)}
      >
        <Icon icon={BellIcon} size="bar" />
        {unread ? (
          <span aria-hidden="true" className="absolute right-0 top-0 rounded-full bg-accent px-xs text-caption text-primary">
            {unread > 9 ? '9+' : unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="absolute right-0 z-40 mt-xs flex w-screen max-w-prose flex-col rounded-card border border-default bg-surface text-primary shadow-float sm:w-auto">
          <p className="border-b border-default p-sm text-label uppercase">Notifications</p>
          {latest.length ? (
            <ul className="flex flex-col">
              {latest.map((n) => (
                <li key={n.id} className="border-b border-default">
                  <a
                    href={n.href ?? '/app/notifications'}
                    onClick={() => (n.read ? undefined : void markReadAction([n.id]))}
                    className="flex min-h-tap flex-col gap-xs p-sm hover:bg-accent-tint"
                  >
                    <span className="flex items-center gap-xs text-small font-bold">
                      {!n.read ? <span className="size-sm rounded-full bg-accent" aria-label="Unread" /> : null}
                      {n.title}
                    </span>
                    <span className="text-small">{n.body}</span>
                    <span className="text-caption text-secondary">{when(n.at)}</span>
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-sm text-small text-secondary">Nothing yet.</p>
          )}
          <a href="/app/notifications" className="min-h-tap p-sm text-small font-bold underline underline-offset-4">
            See all notifications
          </a>
        </div>
      ) : null}
    </div>
  )
}
