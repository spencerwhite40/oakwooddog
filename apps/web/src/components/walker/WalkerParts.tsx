import type { ReactNode } from 'react'
import { CircleCheck, Heart, Lock, MapPin, Star, TrendingUp, TriangleAlert } from 'lucide-react'
import { Badge, Card, Icon, Money, PriceLine, Receipt, buttonClasses, cx } from '@opc/ui'
import { formatCents, formatRate, type PayBreakdown as Breakdown } from '@opc/core'
import type { BoardShift } from '@/lib/walkerBoard'
import type { ChecklistItem } from '@/lib/walker'
import { SIZE_SHORT, SERVICE_WORDS, minutesWords, untilWords, when } from '@/lib/walkerFormat'
import { toggleFavoriteAction } from '@/server/walkerActions'
import { ClaimButton } from './ClaimButton'

/** Server-safe pieces of the walker pages. Nothing here uses hooks or passes functions to client components. */

export function PageHead({
  title,
  lead,
  children,
}: {
  title: string
  lead?: ReactNode
  children?: ReactNode
}) {
  return (
    <header className="flex flex-col gap-xs">
      <h1 className="font-serif text-title">{title}</h1>
      {lead ? <p className="text-body text-secondary">{lead}</p> : null}
      {children}
    </header>
  )
}

/** Rendered markdown from our own content files (legal text, training). Never user input. */
export function Prose({ html }: { html: string }) {
  return (
    <div
      className="flex max-w-prose flex-col gap-sm text-body [&_a]:underline [&_h1]:font-serif [&_h1]:text-title [&_h2]:pt-sm [&_h2]:text-heading [&_h3]:font-bold [&_li]:ml-lg [&_ol]:list-decimal [&_ul]:list-disc"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

/** G-23 stat tile. */
export function StatTile({
  label,
  value,
  note,
}: {
  label: string
  value: ReactNode
  note?: ReactNode
}) {
  return (
    <Card className="flex flex-col gap-xs">
      <span className="text-small text-secondary">{label}</span>
      <span className="font-serif text-price lining-nums tabular-nums">{value}</span>
      {note ? <span className="text-small text-secondary">{note}</span> : null}
    </Card>
  )
}

/** Favorite toggle: a plain form, so it works before any script loads. */
export function FavoriteButton({ shiftId, on }: { shiftId: string; on: boolean }) {
  return (
    <form action={toggleFavoriteAction}>
      <input type="hidden" name="shiftId" value={shiftId} />
      <input type="hidden" name="on" value={on ? '0' : '1'} />
      <button
        type="submit"
        aria-pressed={on}
        className={cx(buttonClasses('ghost'), 'px-sm')}
        title={
          on ? 'Saved. We tell you when the pay goes up.' : 'Save and hear when the pay goes up'
        }
      >
        <Icon icon={Heart} className={on ? 'fill-current text-danger' : undefined} />
        <span>{on ? 'Saved' : 'Save'}</span>
      </button>
    </form>
  )
}

/**
 * G-11 shift card for the open board. Shows the area and distance, never the address. For the business
 * owner who walks (`owner`), walker pay and pay alerts mean nothing, so the card leads with the walk itself.
 */
export function ShiftCard({
  shift,
  now,
  canClaim,
  owner = false,
}: {
  shift: BoardShift
  now: Date
  canClaim: boolean
  owner?: boolean
}) {
  const s = shift
  const rose =
    s.firstRateCentsPerHr != null && s.rateCentsPerHr > s.firstRateCentsPerHr
      ? s.rateCentsPerHr - s.firstRateCentsPerHr
      : 0
  return (
    <Card as="li" className="flex flex-col gap-md">
      <div className="flex items-start justify-between gap-sm">
        <div className="flex min-w-0 flex-1 flex-col gap-xs">
          <h2 className="text-heading">
            <a href={`/walker/shifts/${s.id}`} className="underline-offset-4 hover:underline">
              {SERVICE_WORDS[s.serviceCode] ?? s.serviceName}
            </a>
          </h2>
          <p className="text-body">
            {when(s.start, now)}{' '}
            <span className="text-secondary">({untilWords(s.start, now)})</span>
          </p>
          <p className="flex items-center gap-xs text-small text-secondary">
            <Icon icon={MapPin} />
            {s.area || 'Oakwood'}
            {s.distanceMiles != null ? `, ${s.distanceMiles.toFixed(1)} miles from you` : ''}
          </p>
        </div>
        {owner ? null : (
          <div className="flex shrink-0 flex-col items-end text-right">
            <Money cents={s.payCents} variant="price" />
            <span className="text-small text-secondary">
              {formatRate(s.rateCentsPerHr)}, {minutesWords(s.walkerMinutes)}
            </span>
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-xs">
        <Badge>
          {s.dogCount} {s.dogCount === 1 ? 'dog' : 'dogs'}:{' '}
          {s.dogSizes.map((z) => SIZE_SHORT[z]).join(', ') || SIZE_SHORT[s.maxSizeClass]}
        </Badge>
        {s.ratingAvg != null ? (
          <Badge icon={Star}>
            {s.ratingAvg.toFixed(1)} from {s.ratingCount} {s.ratingCount === 1 ? 'walk' : 'walks'}
          </Badge>
        ) : (
          <Badge>New dog</Badge>
        )}
        {s.rising && !owner ? (
          <Badge tone="accent" icon={TrendingUp}>
            Pay rising{rose ? `, up ${formatCents(rose)}/hr` : ''}
          </Badge>
        ) : null}
        {s.biteHistory ? (
          <Badge tone="danger" icon={TriangleAlert}>
            Bite history
          </Badge>
        ) : null}
        {s.reactiveTo.length ? (
          <Badge tone="warning" icon={TriangleAlert}>
            Reactive to {s.reactiveTo.join(', ')}
          </Badge>
        ) : null}
      </div>
      {s.recentNotes.length ? (
        <p className="text-small text-secondary">
          {owner ? 'Notes from past walks' : 'Walkers said'}:{' '}
          {s.recentNotes.slice(0, 2).join(' / ')}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-sm">
        {canClaim ? (
          <ClaimButton shiftId={s.id} pay={formatCents(s.payCents)} owner={owner} />
        ) : null}
        <a href={`/walker/shifts/${s.id}`} className={buttonClasses('secondary', 'lg')}>
          Details
        </a>
        {owner ? null : <FavoriteButton shiftId={s.id} on={s.favorite} />}
      </div>
    </Card>
  )
}

/** G-12 pay breakdown: how the rate was built and what it pays. No customer price. */
export function PayBreakdownView({
  b,
  locked,
  title = 'How your pay adds up',
}: {
  b: Breakdown
  locked: boolean
  title?: string
}) {
  return (
    <Receipt label={title}>
      <PriceLine
        label="Base rate"
        note="Set by how far ahead the walk is"
        cents={b.baseRateCentsPerHr}
      />
      {b.adjustCentsPerHr > 0 ? (
        <PriceLine
          label="Extra for this walk"
          note="Dogs, size, distance and any rise while it was open"
          cents={b.adjustCentsPerHr}
        />
      ) : null}
      {b.adjustCentsPerHr < 0 ? (
        <PriceLine
          label="Adjustment"
          note="Kept inside the pay band"
          cents={-b.adjustCentsPerHr}
          variant="discount"
        />
      ) : null}
      <PriceLine
        label="Hourly rate"
        note="Per hour, locked when you claim"
        cents={b.rateCentsPerHr}
      />
      <PriceLine
        label={`Paid time, ${minutesWords(b.walkerMinutes)}`}
        note="The walk plus travel and drop-off time"
        cents={b.ratePayCents}
      />
      {b.overrideCents > 0 ? (
        <PriceLine label="Added by the Oakwood team" cents={b.overrideCents} />
      ) : null}
      <PriceLine
        label={locked ? 'Your pay, locked in' : 'Pay if you claim now'}
        cents={b.payCents}
        variant="total"
      />
    </Receipt>
  )
}

/** W-01 onboarding checklist. */
export function Checklist({ items }: { items: ChecklistItem[] }) {
  return (
    <ol className="flex flex-col gap-sm">
      {items.map((i, n) => (
        <Card as="li" key={i.key} className="flex items-start gap-md">
          <span
            className={cx(
              'flex size-icon-bar shrink-0 items-center justify-center',
              i.done ? 'text-success' : 'text-secondary',
            )}
          >
            <Icon
              icon={i.done ? CircleCheck : Lock}
              size="bar"
              label={i.done ? 'Done' : 'Not done yet'}
            />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-xs">
            <h2 className="text-heading">
              {n + 1}. {i.title}
              {!i.required ? (
                <span className="text-small font-normal text-secondary"> (optional for now)</span>
              ) : null}
            </h2>
            <p className="text-body text-secondary">{i.body}</p>
            {!i.done && i.href && i.action ? (
              <a href={i.href} className={cx(buttonClasses('primary', 'lg'), 'self-start')}>
                {i.action}
              </a>
            ) : null}
          </div>
        </Card>
      ))}
    </ol>
  )
}
