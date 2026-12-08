import { Banner } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadIntake } from '@/server/intake'
import { HouseholdAccessForm, HouseholdCareForm, HouseholdDetailsForm } from '@/components/intake/HouseholdForms'

export const metadata = { title: 'Household and home access' }

/** O-14 household and home access (WP-2.3, WP-2.5): address, emergency contact, vet and access, each saved on its own. */
export default async function HouseholdPage() {
  const s = await requireRole('owner')
  const data = await loadIntake(s.userId)
  if (!data) {
    return <Banner tone="error" title="We could not find your household">Sign out and back in, or contact us and we will sort it out.</Banner>
  }
  const cfg = await getConfig()
  const h = data.household
  const firstVet = data.dogs.find((d) => d.vetName)
  const area =
    h.area.kind === 'inside'
      ? 'In our neighborhood.'
      : h.area.kind === 'outside'
        ? 'Your home is just outside our service area, so each visit has an added fee.'
        : null
  return (
    <>
      <div className="flex flex-col gap-xs">
        <h1 className="font-serif text-title">Household and home access</h1>
        <p className="max-w-prose text-body text-secondary">
          Keep these up to date so your walker can get in, and so we can reach you or your vet if something comes up.
        </p>
        {h.address1 ? (
          <p className="text-small text-secondary">
            {[h.address1, h.address2, h.city, h.state, h.zip].filter(Boolean).join(', ')}
            {h.area.kind === 'outside' && h.distanceMiles != null ? `, about ${h.distanceMiles.toFixed(1)} miles from Oakwood` : ''}.{area ? ` ${area}` : ''}
          </p>
        ) : null}
      </div>
      <HouseholdDetailsForm household={h} />
      <HouseholdCareForm household={h} vetName={firstVet?.vetName ?? ''} vetPhone={firstVet?.vetPhone ?? ''} />
      <HouseholdAccessForm initial={data.access} revealHours={cfg.access.revealWindowHoursAfterWalk} />
    </>
  )
}
