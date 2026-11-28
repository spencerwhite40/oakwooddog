import { requireRole } from '@/lib/auth'
import { groupByDay, listNotifications } from '@/server/notifications'
import { NotificationList } from '@/components/notifications/NotificationList'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Notifications' }

/** O-19 Notifications: grouped by day, unread markers, deep links to the walk, message or bill. */
export default async function NotificationsPage() {
  const s = await requireRole('owner')
  const items = await listNotifications(s, { limit: 200 })
  return (
    <>
      <div className="flex flex-col gap-xs">
        <h1 className="font-serif text-title">Notifications</h1>
        <a href="/app/settings#notifications" className="min-h-tap text-small underline underline-offset-4">
          Choose what we send you
        </a>
      </div>
      <NotificationList groups={groupByDay(items)} unread={items.filter((i) => !i.read).length} />
    </>
  )
}
