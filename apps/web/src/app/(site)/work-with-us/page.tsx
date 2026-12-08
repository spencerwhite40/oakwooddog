import type { Metadata } from 'next'
import { formatRate } from '@opc/core'
import { Card } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { PageTitle, Section, SectionTitle } from '@/components/site/Chrome'
import { FaqAccordion } from '@/components/site/FaqAccordion'
import { WalkerInterestForm } from '@/components/site/WalkerInterestForm'
import type { Faq } from '@/content/faq'

export const metadata: Metadata = {
  title: 'Become a walker',
  description: 'Walk dogs in your own neighborhood. For Oakwood residents, working as independent contractors.',
  alternates: { canonical: '/work-with-us' },
}

/** M-09 and WP-1.5. Pay figures: the hourly band only. No promise of walks or income. */
export default async function WorkWithUsPage() {
  const cfg = await getConfig()
  const band = `${formatRate(cfg.pay.bandMinCentsPerHr)} to ${formatRate(cfg.pay.bandMaxCentsPerHr)}`
  const requirements = [
    'You live in Oakwood.',
    'You are an adult and can show a government photo ID.',
    'You have a smartphone that can run the walker app.',
    'You finish our training and pass its quiz.',
    'You sign the walker terms.',
  ]
  const walkerFaq: Faq[] = [
    {
      id: 'walker-employee',
      group: 'walkers',
      q: 'Am I an employee?',
      a: 'No. You work as an independent contractor. You choose which walks to take and when, and you handle your own taxes. We send a year-end tax form where the law requires it.',
    },
    {
      id: 'walker-how-many',
      group: 'walkers',
      q: 'How many walks will I get?',
      a: 'We cannot promise any number of walks or any income. Walks appear on the board as owners book them, and you take the ones you want.',
    },
    {
      id: 'walker-paid',
      group: 'walkers',
      q: 'How am I paid?',
      a: 'Each walk shows its total pay and hourly rate before you take it. Pay for the walks you completed is sent to your bank through Stripe every week.',
    },
    {
      id: 'walker-cant-make-it',
      group: 'walkers',
      q: "What if I can't make a walk I took?",
      a: `Release it at least ${cfg.penalties.lateCancelHours} hours ahead at no cost. Later releases and missed walks carry a fee and a strike, as the walker terms explain.`,
    },
  ]
  return (
    <>
      <Section className="py-2xl">
        <PageTitle
          title="Walk dogs in your own neighborhood"
          lead="Choose your walks, on your schedule, as an independent contractor. Pay is shown on every walk before you take it."
        />
        {cfg.solo.enabled ? (
          <p className="max-w-prose border-l border-accent pl-md text-body text-secondary" data-testid="solo-hiring-note">
            Today our founder makes every visit, so we are not taking on walkers just yet. If you live in Oakwood and love dogs, leave your details below: you will be the first we call when we grow.
          </p>
        ) : null}
        <div>
          <a href="#apply" className="inline-flex min-h-tap items-center text-body underline underline-offset-4">
            {cfg.solo.enabled ? 'Leave your details' : 'Apply now'}
          </a>
        </div>
      </Section>

      <Section tone="surface" label="How pay works">
        <SectionTitle>How pay works</SectionTitle>
        <div className="grid gap-md md:grid-cols-3">
          <Card className="flex flex-col gap-xs">
            <h3 className="text-heading">Hourly rates</h3>
            <p className="text-body text-secondary">
              Walks pay <span className="font-serif text-price text-primary">{band}</span>
            </p>
          </Card>
          <Card className="flex flex-col gap-xs">
            <h3 className="text-heading">Shown up front</h3>
            <p className="text-body text-secondary">Every walk shows its total pay and hourly rate before you take it. Rates can rise as the walk gets closer.</p>
          </Card>
          <Card className="flex flex-col gap-xs">
            <h3 className="text-heading">Locked when you take it</h3>
            <p className="text-body text-secondary">The pay shown when you take a walk does not go down.</p>
          </Card>
        </div>
        <p className="max-w-prose text-small text-secondary">
          You work as an independent contractor, not an employee. We do not guarantee any number of walks or any income.
        </p>
      </Section>

      <Section label="Requirements">
        <div className="grid gap-lg md:grid-cols-2">
          <div className="flex flex-col gap-sm">
            <SectionTitle>What you need</SectionTitle>
            <ul className="flex list-disc flex-col gap-xs pl-lg text-body">
              {requirements.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
          <div className="flex flex-col gap-sm">
            <SectionTitle>Your schedule</SectionTitle>
            <p className="text-body">
              There are no set shifts. Open walks appear on a board in the app, and you take the ones that fit your day. You can set your free times and the walks you want
              offered to you.
            </p>
            <SectionTitle>Training</SectionTitle>
            <p className="text-body">
              Before your first walk you finish a short training in the app and pass its quiz ({cfg.training.passPct}% to pass). It covers the app, safe handling, home
              access, photos and emergencies.
            </p>
          </div>
        </div>
      </Section>

      <Section tone="surface" label="Walker questions">
        <SectionTitle>Walker questions</SectionTitle>
        <FaqAccordion items={walkerFaq} />
      </Section>

      <Section id="apply" tone="tint" label="Apply">
        <SectionTitle>Apply now</SectionTitle>
        <p className="max-w-prose text-body">Tell us a little about yourself. We read every note and reply by email.</p>
        <Card padding="lg">
          <WalkerInterestForm />
        </Card>
      </Section>
    </>
  )
}
