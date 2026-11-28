import 'server-only'
import { ErrorCode, err, ok, type Result } from '@opc/core'
import { z } from 'zod'
import type { Session } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { withService, withUser } from '@/lib/db'
import { underLimit } from '@/lib/rateLimit'
import { repriceShift } from '@/lib/walkerJobs'

/**
 * O-10 My walkers and P-08 quick view (WP-5.7). Owners see a walker's first name, photo and walk count, never
 * ratings or contact details, and cannot pick or request a walker (skeleton O-10). Blocking keeps the walker
 * off this household's walks: the claim function and the board already refuse blocked pairs, and any walk the
 * walker holds now is released with no penalty to them.
 */

export type MyWalker = { id: string; firstName: string; householdWalks: number; totalWalks: number; lastWalkAt: string | null; blocked: boolean }

export async function listMyWalkers(s: Session): Promise<MyWalker[]> {
  return withUser(s.userId, async (c) =>
    (await c.query(`select * from public.owner_my_walkers()`)).rows.map((r) => ({
      id: r.walker_id,
      firstName: r.first_name ?? 'Walker',
      householdWalks: r.household_walks,
      totalWalks: r.total_walks,
      lastWalkAt: r.last_walk_at ? new Date(r.last_walk_at).toISOString() : null,
      blocked: r.blocked,
    })),
  )
}

const input = z.object({ walkerId: z.string().uuid() })

export async function blockWalker(s: Session, raw: unknown, now = new Date()): Promise<Result<{ released: number }>> {
  const i = input.safeParse(raw)
  if (!i.success) return err(ErrorCode.INVALID_INPUT, 'We could not find that walker.')
  if (!(await underLimit('block_walker', s.userId, 20, 3600))) return err(ErrorCode.RATE_LIMITED, 'Too many changes. Wait a little and try again.')
  // Only a walker who has walked for this household, or holds one of its walks, can be blocked from here.
  const known = (await listMyWalkers(s)).find((w) => w.id === i.data.walkerId)
  if (!known) return err(ErrorCode.NOT_FOUND, 'We could not find that walker.')
  if (known.blocked) return ok({ released: 0 })
  const cfg = await getConfig()
  // Service role: blocks have no owner insert policy, and releasing a claimed walk is a system step.
  return withService(async (c) => {
    const hh = (await c.query(`select id from public.households where owner_id = $1 limit 1`, [s.userId])).rows[0]?.id as string | undefined
    if (!hh) return err(ErrorCode.NOT_FOUND, 'We could not find your household.')
    await c.query(`insert into public.household_walker_blocks (household_id, walker_id, blocked_by) values ($1, $2, 'owner') on conflict do nothing`, [hh, i.data.walkerId])
    const held = (
      await c.query(`select id from public.shifts where household_id = $1 and walker_id = $2 and state = 'claimed' and scheduled_start > $3 order by scheduled_start for update`, [
        hh,
        i.data.walkerId,
        now,
      ])
    ).rows
    for (const sh of held) {
      const r = (await c.query(`select public.system_release_shift($1, 'owner_blocked') r`, [sh.id])).rows[0].r
      if (!r.ok) throw new Error(`release failed: ${r.message}`)
      await repriceShift(c, sh.id, now, cfg)
    }
    await c.query(`insert into public.audit_log (actor_id, action, entity, entity_id, after) values ($1, 'owner_block_walker', 'household', $2, $3)`, [
      s.userId,
      hh,
      { walker_id: i.data.walkerId, released_shifts: held.map((h) => h.id) },
    ])
    return ok({ released: held.length })
  })
}

export async function unblockWalker(s: Session, raw: unknown): Promise<Result<true>> {
  const i = input.safeParse(raw)
  if (!i.success) return err(ErrorCode.INVALID_INPUT, 'We could not find that walker.')
  // Service role: blocks have no owner delete policy. Only a block the owner made is lifted here.
  return withService(async (c) => {
    const hh = (await c.query(`select id from public.households where owner_id = $1 limit 1`, [s.userId])).rows[0]?.id as string | undefined
    if (!hh) return err(ErrorCode.NOT_FOUND, 'We could not find your household.')
    const r = await c.query(`delete from public.household_walker_blocks where household_id = $1 and walker_id = $2 and blocked_by = 'owner'`, [hh, i.data.walkerId])
    if (!r.rowCount) return err(ErrorCode.NOT_FOUND, 'That block was set by our team. Contact support to change it.')
    await c.query(`insert into public.audit_log (actor_id, action, entity, entity_id, after) values ($1, 'owner_unblock_walker', 'household', $2, $3)`, [s.userId, hh, { walker_id: i.data.walkerId }])
    return ok(true)
  })
}
