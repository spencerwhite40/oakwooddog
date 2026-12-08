import { requireRole } from '@/lib/auth'
import { SubscribePanel } from '@/components/schedule/CalendarSync'
import { feedLinks, feedToken } from '@/server/calendar'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Add to your calendar' }

/** Owners subscribe to their visits from Google, Apple, Outlook or any calendar app. */
export default async function OwnerCalendarPage() {
  const s = await requireRole('owner')
  const token = await feedToken(s.userId)
  return (
    <>
      <div className="flex flex-col gap-xs">
        <a href="/app/walks" className="text-small underline underline-offset-4">
          Back to Walks
        </a>
        <h1 className="font-serif text-title">Add visits to your calendar</h1>
        <p className="text-body text-secondary">Every walk and sitting visit you book, kept up to date in the calendar you already use.</p>
      </div>
      <SubscribePanel links={feedLinks(token)} who="owner" />
    </>
  )
}
