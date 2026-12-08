import type { Metadata } from 'next'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { withUser } from '@/lib/db'
import { describeSection } from '@/server/adminConfigForm'
import { ConfigSectionForm } from '@/components/admin/ConfigSectionForm'
import { HolidayEditor } from '@/components/admin/HolidayEditor'
import { BlackoutEditor } from '@/components/admin/BlackoutEditor'
import { SubscribePanel } from '@/components/schedule/CalendarSync'
import { feedLinks, feedToken } from '@/server/calendar'

export const metadata: Metadata = { title: 'Calendar and service area', robots: { index: false } }

const dayLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })

/**
 * D-14 calendar and service area: holidays (surcharge days), closed days (no booking), and the service area
 * center and radius. The service area is edited as numbers; a map editor is not built yet (docs/decisions.md).
 */
export default async function CalendarAdmin() {
  const s = await requireAdmin()
  const cfg = await getConfig()
  const { holidays, blackouts } = await withUser(s.userId, async (c) => {
    const holidays = (await c.query(`select date::text as date, name from public.holidays where date >= current_date - 30 order by date`)).rows as { date: string; name: string }[]
    const blackouts = (await c.query(`select date::text as date, reason from public.blackout_dates where date >= current_date - 30 order by date`)).rows as { date: string; reason: string }[]
    return { holidays, blackouts }
  })
  const token = await feedToken(s.userId)
  return (
    <>
      <div className="flex flex-col gap-xs">
        <h1 className="font-serif text-title">Calendar and service area</h1>
        <p className="text-body text-secondary">Holidays add a surcharge. Closed days take no bookings. Both apply to new bookings only.</p>
      </div>
      <SubscribePanel links={feedLinks(token)} who="walker" />
      <BlackoutEditor blackouts={blackouts.map((b) => ({ ...b, label: dayLabel(b.date) }))} />
      <HolidayEditor holidays={holidays.map((h) => ({ ...h, label: dayLabel(h.date) }))} />
      <ConfigSectionForm section={describeSection(cfg, 'service')} />
    </>
  )
}
