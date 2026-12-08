import { requireRole } from '@/lib/auth'
import { PageHead } from '@/components/walker/WalkerParts'
import { BusyCalendarsPanel, SubscribePanel } from '@/components/schedule/CalendarSync'
import { MAX_EXTERNAL_CALENDARS, feedLinks, feedToken, listExternalCalendars } from '@/server/calendar'

export const metadata = { title: 'Calendar sync' }

export default async function WalkerCalendarPage() {
  const s = await requireRole('walker')
  const [token, calendars] = await Promise.all([feedToken(s.userId), listExternalCalendars(s.userId)])
  return (
    <>
      <PageHead title="Calendar sync" lead="Your walks in Google, Apple or Outlook, and your own plans kept free of walks." />
      <SubscribePanel links={feedLinks(token)} who="walker" />
      <BusyCalendarsPanel calendars={calendars} max={MAX_EXTERNAL_CALENDARS} />
    </>
  )
}
