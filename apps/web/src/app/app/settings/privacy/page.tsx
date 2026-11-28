import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadPrivacy } from '@/lib/privacy'
import { PrivacyView } from '@/components/privacy/PrivacyView'

export const metadata = { title: 'Privacy' }
export const dynamic = 'force-dynamic'

/** O-20 privacy: download your data and delete your account (P-18). */
export default async function OwnerPrivacyPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const s = await requireRole('owner')
  const { msg } = await searchParams
  const cfg = await getConfig()
  const st = await loadPrivacy(s.userId)
  return (
    <>
      <h1 className="font-serif text-title">Privacy</h1>
      <p className="text-body text-secondary">
        Read how we use your information in our{' '}
        <a href="/privacy" className="underline underline-offset-4">
          privacy policy
        </a>
        .
      </p>
      <PrivacyView st={st} msg={msg} eraseDays={cfg.deletion.eraseAfterDays} settingsPath="/app/settings/privacy" />
    </>
  )
}
