import type { Metadata } from 'next'
import { Banner, Card } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { PageTitle, Section } from '@/components/site/Chrome'
import { ContactForm } from '@/components/site/ContactForm'
import { areaCopy } from '@/content/area'

export const metadata: Metadata = {
  title: 'Contact',
  description: 'Send Oakwood Pet Care a message. We reply by email.',
  alternates: { canonical: '/contact' },
}

/** M-11 and G4. The form opens a support ticket. Urgent problems during a walk go through Report a problem. */
export default async function ContactPage() {
  const [cfg, session] = await Promise.all([getConfig(), getSession().catch(() => null)])
  const days = cfg.support.replyBusinessDays
  return (
    <>
      <Section>
        <PageTitle title="Contact us" lead={`Send us a message and we reply by email within ${days} business day${days === 1 ? '' : 's'}.`} />
      </Section>
      <Section label="Contact form" className="pt-0 md:pt-0">
        <div className="grid gap-lg md:grid-cols-3">
          <Card padding="lg" className="md:col-span-2">
            <ContactForm name={session?.firstName ?? ''} email={session?.email ?? ''} />
          </Card>
          <div className="flex flex-col gap-md">
            <Banner tone="warning" title="Something wrong during a walk?">
              Use Report a problem in the app. It reaches our on-call person right away. If anyone is in danger, call 911 first.
            </Banner>
            <Card className="flex flex-col gap-xs">
              <h2 className="text-heading">Where we work</h2>
              <p className="text-body text-secondary">
                {areaCopy(cfg).sentence}{' '}
                <a href="/service-area" className="underline underline-offset-4">
                  Check your address
                </a>
              </p>
            </Card>
            <Card className="flex flex-col gap-xs">
              <h2 className="text-heading">Common questions</h2>
              <p className="text-body text-secondary">
                Many answers are already on the{' '}
                <a href="/faq" className="underline underline-offset-4">
                  questions page
                </a>
                .
              </p>
            </Card>
          </div>
        </div>
      </Section>
    </>
  )
}
