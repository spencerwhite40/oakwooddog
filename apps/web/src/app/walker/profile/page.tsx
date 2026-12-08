import { Avatar, Card } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadProfile } from '@/lib/walker'
import { PageHead, StatTile } from '@/components/walker/WalkerParts'

export const metadata = { title: 'Profile' }

const pct = (v: number | null | undefined) => (v == null ? 'Not yet' : `${Math.round(Number(v))}%`)

/**
 * W-11 profile. Owners see only the photo, first name and walk count; there is no bio or public profile.
 * Ratings and the reliability numbers are private to the walker and the Oakwood team.
 */
export default async function ProfilePage() {
  const s = await requireRole('walker')
  const owner = s.role === 'admin'
  const who = owner ? 'Clients' : 'Owners'
  const cfg = await getConfig()
  const { status, stats } = await loadProfile(s.userId, cfg)
  const name = status?.firstName ?? s.firstName ?? 'Walker'
  const walks = stats?.walk_count ?? 0
  return (
    <>
      <PageHead title="Profile" />
      <Card as="section" aria-labelledby="seen-h" className="flex flex-col gap-md">
        <h2 id="seen-h" className="text-heading">
          What {who.toLowerCase()} see
        </h2>
        <div className="flex items-center gap-md">
          <Avatar name={name} size="lg" />
          <div className="flex flex-col">
            <span className="text-heading">{name}</span>
            <span className="text-small text-secondary">
              {walks} {walks === 1 ? 'walk' : 'walks'} with Oakwood
            </span>
          </div>
        </div>
        <p className="text-small text-secondary">{who} see your photo, your first name and how many walks you have done. Nothing else.</p>
        {!status?.avatarPath ? <p className="text-small text-secondary">You can add a photo in the walker phone app. Until then {who.toLowerCase()} see your initial.</p> : null}
      </Card>
      <section aria-labelledby="mine-h" className="flex flex-col gap-sm">
        <h2 id="mine-h" className="text-heading">
          Just for you
        </h2>
        <p className="text-small text-secondary">{owner ? 'Only you see these.' : 'Only you and the Oakwood team see these.'}</p>
        <div className="grid grid-cols-2 gap-sm md:grid-cols-4">
          <StatTile
            label={owner ? 'Client rating' : 'Owner rating'}
            value={stats?.rating_avg != null ? stats.rating_avg.toFixed(1) : 'Not yet'}
            note={stats?.rating_count ? `from ${stats.rating_count} ${stats.rating_count === 1 ? 'rating' : 'ratings'}` : undefined}
          />
          <StatTile label="On time" value={pct(stats?.on_time_pct)} />
          <StatTile label="Completed" value={pct(stats?.completion_pct)} note="Walks you kept" />
          <StatTile label="Reliability" value={pct(stats?.reliability_pct)} note="No late releases or misses" />
        </div>
      </section>
    </>
  )
}
