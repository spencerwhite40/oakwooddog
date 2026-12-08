import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { getConfig } from '@/lib/config'
import { PrintButton } from '@/components/site/PrintButton'
import { SERVICES, SITTING } from '@/content/services'

export const metadata: Metadata = {
  title: 'Rate sheet and terms',
  description: 'The printable Oakwood Pet Care rate sheet and terms.',
  alternates: { canonical: '/rates' },
}

/** Version of the Rate Sheet & Terms document this page mirrors. */
const SHEET_VERSION = '1.0'

/** M-15: two printable pages, rates then terms, from live config. */
export default async function RatesPage() {
  const cfg = await getConfig()
  const s = cfg.surcharges
  const c = cfg.cancellation
  const r = cfg.recurring
  const maxDogs = Math.max(...[...SERVICES, ...SITTING].map((x) => cfg.prices[x.key].maxDogs))
  const asOf = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: cfg.timezone }).format(new Date())
  const site = process.env.SITE_URL ?? 'http://localhost:3000'
  const cell = 'border-b border-default p-sm text-left'

  return (
    <div className="bg-page px-md py-xl">
      <div className="mx-auto flex max-w-prose flex-col gap-xl">
        <div className="no-print flex items-center justify-between gap-md">
          <p className="text-small text-secondary">Print it, or choose Save as PDF in the print dialog.</p>
          <PrintButton />
        </div>

        <article className="flex break-after-page flex-col gap-lg rounded-card border border-default bg-surface p-lg" aria-labelledby="rates-title">
          <header className="flex flex-col gap-xs">
            <p className="font-serif text-heading">Oakwood Pet Care</p>
            <h1 id="rates-title" className="font-serif text-title">
              Rate sheet and terms
            </h1>
            <p className="text-body text-secondary">Private dog care in Oakwood, Ohio. Walks, check-ins and pet sitting.</p>
          </header>

          <table className="w-full border-collapse text-body text-primary">
            <caption className="sr-only">Prices per visit</caption>
            <thead>
              <tr>
                <th scope="col" className={`${cell} font-bold`}>
                  Service
                </th>
                <th scope="col" className={`${cell} font-bold`}>
                  One-off
                </th>
                <th scope="col" className={`${cell} bg-accent-tint font-bold`}>
                  Recurring ({r.minVisitsPerWeek}+ a week)
                </th>
              </tr>
            </thead>
            <tbody>
              {SERVICES.flatMap((svc) => {
                const p = cfg.prices[svc.key]
                return [
                  <tr key={svc.key}>
                    <th scope="row" className={`${cell} font-normal`}>
                      {svc.name}
                    </th>
                    <td className={cell}>{formatCents(p.oneOff)}</td>
                    <td className={`${cell} bg-accent-tint`}>{formatCents(p.recurring)}</td>
                  </tr>,
                  <tr key={`${svc.key}-extra`}>
                    <th scope="row" className={`${cell} pl-lg font-normal text-secondary`}>
                      Extra dog
                    </th>
                    <td className={`${cell} text-secondary`}>+{formatCents(p.extraDogOneOff)}</td>
                    <td className={`${cell} bg-accent-tint text-secondary`}>+{formatCents(p.extraDogRecurring)}</td>
                  </tr>,
                ]
              })}
            </tbody>
          </table>

          <table className="w-full border-collapse text-body text-primary">
            <caption className="sr-only">Pet sitting prices</caption>
            <thead>
              <tr>
                <th scope="col" className={`${cell} font-bold`}>
                  Pet sitting
                </th>
                <th scope="col" className={`${cell} font-bold`}>
                  Price
                </th>
                <th scope="col" className={`${cell} font-bold`}>
                  Extra dog
                </th>
              </tr>
            </thead>
            <tbody>
              {SITTING.map((svc) => {
                const p = cfg.prices[svc.key]
                return (
                  <tr key={svc.key}>
                    <th scope="row" className={`${cell} font-normal`}>
                      {svc.name}
                    </th>
                    <td className={cell}>
                      {formatCents(p.oneOff)} <span className="text-secondary">{svc.unit}</span>
                    </td>
                    <td className={`${cell} text-secondary`}>+{formatCents(p.extraDogOneOff)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          <section className="flex flex-col gap-xs">
            <h2 className="text-heading">How recurring works</h2>
            <p className="text-body">
              {r.minVisitsPerWeek} or more visits a week, a {r.minWeeks}-week minimum, and autopay billed weekly in advance.
            </p>
          </section>
          <section className="flex flex-col gap-xs">
            <h2 className="text-heading">Introduction</h2>
            <p className="text-body">Complimentary, at your home, before your first booking.</p>
          </section>
          <section className="flex flex-col gap-xs">
            <h2 className="text-heading">Good to know</h2>
            <ul className="flex list-disc flex-col gap-xs pl-lg text-body">
              <li>
                Same-day booking (under {s.sameDayHours} hours): +{formatCents(s.sameDayCents)} per visit.
              </li>
              <li>Holidays: +{formatCents(s.holidayCents)} per visit.</li>
              <li>
                {cfg.service.oakwoodOnly ? 'Service area: homes in the City of Oakwood.' : `Service area: Oakwood plus ${s.serviceAreaMiles} miles, then +${formatCents(s.outOfAreaCents)} per visit.`}
              </li>
              <li>Up to {maxDogs} dogs per household per visit.</li>
              <li>Cancellation and the full terms are on the next page.</li>
            </ul>
          </section>
          <section className="flex flex-col gap-xs border-t border-accent pt-md">
            <h2 className="text-heading">Request your introduction</h2>
            <p className="text-body">
              Tell us about your dog and we will set up your first walk: {site.replace(/^https?:\/\//, '')}/meet
            </p>
          </section>
        </article>

        <article className="flex flex-col gap-md rounded-card border border-default bg-surface p-lg" aria-labelledby="terms-title">
          <h2 id="terms-title" className="font-serif text-title">
            Terms
          </h2>
          <ul className="flex flex-col gap-sm text-body">
            <li>
              <strong>Recurring plans.</strong> {r.minVisitsPerWeek} or more visits a week, a {r.minWeeks}-week minimum, billed weekly in advance to the card on file. Pause or
              cancel after the minimum.
            </li>
            <li>
              <strong>Cancellation.</strong> {c.freeHours} or more hours before the visit: free. Under {c.freeHours} hours: {c.lateFeePct}% of the visit price. Under{' '}
              {c.veryLateHours} hours: {c.veryLateFeePct}%. No one home at the door after the wait: {c.ownerNoShowFeePct}%. Whatever is not charged comes back to you as
              account credit, or as a refund to your card if you prefer.
            </li>
            <li>
              <strong>When we miss a visit.</strong> A missed walk, a walk nobody claims, or a weather hold is never charged. You are credited in full and may choose a card
              refund instead.
            </li>
            <li>
              <strong>Credit.</strong> {cfg.credits.expires ? 'Credit can expire as the terms state.' : 'Never expires.'} Applies automatically to your next charge.
            </li>
            <li>
              <strong>Surcharges.</strong> Same-day booking under {s.sameDayHours} hours: +{formatCents(s.sameDayCents)}. Holidays: +{formatCents(s.holidayCents)}.
              {cfg.service.oakwoodOnly ? '' : ` Addresses beyond Oakwood plus ${s.serviceAreaMiles} miles: +${formatCents(s.outOfAreaCents)} per visit.`}
            </li>
            <li>
              <strong>Dogs.</strong> Up to {maxDogs} dogs per household per visit, with the extra-dog price for each dog after the first.
            </li>
            <li>
              {cfg.solo.enabled ? (
                <>
                  <strong>Who visits.</strong> Our founder makes every visit personally, and you can message us in the app.
                </>
              ) : (
                <>
                  <strong>Walkers.</strong> Oakwood residents working as independent contractors, approved by us before they can take walks. You see your walker&apos;s first name
                  and photo once they claim your walk, and you can message them in the app.
                </>
              )}
            </li>
            <li>
              <strong>Home access.</strong> Door and key details are encrypted, shown only {cfg.solo.enabled ? 'to our founder, around your visit,' : 'to the walker on your walk from when they take it'} until{' '}
              {cfg.access.revealWindowHoursAfterWalk} hours after, and never sent in chat.
            </li>
          </ul>
          <p className="text-small text-secondary">
            Version {SHEET_VERSION}. Prices current as of {asOf}. The full policies are at {site.replace(/^https?:\/\//, '')}/terms and /cancellation.
          </p>
        </article>
      </div>
    </div>
  )
}
