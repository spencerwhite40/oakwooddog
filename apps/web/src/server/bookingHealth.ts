import 'server-only'
import { withService } from '@/lib/db'

export type BookingHealth = {
  solo: boolean
  /** Walkers the booking guard can use right now (active, not paused, with hours and a home). */
  usableWalkers: number
  /** In solo mode: what the walking admin is missing. */
  missing: ('hours' | 'home' | 'walker_profile')[]
}

/**
 * Can customers book anything? Every open time needs a walker with working hours and a home location. In
 * solo mode that is the walking admin alone, so a missing piece there means nothing is bookable at all.
 */
export async function bookingHealth(): Promise<BookingHealth> {
  return withService(async (c) => {
    const solo = Boolean((await c.query(`select (public.cfg('solo', 'enabled') #>> '{}')::boolean as on`)).rows[0]?.on)
    const usable = (
      await c.query(
        `select count(*)::int n from public.profiles p join public.walker_profiles w on w.user_id = p.id
          where public.is_walker_account(p.id) and public.walker_claim_block_core(p.id) is null and not w.paused
            and w.home_lat is not null and w.home_lng is not null
            and exists (select 1 from public.availability a where a.walker_id = p.id)`,
      )
    ).rows[0].n as number
    const missing: BookingHealth['missing'] = []
    if (solo) {
      const me = (
        await c.query(
          `select w.user_id, w.home_lat, (select count(*)::int from public.availability a where a.walker_id = w.user_id) hours
             from public.walker_profiles w where w.user_id = public.solo_walker_id()`,
        )
      ).rows[0]
      if (!me) missing.push('walker_profile')
      else {
        if (!me.hours) missing.push('hours')
        if (me.home_lat == null) missing.push('home')
      }
    }
    return { solo, usableWalkers: usable, missing }
  })
}
