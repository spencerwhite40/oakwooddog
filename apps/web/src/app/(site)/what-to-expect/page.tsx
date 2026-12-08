import type { Metadata } from 'next'
import { Card, cx } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { ClosingBand, MeetCta, PageTitle, Section, SectionTitle } from '@/components/site/Chrome'
import { SitePhoto } from '@/components/site/SitePhoto'
import { sitePhotosByPlacement } from '@/server/siteMedia'

export const metadata: Metadata = {
  title: 'What to expect',
  description: 'What happens on every walk, what you see in the app, and what we ask of you.',
  alternates: { canonical: '/what-to-expect' },
}

const timeline = (solo: boolean) => [
  { title: 'Booked', body: 'You choose a time and see the full price before you pay.' },
  solo
    ? { title: 'Confirmed', body: 'Your time is confirmed straight away, and you can message us about anything before the day.' }
    : { title: 'Walker assigned', body: 'You see your walker\'s first name and photo, and can message them.' },
  { title: 'Arrived', body: 'An alert the moment they reach your door.' },
  { title: 'Walking', body: 'The route, live on a map, and a photo at the halfway point.' },
  { title: 'Drop-off', body: 'Your dog is home. A photo and a note follow.' },
]

/** M-05 */
export default async function WhatToExpectPage() {
  const [cfg, session, photos] = await Promise.all([getConfig(), getSession().catch(() => null), sitePhotosByPlacement()])
  const solo = cfg.solo.enabled
  return (
    <>
      <Section>
        <PageTitle
          eyebrow="Every walk"
          title="What to expect"
          lead="The same five steps, every time, and you see each one as it happens."
        />
      </Section>

      <Section label="A walk, step by step" className="pt-0 md:pt-0">
        <SectionTitle>A walk, step by step</SectionTitle>
        <ol className="flex flex-col gap-md border-l border-accent pl-md">
          {timeline(solo).map((t) => (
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
          <div className={cx('grid grid-cols-2 gap-sm', !photos.walks[0] && !photos.visits[0] && 'max-md:hidden')}>
            <SitePhoto photo={photos.walks[0]} shape="portrait" label="walks" />
            <SitePhoto photo={photos.walks[1] ?? photos.visits[0]} shape="portrait" label="home again" />
          </div>
          <ul className="flex list-disc flex-col gap-xs pl-lg text-body">
            <li>The walk status, with the time each step happened.</li>
            <li>The route on a map, live during the walk.</li>
            <li>The halfway and drop-off photos, with {solo ? 'a personal note' : 'your walker’s note'}.</li>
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
                Tell us how {solo ? 'we get' : 'your walker gets'} in: a lockbox, a door code, a hidden key. These details are encrypted and shown only for your visit, until{' '}
                {cfg.access.revealWindowHoursAfterWalk} hours after it.
              </p>
            </Card>
          </li>
          <li>
            <Card className="flex h-full flex-col gap-xs">
              <h3 className="text-heading">Your dog&apos;s profile</h3>
              <p className="text-body text-secondary">Health, habits, your vet, and anything we should know. Keep vaccine records current.</p>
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
