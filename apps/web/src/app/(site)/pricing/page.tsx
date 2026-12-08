import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { Card } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { ClosingBand, MeetCta, PageTitle, Section, SectionTitle } from '@/components/site/Chrome'
import { QuoteWidget } from '@/components/site/QuoteWidget'
import { SERVICES, SITTING } from '@/content/services'

export const metadata: Metadata = {
  title: 'Pricing',
  description: 'Private dog walks, drop-in visits and overnight stays in Oakwood, Ohio. Pay per visit or save with a weekly plan. Every fee listed; the introduction is complimentary.',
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
  const maxDogs = Math.max(...[...SERVICES, ...SITTING].map((x) => cfg.prices[x.key].maxDogs))

  const fees = [
    { title: 'Extra dog', body: `Up to ${maxDogs} dogs from your household on one visit. Each extra dog adds the extra-dog price shown under its service.` },
    { title: 'Same-day booking', body: `Booked under ${s.sameDayHours} hours ahead: ${formatCents(s.sameDayCents)} more per visit.` },
    { title: 'Holidays', body: `${formatCents(s.holidayCents)} more per visit.` },
    ...(cfg.service.oakwoodOnly ? [] : [{ title: 'Outside our area', body: `Oakwood and up to ${s.serviceAreaMiles} miles beyond have no extra fee. Farther out: ${formatCents(s.outOfAreaCents)} more per visit.` }]),
  ]

  const tiers = [
    { when: `${c.freeHours} or more hours before the visit`, pay: 'Free' },
    { when: `Under ${c.freeHours} hours before`, pay: `${c.lateFeePct}% of the visit price` },
    { when: `Under ${c.veryLateHours} hours before`, pay: `${c.veryLateFeePct}% of the visit price` },
    { when: 'No one home at the door', pay: `${c.ownerNoShowFeePct}% of the visit price` },
  ]

  const included = [
    {
      title: cfg.solo.enabled ? 'The same person, every visit' : 'An approved Oakwood walker',
      body: cfg.solo.enabled
        ? 'Our founder makes every visit personally. Your dog is never handed to a stranger.'
        : 'Every walker lives in Oakwood and is approved and trained by us before their first walk.',
    },
    { title: 'A complimentary introduction', body: 'We meet you and your dog at home before anything is booked.' },
    { title: 'Live GPS and a photo report', body: 'An arrival alert, the route as it happens, and photos with a note at drop-off.' },
    { title: 'Your keys, protected', body: 'Door codes and key details are encrypted and visible only around your visit.' },
    { title: 'Minutes away, never rushed', body: 'We care only for Oakwood homes, so no visit is squeezed between cross-town jobs.' },
    {
      title: 'No booking fee, no surprises',
      body: `The price you see is the price you pay. Cancel free up to ${c.freeHours} hours ahead, and you are never charged for a visit we miss.`,
    },
  ]

  return (
    <>
      <Section>
        <PageTitle
          eyebrow="The service menu"
          title="Pricing"
          lead="One published rate, with everything included and no booking fee at checkout. Pay per visit, or less with a standing weekly plan, and always see the full price before you confirm."
        />
      </Section>

      <Section label="Prices per visit" className="pt-0 md:pt-0">
        <SectionTitle eyebrow="Thirty or sixty minutes">Private walks</SectionTitle>
        {/* Phones: one card per service, so nothing is squeezed into narrow columns. */}
        <ul className="flex flex-col gap-sm md:hidden">
          {SERVICES.map((svc) => {
            const p = cfg.prices[svc.key]
            return (
              <li key={svc.key}>
                <Card className="flex flex-col gap-sm">
                  <div className="flex flex-col gap-xs">
                    <h3 className="text-heading">{svc.name}</h3>
                    <p className="text-small text-secondary">{svc.blurb}</p>
                  </div>
                  <dl className="grid grid-cols-2 gap-sm border-t border-default pt-sm">
                    <div className="flex flex-col">
                      <dt className="text-small text-secondary">One-time visit</dt>
                      <dd className="font-serif text-price">{formatCents(p.oneOff)}</dd>
                      <dd className="text-small text-secondary">Extra dog +{formatCents(p.extraDogOneOff)}</dd>
                    </div>
                    <div className="flex flex-col rounded-control bg-accent-tint px-sm py-xs">
                      <dt className="text-small text-secondary">On a plan</dt>
                      <dd className="font-serif text-price">{formatCents(p.recurring)}</dd>
                      <dd className="text-small text-secondary">Extra dog +{formatCents(p.extraDogRecurring)}</dd>
                    </div>
                  </dl>
                </Card>
              </li>
            )
          })}
        </ul>
        <Card padding="none" className="overflow-x-auto max-md:hidden">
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
      </Section>

      <Section tone="surface" label="Pet sitting prices">
        <SectionTitle eyebrow="While you are away">Pet sitting at home</SectionTitle>
        <ul className="grid gap-md md:grid-cols-2" data-testid="sitting-prices">
          {SITTING.map((svc) => {
            const p = cfg.prices[svc.key]
            return (
              <li key={svc.key} data-service={svc.key}>
                <Card className="flex h-full flex-col gap-sm">
                  <h3 className="text-heading">{svc.name}</h3>
                  <p className="text-body text-secondary">{svc.blurb}</p>
                  <p className="mt-auto flex items-baseline gap-xs border-t border-default pt-sm">
                    <span className="font-serif text-price">{formatCents(p.oneOff)}</span>
                    <span className="text-small text-secondary">
                      {svc.unit}, extra dog +{formatCents(p.extraDogOneOff)}
                    </span>
                  </p>
                </Card>
              </li>
            )
          })}
        </ul>
        {session ? null : <MeetCta cta="pricing" />}
      </Section>

      <Section tone="tint" label="What every visit includes">
        <div className="grid gap-2xl md:grid-cols-5">
          <div className="md:col-span-2">
            <SectionTitle
              eyebrow="What your rate includes"
              lead="Our rates sit above the app marketplaces, deliberately. They pay for one accountable person who knows your dog, not whoever accepts the job that day."
            >
              Care you never have to wonder about
            </SectionTitle>
          </div>
          <ul className="flex flex-col md:col-span-3" data-testid="included">
            {included.map((i) => (
              <li key={i.title} className="flex flex-col gap-xs border-t border-accent py-md">
                <h3 className="text-heading">{i.title}</h3>
                <p className="text-body text-secondary">{i.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </Section>

      <Section label="Weekly cost">
        <SectionTitle>Your week, priced</SectionTitle>
        <QuoteWidget cfg={cfg} />
      </Section>

      <Section tone="surface" label="Extras and fees">
        <SectionTitle>Extras</SectionTitle>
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

      <Section label="Cancellations">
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
          Whatever you are not charged comes back to you as account credit, or as a refund to your card if you prefer. If we miss a visit, or the weather
          cancels it, you are never charged: you are credited in full, and you can choose a card refund instead.
        </p>
      </Section>

      <Section tone="surface" label="Plans and credit">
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
          <a href="/rates" className="inline-flex min-h-tap items-center text-body underline underline-offset-4">
            Printable rate sheet and terms
          </a>
        </p>
      </Section>

      <ClosingBand session={session} title={session?.role === 'owner' ? 'Ready for the next walk?' : 'Begin with an introduction.'} />
    </>
  )
}
