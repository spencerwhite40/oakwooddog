import type { Metadata } from 'next'
import { Card } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { ClosingBand, MeetCta, PageTitle, Section, SectionTitle } from '@/components/site/Chrome'

export async function generateMetadata(): Promise<Metadata> {
  const cfg = await getConfig()
  return cfg.solo.enabled
    ? {
        title: 'Who cares for your dog',
        description: 'Every visit is made by our founder: the person you meet at your introduction is the person at your door.',
        alternates: { canonical: '/how-we-choose-walkers' },
      }
    : {
        title: 'How we choose walkers',
        description: 'How we approve and train every walker before they take a single walk.',
        alternates: { canonical: '/how-we-choose-walkers' },
      }
}

/** M-04. No names, photos, or counts of real walkers are published. */
export default async function HowWeChoosePage() {
  const [cfg, session] = await Promise.all([getConfig(), getSession().catch(() => null)])
  const solo = cfg.solo.enabled
  const steps = [
    { title: 'They apply', body: 'They tell us who they are, where they live and why they want to walk. Only Oakwood residents can walk with us.' },
    { title: 'We approve them ourselves', body: 'We review every person and approve them by hand. Nobody takes a walk until we have said yes.' },
    {
      title: 'They finish training',
      body: `Every walker completes our training and passes its quiz with at least ${cfg.training.passPct}%. When the training changes, they take it again before taking new walks.`,
    },
    { title: 'They sign the walker terms', body: 'The terms cover safe handling, home access, and how walkers work with us as independent contractors.' },
  ]
  // What an owner sees on every visit: the same in both modes, worded for who makes the visit.
  const visit = [
    'A message the moment we arrive at your door.',
    'The walk on a live map, as it happens.',
    'A photo report once your dog is home and settled.',
    'A private chat in the app, for anything at all.',
  ]
  return (
    <>
      <Section>
        <PageTitle
          eyebrow={solo ? 'Your dog’s companion' : 'Our walkers'}
          title={solo ? 'The person at your door' : 'How we choose walkers'}
          lead={
            solo
              ? 'Every visit is made by our founder. The person you meet at your introduction is the person who walks your dog, lets themselves in, and sends you the report, every single time.'
              : 'Every walker lives in Oakwood, and every one is approved by us.'
          }
        />
      </Section>

      {solo ? (
        <>
          <Section tone="tint" label="One familiar face">
            <div className="grid gap-xl md:grid-cols-2">
              <SectionTitle eyebrow="Why it matters">One familiar face</SectionTitle>
              <div className="flex max-w-prose flex-col gap-md text-body">
                <p>Dogs settle with people they know. A single, familiar companion means your dog is greeted by name, walked at the pace they like, and never handed to a stranger on a busy day.</p>
                <p>It means fewer people with access to your home, and one person who already knows its quirks: the sticky lock, the cat who must stay in, the neighbor’s gate.</p>
              </div>
            </div>
          </Section>

          <Section tone="surface" label="On every visit">
            <SectionTitle eyebrow="On every visit">Nothing left to wonder</SectionTitle>
            <ul className="grid gap-md md:grid-cols-2">
              {visit.map((v) => (
                <li key={v} className="border-t border-accent pt-md text-body">
                  {v}
                </li>
              ))}
            </ul>
            {session ? null : <MeetCta cta="walkers" />}
          </Section>

          <Section label="If we grow">
            <SectionTitle eyebrow="Looking ahead">If we ever grow</SectionTitle>
            <p className="max-w-prose text-body text-secondary">
              Should anyone join us, they will live in Oakwood, be approved personally by our founder, complete our training and pass its quiz with at least {cfg.training.passPct}%, and sign our
              terms before caring for a single dog.{' '}
              <a href="/safety" className="underline underline-offset-4">
                How we keep every visit safe
              </a>
            </p>
          </Section>
        </>
      ) : (
        <>
          <Section tone="tint" label="Our promise" className="pt-0 md:pt-0">
            <SectionTitle>Walkers who live here</SectionTitle>
            <p className="max-w-prose text-body">
              Every walker is an Oakwood resident who works with us as an independent contractor. Your walker is a neighbor who knows the streets your dog walks, not a stranger sent from across
              town.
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
              <a href="/safety" className="inline-flex min-h-tap items-center text-body underline underline-offset-4">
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
        </>
      )}

      <ClosingBand session={session} />
    </>
  )
}
