import type { Metadata } from 'next'
import { Card } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { ClosingBand, PageTitle, Section, SectionTitle } from '@/components/site/Chrome'
import { ContentSlot } from '@/components/site/Placeholder'

export const metadata: Metadata = {
  title: 'Safety and trust',
  description: 'How walkers are approved and trained, what happens in an emergency or bad weather, and how we protect your home access details.',
  alternates: { canonical: '/safety' },
}

const link = 'inline-flex min-h-tap items-center text-body underline underline-offset-4'

/** M-07. Every claim here is true today and links to its policy. No insurance or bonding line: no launch flag is on. */
export default async function SafetyPage() {
  const [cfg, session] = await Promise.all([getConfig(), getSession().catch(() => null)])
  const training = [
    'Safe handling: collar or harness check, leash always on, no off-leash time.',
    'No dog parks unless you allow them, and no contact with other dogs on solo walks.',
    'Home access: never share or photograph codes, and lock up when leaving.',
    'Photos show your dog and the walk only, never the inside of your home.',
    'What to do in an emergency, and how weather holds work.',
  ]
  return (
    <>
      <Section>
        <PageTitle
          eyebrow="Safety"
          title="Your dog, your home, your key."
          lead="What we do to earn your trust, with the policy behind each point."
        />
      </Section>

      <Section label="Walker approval" className="pt-0 md:pt-0">
        <div className="grid gap-lg md:grid-cols-2">
          <div className="flex flex-col gap-sm">
            <SectionTitle>How walkers are approved</SectionTitle>
            <p className="text-body">
              {cfg.solo.enabled
                ? 'Our founder makes every visit, so the person you meet at your introduction is the person at your door, every time. Anyone who joins us in future will meet every standard on this page before caring for a single dog.'
                : 'Every walker is an Oakwood resident who works with us as an independent contractor. We approve each one ourselves before they can take walks, and they sign our walker terms.'}
            </p>
            <p>
              <a href="/how-we-choose-walkers" className={link}>
                How we choose walkers
              </a>
            </p>
          </div>
          <div className="flex flex-col gap-sm">
            <SectionTitle>Training</SectionTitle>
            <p className="text-body">
              Walkers finish our training and pass its quiz with at least {cfg.training.passPct}% before their first walk. It covers:
            </p>
            <ul className="flex list-disc flex-col gap-xs pl-lg text-body">
              {training.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
            <p>
              <a href="/walker-terms" className={link}>
                Walker terms
              </a>
            </p>
          </div>
        </div>
      </Section>

      <Section tone="surface" label="Emergencies and weather">
        <div className="grid gap-md md:grid-cols-2">
          <Card className="flex flex-col gap-sm">
            <h2 className="font-serif text-title">If something goes wrong</h2>
            <p className="text-body">
              Every walk screen in the walker app has a Report a problem button. An urgent report alerts us right away. If it is not answered within {cfg.incidents.ackMinutes}{' '}
              minutes, it goes to our on-call phone. If a person is in danger, the walker calls 911 first.
            </p>
            <p className="text-body">If your dog is hurt or ill, we call you. We use the emergency vet from your dog&apos;s profile if we cannot reach you.</p>
          </Card>
          <Card className="flex flex-col gap-sm">
            <h2 className="font-serif text-title">Bad weather</h2>
            <p className="text-body">
              When weather makes walking unsafe, we place a weather hold. Walks inside it are cancelled, you are not charged, and you are credited in full, or refunded to your
              card if you prefer.
            </p>
            <p>
              <a href="/cancellation" className={link}>
                Cancellation policy
              </a>
            </p>
          </Card>
        </div>
      </Section>

      <Section label="Privacy">
        <SectionTitle>Your home and your data</SectionTitle>
        <ul className="flex list-disc flex-col gap-xs pl-lg text-body">
          <li>
            Door and key details are encrypted, shown only to the walker on your walk from when they take it until {cfg.access.revealWindowHoursAfterWalk} hours after, and
            never sent in chat.
          </li>
          <li>The walker app records location only during an active walk, from arrival until drop-off.</li>
          <li>Messages with your walker stay in the app.</li>
          <li>You can download a copy of your data or delete your account from account settings.</li>
        </ul>
        <ContentSlot id="P-4" title="insurance and screening">
          Add a line here only once it is true: the insurance you hold (Operator Guide OG-B-04) and the walker screening step you use (OG-B-13). The site blocks these
          words until then. This box never shows on the live site.
        </ContentSlot>
        <p>
          <a href="/privacy" className={link}>
            Privacy policy
          </a>
        </p>
      </Section>

      <ClosingBand session={session} />
    </>
  )
}
