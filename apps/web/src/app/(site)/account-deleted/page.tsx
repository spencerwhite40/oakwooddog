import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { Card } from '@opc/ui'
import { PageTitle, Section } from '@/components/site/Chrome'

export const metadata: Metadata = { title: 'Account closed', robots: { index: false } }

/** After P-18. Public, because the person is signed out by then. The refund note comes only from our redirect. */
export default async function AccountDeletedPage({ searchParams }: { searchParams: Promise<{ refund?: string }> }) {
  const { refund } = await searchParams
  const cents = refund && /^\d{1,7}$/.test(refund) ? Number(refund) : 0
  return (
    <>
      <Section>
        <PageTitle title="Your account is closed" lead="Thank you for being part of Oakwood. We have signed you out." />
      </Section>
      <Section label="What happens next" className="pt-0 md:pt-0">
        <Card className="flex flex-col gap-sm">
          {cents > 0 ? <p className="text-body">We are refunding {formatCents(cents)} of unused credit to your card. It can take 5 to 10 days to show.</p> : null}
          {refund === 'manual' ? <p className="text-body">Our team will refund your unused credit by hand and email you when it is done.</p> : null}
          <p className="text-body">We erase your personal details after the waiting period and email you when that is done. If you change your mind before then, contact us.</p>
          <a href="/contact" className="min-h-tap text-body underline underline-offset-4">
            Contact us
          </a>
        </Card>
      </Section>
    </>
  )
}
