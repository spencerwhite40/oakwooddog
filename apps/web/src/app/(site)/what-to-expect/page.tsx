import type { Metadata } from 'next'
import { Card } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { ClosingBand, MeetCta, PageTitle, Section, SectionTitle } from '@/components/site/Chrome'
import { PhotoPlaceholder } from '@/components/site/Placeholder'

export const metadata: Metadata = {
  title: 'What to expect',
  description: 'What happens on every walk, what you see in the app, and what we ask of you.',
  alternates: { canonical: '/what-to-expect' },
}

const TIMELINE = [
  { title: 'Booked', body: 'You choose a time a walker can take and see the full price before you pay. Your walk goes on the board for an approved Oakwood walker.' },
  { title: 'Walker assigned', body: "A walker takes your walk. You see their first name and photo, and you can message them." },
  { title: 'Arrived', body: 'You get a notice the moment your walker reaches your door.' },
  { title: 'Walking', body: 'Follow the route on the map while the walk happens. A photo arrives at the halfway point.' },
  { title: 'Drop-off', body: 'Your dog is home. You get a drop-off photo and a note from your walker.' },
]

/** M-05 */
export default async function WhatToExpectPage() {
  const [cfg, session] = await Promise.all([getConfig(), getSession().catch(() => null)])
  return (
    <>
      <Section>
        <PageTitle
          eyebrow="What to expect"
          title="Every walk, accounted for"
          lead="Every walk follows the same five steps, and you see each one as it happens, wherever you are."
        />
      </Section>

      <Section label="A walk, step by step" className="pt-0">
        <SectionTitle>A walk, step by step</SectionTitle>
        <ol className="flex flex-col gap-md border-l border-accent pl-md">
          {TIMELINE.map((t) => (
            <li key={t.title} className="flex flex-col gap-xs">
              <h3 className="text-heading">{t.title}</h3>
              <p className="max-w-prose text-body text-secondary">{t.body}</p>
            </li>
          ))}
        </ol>
      </Section>

      <Section tone="surface" label="In the app" id="after">
        <SectionTitle>What you see in the app</SectionTitle>
        <div className="grid items-center gap-lg md:grid-cols-2">
          <div className="grid grid-cols-2 gap-sm">
            <PhotoPlaceholder label="Halfway photo of a dog on its walk" />
            <PhotoPlaceholder label="Drop-off photo of a dog back home" />
          </div>
          <ul className="flex list-disc flex-col gap-xs pl-lg text-body">
            <li>The walk status, with the time each step happened.</li>
            <li>The route on a map, live during the walk.</li>
            <li>The halfway and drop-off photos and your walker&apos;s note.</li>
            <li>Every past walk, with its route, notes and photos.</li>
          </ul>
        </div>
      </Section>

      <Section label="What we ask of you" id="what-we-ask">
        <SectionTitle>What we ask of you</SectionTitle>
        <ul className="grid gap-md md:grid-cols-3">
          <li>
            <Card className="flex h-full flex-col gap-xs">
              <h3 className="text-heading">Home access</h3>
              <p className="text-body text-secondary">
                Tell us how your walker gets in: a lockbox, a door code, a hidden key. These details are encrypted and shown only to the walker on your walk, until{' '}
                {cfg.access.revealWindowHoursAfterWalk} hours after it.
              </p>
            </Card>
          </li>
          <li>
            <Card className="flex h-full flex-col gap-xs">
              <h3 className="text-heading">Your dog&apos;s profile</h3>
              <p className="text-body text-secondary">Health, habits, your vet, and anything your walker should know. Keep vaccine records current.</p>
            </Card>
          </li>
          <li>
            <Card className="flex h-full flex-col gap-xs">
              <h3 className="text-heading">Notes for each walk</h3>
              <p className="text-body text-secondary">Leave a note when something changes: a new leash, a sore paw, a gate left open.</p>
            </Card>
          </li>
        </ul>
        {session ? null : <MeetCta cta="what-to-expect" />}
      </Section>

      <ClosingBand session={session} />
    </>
  )
}
