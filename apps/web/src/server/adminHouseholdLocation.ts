'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { withService } from '@/lib/db'
import { classify, geocode } from '@/lib/geocode'
import { syncAddressTask } from './intake'
import { fail, type ActionResult } from './adminTypes'

const input = z.discriminatedUnion('mode', [
  z.object({ householdId: z.string().uuid(), mode: z.literal('retry') }),
  z.object({
    householdId: z.string().uuid(),
    mode: z.literal('manual'),
    lat: z.coerce.number().min(-90).max(90),
    lng: z.coerce.number().min(-180).max(180),
  }),
])
export type ConfirmLocationInput = z.input<typeof input>

/**
 * Places a client's home on the map so booking opens for them: try the map lookup again, or set the point by
 * hand (from a map app: long-press the house and copy the two numbers). Area and distance are worked out the
 * same way as for a looked-up address, so the out-of-area fee applies exactly as it would have.
 */
export async function confirmHouseholdLocation(raw: ConfirmLocationInput): Promise<ActionResult<{ inServiceArea: boolean; distanceMiles: number | null }>> {
  const s = await requireAdmin()
  const v = input.safeParse(raw)
  if (!v.success) return fail('Enter a latitude and longitude, for example 39.7181 and -84.1766.')
  const cfg = await getConfig()
  const h = await withService(
    async (c) => (await c.query(`select id, address1, address2, city, state, zip from public.households where id = $1`, [v.data.householdId])).rows[0],
  )
  if (!h) return fail('We could not find that household.')
  const address = [h.address1, h.address2, `${h.city}, ${h.state} ${h.zip}`].filter(Boolean).join(', ')
  const geo = v.data.mode === 'manual' ? { lat: v.data.lat, lng: v.data.lng, label: 'Set by hand' } : await geocode(address, cfg)
  const a = classify(geo, cfg)
  if (!a.located) return fail('The map still cannot place this address. Set the point by hand instead.')
  await withService(async (c) => {
    await c.query(`update public.households set lat = $2, lng = $3, distance_miles_from_oakwood = $4, in_service_area = $5 where id = $1`, [
      h.id,
      a.lat,
      a.lng,
      a.distanceMiles,
      a.inServiceArea ?? false,
    ])
    await c.query(
      `insert into public.audit_log (actor_id, action, entity, entity_id, reason) values ($1, 'household_location_confirmed', 'household', $2, $3)`,
      [s.userId, h.id, v.data.mode === 'manual' ? `Set by hand: ${a.lat}, ${a.lng}` : 'Map lookup retried'],
    )
  })
  await syncAddressTask(h.id, true, address)
  revalidatePath('/admin/customers')
  revalidatePath('/admin/tasks')
  return { ok: true, data: { inServiceArea: a.inServiceArea ?? false, distanceMiles: a.distanceMiles } }
}
