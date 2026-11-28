import { rpc } from '../../../packages/db/test/helpers'
import { HOME, q, type Owner } from './payments.fixtures'

/**
 * Drives a booked walk through the walker's SQL steps (claim, arrive, start, halfway, return, drop-off), as
 * the walker app would. `until` stops early so live-view tests can look at a walk under way.
 */
export type Step = 'claimed' | 'arrived' | 'walking' | 'halfway' | 'returned' | 'complete'
const ORDER: Step[] = ['claimed', 'arrived', 'walking', 'halfway', 'returned', 'complete']

async function must(p: Promise<{ ok: boolean; message?: string }>) {
  const r = await p
  if (!r.ok) throw new Error(r.message)
  return r
}

export async function runWalk(shiftId: string, walker: string, owner: Owner, until: Step = 'complete') {
  const upTo = (s: Step) => ORDER.indexOf(s) <= ORDER.indexOf(until)
  // The walk is booked days ahead; bring it to now so the walker's steps are in the right order in time.
  await q(`update public.shifts set scheduled_start = now() + interval '5 minutes' where id = $1`, [shiftId])
  const st = (await q(`select state from public.shifts where id = $1`, [shiftId]))[0].state
  if (st === 'open') await must(rpc(walker, 'claim_shift', [shiftId, 'board']))
  if (!upTo('arrived')) return
  await must(rpc(walker, 'mark_arrived', [shiftId, HOME.lat, HOME.lng, false]))
  const t0 = Date.now()
  const pts = [0, 1, 2, 3].map((i) => ({ lat: HOME.lat + i * 0.0005, lng: HOME.lng + i * 0.0004, recorded_at: new Date(t0 + i * 1000).toISOString() }))
  await must(rpc(walker, 'post_location_points', [shiftId, JSON.stringify(pts)]))
  if (!upTo('walking')) return
  await must(rpc(walker, 'mark_walk_started', [shiftId, false]))
  if (!upTo('halfway')) return
  await must(rpc(walker, 'submit_halfway', [shiftId, `${shiftId}/halfway.jpg`, 'Sniffed every tree.']))
  if (!upTo('returned')) return
  await must(rpc(walker, 'mark_returned', [shiftId]))
  if (!upTo('complete')) return
  const ratings = owner.dogs.map((d) => ({ dog_id: d, stars: 5, tags: ['calm'], note: 'Lovely on the leash.' }))
  await must(rpc(walker, 'submit_dropoff', [shiftId, `${shiftId}/dropoff.jpg`, 'Water bowl filled. Happy pup.', JSON.stringify(ratings)]))
}

export const walkerSession = (id: string) => ({ userId: id, role: 'walker' as const, status: 'active' as const, email: null, firstName: 'Wally' })
