import { CircleCheck, Clock } from 'lucide-react'
import { Badge, Card, buttonClasses } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadWalkerStatus } from '@/lib/walker'
import { when } from '@/lib/walkerFormat'
import { PageHead } from '@/components/walker/WalkerParts'

export const metadata = { title: 'Documents' }

type Row = { key: string; title: string; ok: boolean; status: string; body: string; href?: string; action?: string; flag?: boolean }

/**
 * W-12 documents: where each one stands. The agreement re-sign is live here, and the payout account
 * (WP-6.1, Stripe Connect) links to its setup. Tax details live with Stripe; we show only whether they are in.
 */
export default async function DocumentsPage() {
  const s = await requireRole('walker')
  const cfg = await getConfig()
  const st = await loadWalkerStatus(s.userId, cfg)
  if (!st) return <PageHead title="Documents" lead="We could not find your walker profile." />
  // The database may hand back a plain date or a full timestamp; either way, an unreadable value counts as no date.
  const bgRaw = st.backgroundCheckDate ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(st.backgroundCheckDate)) ? `${st.backgroundCheckDate}T12:00:00Z` : String(st.backgroundCheckDate)) : null
  const bg = bgRaw && !Number.isNaN(bgRaw.getTime()) ? bgRaw : null
  const bgOld = bg ? Date.now() - bg.getTime() > 365 * 86_400_000 : false
  const rows: Row[] = [
    {
      key: 'agreement',
      title: 'Walker agreement',
      ok: st.agreementCurrent,
      status: st.agreementCurrent ? `Version ${st.agreementVersion} signed` : st.agreementVersion ? 'New version to sign' : 'Not signed',
      body: st.agreementSignedAt ? `Signed ${when(new Date(st.agreementSignedAt))}${st.agreementSignedName ? ` as ${st.agreementSignedName}` : ''}.` : 'Sign before your first walk.',
      href: '/walker/agreement',
      action: st.agreementCurrent ? 'Read it again' : 'Read and sign',
      flag: !st.agreementCurrent,
    },
    {
      key: 'training',
      title: 'Training certificate',
      ok: st.trainingCurrent,
      status: st.trainingCurrent ? 'Passed' : 'Not passed yet',
      body: st.trainingCompletedAt && st.trainingCurrent ? `Passed ${when(new Date(st.trainingCompletedAt))}.` : 'Pass the quiz to open the board.',
      href: '/walker/training',
      action: st.trainingCurrent ? 'Review the modules' : 'Start training',
      flag: !st.trainingCurrent,
    },
    {
      key: 'background',
      title: 'ID and background check',
      ok: !!bg && !bgOld,
      status: bg ? (bgOld ? 'Due for renewal' : 'On file') : 'With the Oakwood team',
      body: bg ? `Checked ${new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric', year: 'numeric' }).format(bg)}.` : 'We run this as part of your approval and will reach out if we need anything.',
      flag: bgOld,
    },
    {
      key: 'payout',
      title: 'Payout account',
      ok: st.payoutsEnabled,
      status: st.payoutsEnabled ? 'Ready' : st.stripeConnected ? 'Waiting on details' : 'Not set up yet',
      body: st.payoutsEnabled ? 'Your weekly payouts go to this account.' : 'Connect a bank account through Stripe before your first payout. Your earnings are safe until then.',
      href: '/walker/payout',
      action: st.payoutsEnabled ? 'See payout account' : st.stripeConnected ? 'Finish setup' : 'Set up payouts',
      flag: !st.payoutsEnabled,
    },
    {
      key: 'tax',
      title: 'Tax form',
      ok: st.payoutsEnabled,
      status: st.payoutsEnabled ? 'On file with Stripe' : 'Comes with payout setup',
      body: 'You give your tax details to Stripe when you set up payouts, and Stripe sends your 1099 each January. We never ask for them by email or text.',
    },
  ]
  return (
    <>
      <PageHead title="Documents" lead="Your agreement, training and payout setup in one place." />
      <ul className="flex flex-col gap-sm">
        {rows.map((r) => (
          <Card as="li" key={r.key} className="flex flex-col gap-sm">
            <div className="flex flex-wrap items-center justify-between gap-sm">
              <h2 className="text-heading">{r.title}</h2>
              <Badge tone={r.ok ? 'success' : r.flag ? 'warning' : 'neutral'} icon={r.ok ? CircleCheck : Clock}>
                {r.status}
              </Badge>
            </div>
            <p className="text-body text-secondary">{r.body}</p>
            {r.href && r.action ? (
              <a href={r.href} className={`${buttonClasses(r.flag ? 'primary' : 'secondary', 'lg')} self-start`}>
                {r.action}
              </a>
            ) : null}
          </Card>
        ))}
      </ul>
    </>
  )
}
