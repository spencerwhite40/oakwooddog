import Link from 'next/link'
import { formatCents } from '@opc/core'
import { Card, Money, buttonClasses } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { loadCredit } from '@/server/credit'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Credit' }

const date = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso))

/** O-13 Credit: the balance, how credit works, and every entry in the ledger. */
export default async function CreditPage() {
  const s = await requireRole('owner')
  const c = await loadCredit(s)
  return (
    <>
      <h1 className="font-serif text-title">Credit</h1>
      <Card className="flex flex-col gap-sm">
        <span className="text-small text-secondary">Your balance</span>
        <Money cents={c.balanceCents} variant="price" />
        <p className="text-body">
          Credit comes off your next charge on its own. If a booking costs less than your credit, nothing is charged to your card.
        </p>
        <Link href="/app/book" className={buttonClasses('primary')}>
          Book a walk
        </Link>
      </Card>

      <section aria-labelledby="how" className="flex flex-col gap-sm">
        <h2 id="how" className="text-heading">
          How credit works
        </h2>
        <ul className="flex list-disc flex-col gap-xs pl-lg text-body">
          <li>We add credit when we miss a visit, when nobody claims a walk, or for the part of a cancellation we do not charge.</li>
          <li>Credit never expires. It applies on its own to your next charge.</li>
          <li>If a card payment fails, any credit we used for it comes back right away.</li>
          <li>You can ask for a refund to your card instead. Ask us from Help.</li>
        </ul>
      </section>

      <section aria-labelledby="history" className="flex flex-col gap-sm">
        <h2 id="history" className="text-heading">
          History
        </h2>
        {c.entries.length === 0 ? (
          <p className="text-body text-secondary">No credit yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-default rounded-card border border-default bg-surface">
            {c.entries.map((e) => (
              <li key={e.id} className="flex flex-wrap items-baseline gap-md p-md">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="text-body">{e.label}</span>
                  <span className="text-small text-secondary">
                    {date(e.createdAt)}
                    {e.orderDescription ? `. ${e.orderDescription}` : ''}
                  </span>
                </div>
                <div className="flex flex-col items-end">
                  <span className={e.deltaCents > 0 ? 'text-body text-success' : 'text-body'}>
                    {e.deltaCents > 0 ? '+' : ''}
                    {formatCents(e.deltaCents)}
                  </span>
                  <span className="text-small text-secondary">Balance {formatCents(e.balanceAfterCents)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}
