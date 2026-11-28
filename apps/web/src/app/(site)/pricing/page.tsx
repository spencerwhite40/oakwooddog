import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { Card } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { ClosingBand, MeetCta, PageTitle, Section, SectionTitle } from '@/components/site/Chrome'
import { QuoteWidget } from '@/components/site/QuoteWidget'
import { SERVICES } from '@/content/services'

export const metadata: Metadata = {
  title: 'Pricing',
  description: 'Dog walk and check-in prices in Oakwood, Ohio. Pay per visit or save with a weekly plan. Every fee listed, and the meet and greet is free.',
  alternates: { canonical: '/pricing' },
}

const th = 'border-b border-default p-sm text-left text-body font-bold md:p-md'
const td = 'border-b border-default p-sm align-top md:p-md'

/** M-02 / WP-1.3. Every figure comes from config. */
export default async function PricingPage() {
  const [cfg, session] = await Promise.all([getConfig(), getSession().catch(() => null)])
  const s = cfg.surcharges
  const c = cfg.cancellation
  const r = cfg.recurring
  const maxDogs = Math.max(...SERVICES.map((x) => cfg.prices[x.key].maxDogs))

  const fees = [
    { title: 'Extra dog', body: `Up to ${maxDogs} dogs from your household on one visit. Each extra dog adds the extra-dog price shown under its service.` },
    { title: 'Same-day booking', body: `Booked under ${s.sameDayHours} hours ahead: ${formatCents(s.sameDayCents)} more per visit.` },
    { title: 'Holidays', body: `${formatCents(s.holidayCents)} more per visit.` },
    { title: 'Outside our area', body: `Oakwood and up to ${s.serviceAreaMiles} miles beyond have no extra fee. Farther out: ${formatCents(s.outOfAreaCents)} more per visit.` },
  ]

  const tiers = [
    { when: `${c.freeHours} or more hours before the visit`, pay: 'Free' },
    { when: `Under ${c.freeHours} hours before`, pay: `${c.lateFeePct}% of the visit price` },
    { when: `Under ${c.veryLateHours} hours before`, pay: `${c.veryLateFeePct}% of the visit price` },
    { when: 'No one home at the door', pay: `${c.ownerNoShowFeePct}% of the visit price` },
  ]

  return (
    <>
      <Section>
        <PageTitle
          eyebrow="Pricing"
          title="Clear prices. Every fee in plain sight."
          lead="Pay per visit, or pay less on every visit with a weekly plan. You see the full price, fees included, before you pay."
        />
      </Section>

      <Section label="Prices per visit" className="pt-0">
        <Card padding="none" className="overflow-x-auto">
          <table className="w-full border-collapse text-primary" data-testid="price-table">
            <caption className="sr-only">Prices per visit, one-time and on a recurring plan</caption>
            <thead>
              <tr>
                <th scope="col" className={th}>
                  Service
                </th>
                <th scope="col" className={th}>
                  One-time visit
                </th>
                <th scope="col" className={`${th} bg-accent-tint`}>
                  Recurring plan
                  <span className="block text-small font-normal text-secondary">
                    {r.minVisitsPerWeek} or more visits a week
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {SERVICES.map((svc) => {
                const p = cfg.prices[svc.key]
                return (
                  <tr key={svc.key} data-service={svc.key}>
                    <th scope="row" className={`${td} text-left font-normal`}>
                      <span className="block text-heading">{svc.name}</span>
                      <span className="block text-small text-secondary">{svc.blurb}</span>
                    </th>
                    <td className={td}>
                      <span className="block font-serif text-price">{formatCents(p.oneOff)}</span>
                      <span className="block text-small text-secondary">Extra dog +{formatCents(p.extraDogOneOff)}</span>
                    </td>
                    <td className={`${td} bg-accent-tint`}>
                      <span className="block font-serif text-price">{formatCents(p.recurring)}</span>
                      <span className="block text-small text-secondary">Extra dog +{formatCents(p.extraDogRecurring)}</span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </Card>
        <div className="flex flex-col gap-md md:flex-row md:items-center md:justify-between">
          <p className="text-body">The meet and greet before your first booking is free, and you need no card to ask for one.</p>
          {session ? null : <MeetCta cta="pricing" />}
        </div>
      </Section>

      <Section tone="surface" label="Weekly cost">
        <SectionTitle>See your week before you commit</SectionTitle>
        <QuoteWidget cfg={cfg} />
      </Section>

      <Section label="Extras and fees">
        <SectionTitle>The only extras, all of them</SectionTitle>
        <ul className="grid gap-md md:grid-cols-2">
          {fees.map((f) => (
            <li key={f.title}>
              <Card className="flex h-full flex-col gap-xs">
                <h3 className="text-heading">{f.title}</h3>
                <p className="text-body text-secondary">{f.body}</p>
              </Card>
            </li>
          ))}
        </ul>
      </Section>

      <Section tone="surface" label="Cancellations">
        <SectionTitle>If your plans change</SectionTitle>
        <Card padding="none" className="overflow-x-auto">
          <table className="w-full border-collapse text-primary" data-testid="cancel-table">
            <caption className="sr-only">Cancellation charges</caption>
            <thead>
              <tr>
                <th scope="col" className={th}>
                  When you cancel
                </th>
                <th scope="col" className={th}>
                  What you pay
                </th>
              </tr>
            </thead>
            <tbody>
              {tiers.map((t) => (
                <tr key={t.when}>
                  <th scope="row" className={`${td} text-left text-body font-normal`}>
                    {t.when}
                  </th>
                  <td className={`${td} text-body`}>{t.pay}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <p className="max-w-prose text-body">
          Whatever you are not charged comes back to you as account credit, or as a refund to your card if you prefer. If we miss a walk, nobody takes it, or the weather
          cancels it, you are never charged: you are credited in full, and you can choose a card refund instead.
        </p>
      </Section>

      <Section label="Plans and credit">
        <div className="grid gap-lg md:grid-cols-2">
          <div className="flex flex-col gap-sm">
            <SectionTitle>Recurring plans</SectionTitle>
            <ul className="flex list-disc flex-col gap-xs pl-lg text-body">
              <li>{r.minVisitsPerWeek} or more visits a week, at the lower plan price.</li>
              <li>A {r.minWeeks}-week minimum.</li>
              <li>Billed every week in advance to your card on file.</li>
              <li>Pause or cancel any time after the minimum.</li>
            </ul>
          </div>
          <div className="flex flex-col gap-sm">
            <SectionTitle>Credit</SectionTitle>
            <ul className="flex list-disc flex-col gap-xs pl-lg text-body">
              <li>{cfg.credits.expires ? 'Credit can expire. The terms say when.' : 'Credit never expires.'}</li>
              <li>It is applied to your next charge automatically.</li>
              {cfg.credits.refundUnusedOnClose ? <li>If you close your account, unused credit is refunded to your card.</li> : null}
            </ul>
          </div>
        </div>
        <p>
          <a href="/rates" className="text-body underline underline-offset-4">
            Printable rate sheet and terms
          </a>
        </p>
      </Section>

      <ClosingBand session={session} title={session?.role === 'owner' ? 'Ready for the next walk?' : 'Meet us first. It costs nothing.'} />
    </>
  )
}
