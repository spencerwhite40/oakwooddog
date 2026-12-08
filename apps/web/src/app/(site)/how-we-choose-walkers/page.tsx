import type { Metadata } from 'next'
import { Card } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { ClosingBand, MeetCta, PageTitle, Section, SectionTitle } from '@/components/site/Chrome'

export const metadata: Metadata = {
  title: 'How we choose walkers',
  description: 'How we approve and train every walker before they take a single walk.',
  alternates: { canonical: '/how-we-choose-walkers' },
}

/** M-04. No names, photos, or counts of real walkers are published. */
export default async function HowWeChoosePage() {
  const [cfg, session] = await Promise.all([getConfig(), getSession().catch(() => null)])
  const steps = [
    { title: 'They apply', body: 'They tell us who they are, where they live and why they want to walk. Only Oakwood residents can walk with us.' },
    { title: 'We approve them ourselves', body: 'We review every person and approve them by hand. Nobody takes a walk until we have said yes.' },
    {
      title: 'They finish training',
      body: `Every walker completes our training and passes its quiz with at least ${cfg.training.passPct}%. When the training changes, they take it again before taking new walks.`,
    },
    { title: 'They sign the walker terms', body: 'The terms cover safe handling, home access, and how walkers work with us as independent contractors.' },
  ]
  return (
    <>
      <Section>
        <PageTitle
          eyebrow="Our walkers"
          title="How we choose walkers"
          lead={cfg.solo.enabled ? 'Every visit is made by our founder. Anyone who joins us will meet the same standard first.' : 'Every walker lives in Oakwood, and every one is approved by us.'}
        />
      </Section>

      <Section tone="tint" label="Our promise" className="pt-0 md:pt-0">
        <SectionTitle>{cfg.solo.enabled ? 'Who cares for your dog' : 'Walkers who live here'}</SectionTitle>
        <p className="max-w-prose text-body">
          {cfg.solo.enabled
            ? 'Our founder makes every visit, so the person you meet at your introduction is the person at your door, every time. Anyone who joins us in future will meet every standard on this page before caring for a single dog.'
            : 'Every walker is an Oakwood resident who works with us as an independent contractor. Your walker is a neighbor who knows the streets your dog walks, not a stranger sent from across town.'}
        </p>
      </Section>

      <Section label="How walkers are approved">
        <SectionTitle>How walkers are approved</SectionTitle>
        <ol className="grid gap-md md:grid-cols-2">
          {steps.map((s, i) => (
            <li key={s.title}>
              <Card className="flex h-full flex-col gap-sm">
                <span className="font-serif text-price">{i + 1}</span>
                <h3 className="text-heading">{s.title}</h3>
                <p className="text-body text-secondary">{s.body}</p>
              </Card>
            </li>
          ))}
        </ol>
        <p>
          <a href="/safety" className="text-body underline underline-offset-4">
            What the training covers
          </a>
        </p>
      </Section>

      <Section tone="surface" label="What you see">
        <SectionTitle>What you see once a walker takes your walk</SectionTitle>
        <ul className="flex list-disc flex-col gap-xs pl-lg text-body">
          <li>Their photo and first name.</li>
          <li>How many walks they have done with us.</li>
          <li>A chat with them in the app, for anything about the walk.</li>
        </ul>
        <p className="max-w-prose text-body">
          Walkers take walks from our board, so you cannot pick one in advance. You can ask us to change walkers at any time. Messages with your walker stay in the app.
        </p>
        {session ? null : <MeetCta cta="walkers" />}
      </Section>

      <ClosingBand session={session} />
    </>
  )
}
