import { Banner } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadIntake } from '@/server/intake'
import { IntakeWizard } from '@/components/intake/IntakeWizard'

export const metadata = { title: 'Set up your profile' }

/** A-05 owner intake wizard (WP-2.3). Progress is saved per step and resumes where the owner left off. */
export default async function WelcomePage() {
  const s = await requireRole('owner')
  const data = await loadIntake(s.userId)
  if (!data) {
    return <Banner tone="error" title="We could not find your household">Sign out and back in, or contact us and we will sort it out.</Banner>
  }
  const cfg = await getConfig()
  return (
    <>
      <div className="flex flex-col gap-xs">
        <h1 className="font-serif text-display">Welcome{s.firstName ? `, ${s.firstName}` : ''}</h1>
        <p className="max-w-prose text-body text-secondary">
          Eight short steps, and we save each one as you go, so you can stop and come back. Once every step is done, booking opens and your first walk is a few taps
          away.
        </p>
      </div>
      <IntakeWizard data={data} revealHours={cfg.access.revealWindowHoursAfterWalk} />
    </>
  )
}
