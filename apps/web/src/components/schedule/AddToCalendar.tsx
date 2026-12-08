import { CalendarPlus } from 'lucide-react'
import { addToCalendarLinks } from '@opc/core'
import { Icon } from '@opc/ui'

/** "Add to calendar" for one visit: Google, Outlook, and an .ics file for Apple Calendar and everything else. */
export function AddToCalendar({ shiftId, start, durationMin, summary, description, location, subscribeHref }: { shiftId: string; start: Date; durationMin: number; summary: string; description?: string; location?: string; subscribeHref?: string }) {
  const l = addToCalendarLinks({ start, end: new Date(start.getTime() + durationMin * 60_000), summary, description, location })
  const link = 'inline-flex min-h-tap items-center underline underline-offset-4'
  return (
    <div className="flex flex-col gap-x-md text-small sm:flex-row sm:flex-wrap sm:items-center">
      <span className="inline-flex items-center gap-xs font-semibold">
        <Icon icon={CalendarPlus} /> Add to your calendar
      </span>
      <span className="flex flex-wrap gap-x-md">
      <a className={link} href={l.google} target="_blank" rel="noopener noreferrer">
        Google
      </a>
      <a className={link} href={`/api/cal/visit/${shiftId}`}>
        Apple and others
      </a>
      <a className={link} href={l.outlook} target="_blank" rel="noopener noreferrer">
        Outlook
      </a>
      {subscribeHref ? (
        <a className={link} href={subscribeHref}>
          Sync all visits
        </a>
      ) : null}
      </span>
    </div>
  )
}
