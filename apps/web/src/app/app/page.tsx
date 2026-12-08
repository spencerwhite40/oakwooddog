import { CalendarPlus, Camera } from 'lucide-react'
import { formatCents } from '@opc/core'
import { Badge, Card, EmptyState, ProgressBar, buttonClasses } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { INTAKE_STEPS, intakeDoneCount, loadOwnerHome } from '@/lib/owner'
import { WALK_STATE_WORDS, dogList, shortDate, walkWhen } from '@/lib/format'
import { WaitlistList } from '@/components/booking/TakenTime'
import { myWaitlist } from '@/server/waitlist'

/** Good morning, afternoon or evening, in Oakwood's time. */
function greeting(now = new Date()): string {
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(now))
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

/** O-01 owner home (WP-2.2). */
export default async function OwnerHome() {
  const s = await requireRole('owner')
  const [h, waitlist] = await Promise.all([loadOwnerHome(s), myWaitlist(s.userId)])
  const done = h?.intake.completedAt != null
  const steps = intakeDoneCount(h?.intake.completed ?? [])
  return (
    <>
      <div className="flex flex-col gap-md sm:flex-row sm:items-end sm:justify-between">
        <h1 className="font-serif text-title">
          {greeting()}
          {s.firstName ? `, ${s.firstName}` : ''}
        </h1>
        {done && h?.nextWalk ? (
          <a href="/app/book" className={buttonClasses('primary')}>
            <CalendarPlus aria-hidden="true" className="size-icon" /> Book a visit
          </a>
        ) : null}
      </div>

      {h && !done ? (
        <Card className="flex flex-col gap-md">
          <h2 className="text-heading">Finish your profile</h2>
          <p className="text-body">
            Tell us about your dog and your home, and we will arrange your introduction. It takes about ten minutes, and
            booking opens once it is complete.
          </p>
          <ProgressBar
            value={steps}
            max={INTAKE_STEPS}
            label="Profile"
            valueText={`${steps} of ${INTAKE_STEPS}`}
          />
          <a href="/welcome" className={`${buttonClasses('primary')} sm:self-start`}>
            {steps === 0 ? 'Start your profile' : 'Pick up where you left off'}
          </a>
        </Card>
      ) : null}

      <section aria-labelledby="next-walk" className="flex flex-col gap-sm">
        <h2 id="next-walk" className="text-heading">
          Next walk
        </h2>
        {h?.nextWalk ? (
          <Card className="flex flex-col gap-sm">
            <div className="flex flex-wrap items-center gap-sm">
              <span className="text-body font-bold">{dogList(h.nextWalk.dogNames)}</span>
              <Badge tone={h.nextWalk.state === 'open' ? 'neutral' : 'success'}>
                {WALK_STATE_WORDS[h.nextWalk.state] ?? h.nextWalk.state}
              </Badge>
            </div>
            <p className="text-body">
              {h.nextWalk.serviceName}, {walkWhen(h.nextWalk.start)}
            </p>
            {h.nextWalk.walkerFirstName ? (
              <p className="text-small text-secondary">With {h.nextWalk.walkerFirstName}</p>
            ) : null}
            <a href={`/app/walks/${h.nextWalk.id}`} className={`${buttonClasses('secondary')} sm:self-start`}>
              View walk
            </a>
          </Card>
        ) : (
          <EmptyState
            icon={CalendarPlus}
            title="No walks booked"
            body={
              done
                ? 'Book a walk or a visit and it shows up here, with every detail and live updates on the day.'
                : 'You can book once your profile is finished.'
            }
            action={
              done ? (
                <a href="/app/book" className={buttonClasses('primary')}>
                  Book a walk
                </a>
              ) : undefined
            }
          />
        )}
      </section>

      {waitlist.length ? <WaitlistList entries={waitlist} /> : null}

      {h?.plan || (h?.creditCents ?? 0) > 0 ? (
        <section aria-labelledby="plan" className="flex flex-col gap-sm">
          <h2 id="plan" className="text-heading">
            Your plan
          </h2>
          <Card className="flex flex-col gap-xs">
            {h?.plan ? (
              <p className="text-body">
                {h.plan.visitsPerWeek} visits a week,{' '}
                {h.plan.status === 'active' ? 'active' : h.plan.status}
                {h.plan.nextChargeOn ? `. Paid through ${shortDate(h.plan.nextChargeOn)}.` : '.'}
              </p>
            ) : null}
            <p className="text-body">
              Credit: <span className="font-bold">{formatCents(h?.creditCents ?? 0)}</span>
            </p>
            <a href="/app/billing" className="text-body underline underline-offset-4">
              Billing and credit
            </a>
          </Card>
        </section>
      ) : null}

      {done || h?.gallery.length ? (
        <section aria-labelledby="gallery" className="flex flex-col gap-sm">
          <h2 id="gallery" className="text-heading">
            Gallery
          </h2>
          {h?.gallery.length ? (
            <ul className="grid grid-cols-2 gap-sm sm:grid-cols-3">
              {h.gallery.map((g) => (
                <li key={g.url}>
                  <a href={`/app/walks/${g.shiftId}`} className="group flex flex-col gap-xs">
                    {/* Signed, short-lived URLs from our own route: next/image cannot cache them. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={g.url}
                      alt={`${dogList(g.dogNames) || 'Your dog'} on the ${g.kind === 'halfway' ? 'walk' : 'way home'}, ${walkWhen(g.at)}`}
                      loading="lazy"
                      className="aspect-square w-full rounded-card border border-default bg-accent-tint object-cover text-transparent transition-opacity group-hover:opacity-90"
                    />
                    <span className="text-small text-secondary">{shortDate(g.at)}</span>
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              icon={Camera}
              title="No photos yet"
              body="Photos of your dog from every walk and visit collect here."
            />
          )}
        </section>
      ) : null}
    </>
  )
}
