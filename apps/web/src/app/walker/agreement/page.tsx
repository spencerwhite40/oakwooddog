import { Banner, Card } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadLegal } from '@/lib/legal'
import { loadWalkerStatus } from '@/lib/walker'
import { when } from '@/lib/walkerFormat'
import { AgreementForm } from '@/components/walker/AgreementForm'
import { PageHead, Prose } from '@/components/walker/WalkerParts'

export const metadata = { title: 'Walker agreement' }

/** A-10 walker agreement (WP-3.4). Signing records the version before the first claim. */
export default async function AgreementPage() {
  const s = await requireRole('walker')
  const cfg = await getConfig()
  const [doc, status] = await Promise.all([loadLegal('walker-terms', cfg), loadWalkerStatus(s.userId, cfg)])
  const required = status?.agreementRequiredVersion ?? doc.version
  return (
    <>
      <PageHead title={doc.title} lead={`Version ${required}. Read it through, then sign at the bottom.`} />
      {!doc.reviewed ? <Banner tone="warning">This agreement is a draft until an attorney reviews it.</Banner> : null}
      <Card padding="lg">
        <Prose html={doc.html} />
      </Card>
      {status?.agreementCurrent ? (
        <Banner tone="success" title="Signed">
          You signed version {status.agreementVersion}
          {status.agreementSignedName ? ` as ${status.agreementSignedName}` : ''}
          {status.agreementSignedAt ? ` on ${when(new Date(status.agreementSignedAt))}` : ''}.
        </Banner>
      ) : (
        <Card as="section" aria-labelledby="sign-h" className="flex flex-col gap-md">
          <h2 id="sign-h" className="text-heading">
            Sign version {required}
          </h2>
          {status?.agreementVersion ? <p className="text-body text-secondary">You signed version {status.agreementVersion} before. The terms changed, so please sign again.</p> : null}
          <AgreementForm version={required} defaultName={status?.firstName ?? ''} />
        </Card>
      )}
    </>
  )
}
