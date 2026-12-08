import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { formatCents, localDate, localTime } from '@opc/core'
import { Badge, Card, buttonClasses } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { INTAKE_STEPS, intakeDoneCount } from '@/lib/owner'
import { intakePosition } from '@opc/core/schemas'
import { loadCustomer } from '@/server/adminCustomersData'
import { TICKET_STATUS_LABEL } from '@/server/adminSupportTopics'
import { ORDER_KIND_LABEL, ORDER_STATUS_LABEL } from '@/server/adminRecordsTypes'
import { DataTable, nyDate, nyDateTime } from '@/components/admin/DataTable'
import { HouseholdLocation } from '@/components/admin/HouseholdLocation'
import {
  AccessTestControl,
  HouseholdNotes,
  MeetGreetControl,
} from '@/components/admin/CustomerActions'
import { formatPhone } from '@/lib/format'

export const metadata: Metadata = { title: 'Household', robots: { index: false } }

const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const SIZE: Record<string, string> = {
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
  xl: 'Extra large',
}

/** D-05 household detail (WP-2.10): dogs, intake, plan, orders, shifts and notes, with the admin buttons. */
/** Stored keys such as no_show, read as words. */
const words = (v: string) => (v.charAt(0).toUpperCase() + v.slice(1)).replace(/_/g, ' ')
const SHIFT_STATE_WORDS: Record<string, string> = {
  dropping_off: 'Dropping off',
  no_show: 'No show',
}

export default async function CustomerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireAdmin()
  const { id } = await params
  const d = await loadCustomer(s.userId, id)
  if (!d) notFound()
  const h = d.household
  const mgAt = h.meetGreetAt
    ? `${localDate(new Date(h.meetGreetAt))}T${localTime(new Date(h.meetGreetAt))}`
    : ''
  const steps = intakeDoneCount(d.intake?.completedSteps ?? [])

  return (
    <>
      <div className="flex flex-col gap-xs">
        <a href="/admin/customers" className="text-small underline underline-offset-4">
          Back to customers
        </a>
        <h1 className="font-serif text-title">{h.ownerName}</h1>
        <p className="flex flex-wrap items-center gap-sm text-body text-secondary">
          {h.email ? (
            <a href={`mailto:${h.email}`} className="underline underline-offset-4">
              {h.email}
            </a>
          ) : null}
          {h.phone ? (
            <a href={`tel:${h.phone}`} className="underline underline-offset-4">
              {formatPhone(h.phone)}
            </a>
          ) : null}
          {h.status !== 'active' ? <Badge tone="warning">{words(h.status)}</Badge> : null}
          <span>Joined {nyDate(h.createdAt)}</span>
        </p>
      </div>

      <div className="grid grid-cols-1 gap-md lg:grid-cols-3">
        <Card className="flex flex-col gap-xs">
          <h2 className="text-heading">Home</h2>
          <p className="text-body">{h.address ?? 'No address yet'}</p>
          <p className="text-small text-secondary">
            {h.distanceMiles != null ? `${h.distanceMiles.toFixed(1)} miles from Oakwood. ` : ''}
            {!h.located
              ? 'Not on the map yet: booking is closed until it is placed below.'
              : h.inServiceArea
                ? 'In the service area.'
                : 'Outside the service area.'}
          </p>
          {h.emergencyContact ? (
            <p className="text-small">Emergency contact: {h.emergencyContact}</p>
          ) : null}
        </Card>
        <Card className="flex flex-col gap-xs">
          <h2 className="text-heading">Intake</h2>
          {d.intake?.completedAt ? (
            <p className="text-body">
              <Badge tone="success">Done</Badge> {nyDate(d.intake.completedAt)}
            </p>
          ) : (
            <p className="text-body">
              {steps} of {INTAKE_STEPS} steps done
              {d.intake ? `, on step ${intakePosition(d.intake.step)}` : ''}.
            </p>
          )}
        </Card>
        <Card className="flex flex-col gap-xs">
          <h2 className="text-heading">Credit</h2>
          <p className="text-price">{formatCents(d.creditCents)}</p>
          <a href={`/admin/credit?household=${h.id}`} className={buttonClasses('secondary')}>
            Grant or adjust credit
          </a>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-md lg:grid-cols-2">
        <MeetGreetControl householdId={h.id} status={h.meetGreetStatus} at={mgAt} />
        <AccessTestControl householdId={h.id} passed={h.accessTestPassed} />
      </div>
      {h.address ? (
        <HouseholdLocation
          householdId={h.id}
          address={h.address}
          located={h.located}
          inServiceArea={h.inServiceArea}
          distanceMiles={h.distanceMiles}
        />
      ) : null}
      {d.meetGreetRequests.length ? (
        <p className="text-small text-secondary">
          Linked meet-and-greet request:{' '}
          {d.meetGreetRequests
            .map((r) => `${words(r.status)}, sent ${nyDate(r.createdAt)}`)
            .join('; ')}
          . See{' '}
          <a href="/admin/meet-greet" className="underline underline-offset-4">
            meet and greets
          </a>
          .
        </p>
      ) : null}

      <DataTable
        caption="Dogs"
        headers={['Name', 'Breed', 'Size', 'Vaccines', 'Files']}
        empty="No dogs added yet."
        rows={d.dogs.map((x) => ({
          key: x.id,
          cells: [
            <span key="n" className="font-bold">
              {x.name}
              {x.archived ? ' (archived)' : ''}
            </span>,
            x.breed ?? '',
            x.sizeClass ? (SIZE[x.sizeClass] ?? x.sizeClass) : '',
            x.vaccinesCurrent ? (
              <Badge tone="success">Current</Badge>
            ) : (
              <Badge tone="warning">Not current</Badge>
            ),
            `${x.photos} photo${x.photos === 1 ? '' : 's'}, ${x.vaccineRecords} record${x.vaccineRecords === 1 ? '' : 's'}`,
          ],
        }))}
      />

      <Card as="section" aria-labelledby="plan-heading" className="flex flex-col gap-sm">
        <h2 id="plan-heading" className="text-heading">
          Plan
        </h2>
        {d.plans.length === 0 ? <p className="text-body text-secondary">No plan.</p> : null}
        {d.plans.map((p) => (
          <div
            key={p.id}
            className="flex flex-col gap-xs border-t border-default pt-sm first:border-t-0 first:pt-0"
          >
            <p className="text-body">
              <Badge tone={p.status === 'active' ? 'success' : 'neutral'}>{words(p.status)}</Badge>{' '}
              Started {nyDate(p.startedAt)}, minimum term to {nyDate(p.minEndAt)}
              {p.endsAt ? `, ends ${nyDate(p.endsAt)}` : ''}
            </p>
            <ul className="text-small">
              {p.visits.map((v, i) => (
                <li key={i}>
                  {WEEKDAY[v.weekday]} at {v.time}, {v.service}, {v.dogs} dog
                  {v.dogs === 1 ? '' : 's'}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Card>

      <DataTable
        caption="Recent walks"
        headers={['When', 'Service', 'Walker', 'State', 'Price']}
        align={['left', 'left', 'left', 'left', 'right']}
        empty="No walks yet."
        rows={d.shifts.map((x) => ({
          key: x.id,
          cells: [
            nyDateTime(x.start),
            x.service,
            x.walkerName ?? 'Not claimed',
            SHIFT_STATE_WORDS[x.state] ?? words(x.state),
            formatCents(x.priceCents),
          ],
        }))}
      />
      <DataTable
        caption="Orders"
        headers={['Date', 'Kind', 'Status', 'Total', 'Credit used', 'Card']}
        align={['left', 'left', 'left', 'right', 'right', 'right']}
        empty="No orders yet."
        rows={d.orders.map((o) => ({
          key: o.id,
          cells: [
            nyDate(o.createdAt),
            ORDER_KIND_LABEL[o.kind] ?? words(o.kind),
            ORDER_STATUS_LABEL[o.status] ?? words(o.status),
            formatCents(o.amountCents),
            formatCents(o.creditCents),
            formatCents(o.cardCents),
          ],
        }))}
      />
      <DataTable
        caption="Support tickets"
        headers={['Subject', 'Status', 'Opened']}
        empty="No tickets."
        rows={d.tickets.map((t) => ({
          key: t.id,
          cells: [
            <a key="t" href={`/admin/support/${t.id}`} className="underline underline-offset-4">
              {t.subject}
            </a>,
            TICKET_STATUS_LABEL[t.status] ?? t.status,
            nyDate(t.createdAt),
          ],
        }))}
      />
      <HouseholdNotes householdId={h.id} notes={h.adminNotes} />
    </>
  )
}
