import type { Metadata } from 'next'
import { Card } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { ClosingBand, PageTitle, Section, SectionTitle } from '@/components/site/Chrome'

export const metadata: Metadata = {
  title: 'How we choose walkers',
  description: 'Every walker is an Oakwood resident, approved by us and trained before they can take walks.',
  alternates: { canonical: '/how-we-choose-walkers' },
}

/** M-04. No names, photos, or counts of real walkers are published. */
export default async function HowWeChoosePage() {
  const [cfg, session] = await Promise.all([getConfig(), getSession().catch(() => null)])
  const steps = [
    { title: 'They apply', body: 'Walkers tell us who they are and where they live. Walkers live in Oakwood.' },
    { title: 'We approve them', body: 'We review each person and approve them ourselves before they can take any walk.' },
    {
      title: 'They finish training',
      body: `Every walker completes our training and passes its quiz (pass mark ${cfg.training.passPct}%). When the training changes, they take it again before taking new walks.`,
    },
    { title: 'They sign the walker terms', body: 'The terms cover safe handling, home access, and how walkers work with us as independent contractors.' },
  ]
  return (
    <>
      <Section>
        <PageTitle title="How we choose walkers" lead="Oakwood residents caring for Oakwood dogs." />
      </Section>

      <Section tone="tint" label="Our promise" className="pt-0">
        <SectionTitle>Walkers who live here</SectionTitle>
        <p className="max-w-prose text-body">
          Every walker is an Oakwood resident who works with us as an independent contractor. Your walker is a neighbor who knows the streets your dog walks.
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
          Walkers pick up walks from our board, so you cannot choose one. You can ask us to change walkers at any time. Messages with your walker stay in the app.
        </p>
      </Section>

      <ClosingBand session={session} />
    </>
  )
}
