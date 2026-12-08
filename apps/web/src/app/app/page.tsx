import { CalendarPlus, ClipboardList } from 'lucide-react'
import { formatCents } from '@opc/core'
import { Badge, Card, EmptyState, ProgressBar, buttonClasses } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { INTAKE_STEPS, intakeDoneCount, loadOwnerHome } from '@/lib/owner'
import { WALK_STATE_WORDS, dogList, shortDate, walkWhen } from '@/lib/format'
import { WaitlistList } from '@/components/booking/TakenTime'
import { myWaitlist } from '@/server/waitlist'

/** O-01 owner home (WP-2.2). */
export default async function OwnerHome() {
  const s = await requireRole('owner')
  const [h, waitlist] = await Promise.all([loadOwnerHome(s), myWaitlist(s.userId)])
  const done = h?.intake.completedAt != null
  const steps = intakeDoneCount(h?.intake.completed ?? [])
  return (
    <>
      <h1 className="font-serif text-title">Hi{s.firstName ? `, ${s.firstName}` : ''}</h1>

      {h && !done ? (
        <Card className="flex flex-col gap-md">
          <h2 className="text-heading">Finish your profile</h2>
          <p className="text-body">
            Tell us about your dog and your home so we can set up your meet and greet. Booking opens
            once every step is done.
          </p>
          <ProgressBar
            value={steps}
            max={INTAKE_STEPS}
            label="Profile"
            valueText={`${steps} of ${INTAKE_STEPS}`}
          />
          <a href="/welcome" className={buttonClasses('primary')}>
            {steps === 0 ? 'Start' : 'Resume'}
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
              <Badge tone={h.nextWalk.state === 'open' ? 'warning' : 'success'}>
                {WALK_STATE_WORDS[h.nextWalk.state] ?? h.nextWalk.state}
              </Badge>
            </div>
            <p className="text-body">
              {h.nextWalk.serviceName}, {walkWhen(h.nextWalk.start)}
            </p>
            {h.nextWalk.walkerFirstName ? (
              <p className="text-small text-secondary">With {h.nextWalk.walkerFirstName}</p>
            ) : null}
            <a href={`/app/walks/${h.nextWalk.id}`} className={buttonClasses('secondary')}>
              View walk
            </a>
          </Card>
        ) : (
          <EmptyState
            icon={CalendarPlus}
            title="No walks booked"
            body={
              done
                ? 'Book a walk. You will see who is walking your dog as soon as it is confirmed.'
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
                    className="aspect-square w-full rounded-card border border-default object-cover transition-opacity group-hover:opacity-90"
                  />
                  <span className="text-small text-secondary">{shortDate(g.at.slice(0, 10))}</span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            icon={ClipboardList}
            title="No photos yet"
            body="Photos of your dog from every walk and visit collect here."
          />
        )}
      </section>
    </>
  )
}
