import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadPrivacy } from '@/lib/privacy'
import { PageHead } from '@/components/walker/WalkerParts'
import { PrivacyView } from '@/components/privacy/PrivacyView'

export const metadata = { title: 'Privacy' }
export const dynamic = 'force-dynamic'

/** W-16 privacy settings for walkers: download your data and delete your account (P-18). */
export default async function WalkerPrivacyPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const s = await requireRole('walker')
  const { msg } = await searchParams
  const cfg = await getConfig()
  const st = await loadPrivacy(s.userId)
  return (
    <>
      <PageHead title="Privacy" lead="Get a copy of your data, or close your walker account." />
      <PrivacyView st={st} msg={msg} eraseDays={cfg.deletion.eraseAfterDays} settingsPath="/walker/settings/privacy" />
    </>
  )
}
