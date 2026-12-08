import { CalendarPlus, CircleAlert, Trash2 } from 'lucide-react'
import { Button, Card, Icon, buttonClasses } from '@opc/ui'
import type { ExternalCalendarView, FeedLinks } from '@/server/calendar'
import { removeCalendarAction } from '@/server/scheduleActions'
import { ConnectCalendarForm, CopyField, RotateFeedButton } from './ScheduleForms'

const TZ = 'America/New_York'
const when = (d: Date) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d)
const clock = (d: Date) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(d)

/** Subscribe links for every popular calendar app, plus the raw link for anything else. */
export function SubscribePanel({ links, who }: { links: FeedLinks; who: 'owner' | 'walker' }) {
  return (
    <Card as="section" aria-labelledby="sub-h" className="flex flex-col gap-md">
      <div className="flex flex-col gap-xs">
        <h2 id="sub-h" className="text-heading">
          {who === 'owner' ? 'See every visit in your own calendar' : 'Put your walks in your calendar'}
        </h2>
        <p className="text-small text-secondary">
          Subscribe once. New bookings show up on their own, changes move, and cancelled visits disappear. Calendar apps check for changes every few hours (Google can take up to a day).
          {who === 'walker' ? ' Addresses are included; door codes and lockbox details never are.' : ''}
        </p>
      </div>
      <div className="grid grid-cols-1 gap-sm sm:grid-cols-3">
        <a href={links.google} target="_blank" rel="noopener noreferrer" className={buttonClasses('primary', 'lg', true)}>
          <Icon icon={CalendarPlus} /> Google Calendar
        </a>
        <a href={links.webcal} className={buttonClasses('secondary', 'lg', true)}>
          <Icon icon={CalendarPlus} /> Apple Calendar
        </a>
        <a href={links.outlook} target="_blank" rel="noopener noreferrer" className={buttonClasses('secondary', 'lg', true)}>
          <Icon icon={CalendarPlus} /> Outlook
        </a>
      </div>
      <CopyField label="Any other calendar app: subscribe to this link" value={links.https} />
      <details className="text-small">
        <summary className="min-h-tap cursor-pointer py-xs font-semibold">How to add it by hand</summary>
        <ul className="flex list-disc flex-col gap-xs pl-lg text-secondary">
          <li>Google Calendar on a computer: Other calendars, the plus sign, From URL, then paste the link.</li>
          <li>iPhone or iPad: Settings, Calendar, Accounts, Add Account, Other, Add Subscribed Calendar, then paste the link.</li>
          <li>Mac: Calendar, File, New Calendar Subscription, then paste the link.</li>
          <li>Outlook: Add calendar, Subscribe from web, then paste the link.</li>
        </ul>
      </details>
      <div className="flex flex-col gap-xs border-t border-default pt-md">
        <p className="text-small text-secondary">The link is private. Anyone who has it can see these visits. If you shared it by mistake, make a new one.</p>
        <RotateFeedButton />
      </div>
    </Card>
  )
}

/** Walkers: connect their own calendars so personal plans are never booked over. */
export function BusyCalendarsPanel({ calendars, max }: { calendars: ExternalCalendarView[]; max: number }) {
  return (
    <Card as="section" aria-labelledby="busy-h" className="flex flex-col gap-md">
      <div className="flex flex-col gap-xs">
        <h2 id="busy-h" className="text-heading">
          Keep your busy times free
        </h2>
        <p className="text-small text-secondary">
          Connect your personal calendar and we will never book a walk over your plans. We only read when you are busy, refreshed every 15 minutes. Event names and details are not stored. All-day
          events and events marked free are ignored.
        </p>
      </div>

      {calendars.length ? (
        <ul className="flex flex-col gap-sm">
          {calendars.map((c) => (
            <li key={c.id} className="flex flex-col gap-xs rounded-card border border-default px-md py-sm">
              <div className="flex items-start justify-between gap-sm">
                <div className="flex min-w-0 flex-col">
                  <span className="text-body font-semibold">{c.label}</span>
                  <span className="truncate text-small text-secondary">
                    {c.host}, {c.lastSyncedAt ? `checked ${when(c.lastSyncedAt)}` : 'not checked yet'}, {c.eventCount} busy {c.eventCount === 1 ? 'time' : 'times'} ahead
                  </span>
                </div>
                <form action={removeCalendarAction}>
                  <input type="hidden" name="id" value={c.id} />
                  <Button type="submit" variant="ghost" aria-label={`Disconnect ${c.label}`}>
                    <span className="inline-flex items-center gap-xs">
                      <Icon icon={Trash2} /> Remove
                    </span>
                  </Button>
                </form>
              </div>
              {c.lastError ? (
                <p className="flex items-start gap-xs text-small text-danger">
                  <Icon icon={CircleAlert} className="mt-[2px]" />
                  Last check failed: {c.lastError} We are still using the busy times from the last good check.
                </p>
              ) : null}
              {c.nextBusy.length ? (
                <p className="text-small text-secondary">
                  Next busy: {c.nextBusy.slice(0, 3).map((b) => `${when(b.start)} to ${clock(b.end)}`).join('; ')}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {calendars.length < max ? (
        <>
          <ConnectCalendarForm />
          <details className="text-small">
            <summary className="min-h-tap cursor-pointer py-xs font-semibold">Where do I find my calendar address?</summary>
            <ul className="flex list-disc flex-col gap-xs pl-lg text-secondary">
              <li>
                Google Calendar (on a computer): Settings, click your calendar on the left, scroll to Integrate calendar, copy <b>Secret address in iCal format</b>.
              </li>
              <li>iCloud (Apple): in Calendar, click the share icon next to the calendar, turn on Public Calendar, copy the link (it starts with webcal://).</li>
              <li>Outlook.com or Microsoft 365: Settings, Calendar, Shared calendars, Publish a calendar, choose Can view when I am busy, copy the ICS link.</li>
            </ul>
          </details>
        </>
      ) : (
        <p className="text-small text-secondary">You have connected {max} calendars, the most allowed. Remove one to add another.</p>
      )}
    </Card>
  )
}
