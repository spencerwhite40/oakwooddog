'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth'
import { withUser } from '@/lib/db'
import { fail, issuesToFields, type ActionResult } from './adminTypes'

/**
 * D-14 blackout dates: days with no bookable times (the booking page offers none and checkout refuses them).
 * Walks already booked on the day are not touched; the admin handles those from the schedule. Audited.
 */

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date')
const blackoutInput = z.object({ date, reason: z.string().trim().min(2, 'Say why the day is closed').max(200) })

export async function saveBlackout(raw: unknown): Promise<ActionResult<{ bookedWalks: number }>> {
  const s = await requireAdmin()
  const v = blackoutInput.safeParse(raw)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  const booked = await withUser(s.userId, async (c) => {
    const before = (await c.query(`select date::text, reason from public.blackout_dates where date = $1`, [v.data.date])).rows[0] ?? null
    await c.query(
      `insert into public.blackout_dates (date, reason, created_by) values ($1, $2, $3) on conflict (date) do update set reason = excluded.reason`,
      [v.data.date, v.data.reason, s.userId],
    )
    await c.query(`select public.write_audit('blackout_save', 'blackout_date', $1, $2, $3, null)`, [v.data.date, before, { date: v.data.date, reason: v.data.reason }])
    return Number(
      (
        await c.query(
          `select count(*)::int n from public.shifts
            where state in ('open', 'claimed') and (scheduled_start at time zone 'America/New_York')::date = $1::date`,
          [v.data.date],
        )
      ).rows[0].n,
    )
  })
  revalidatePath('/admin/calendar')
  return { ok: true, data: { bookedWalks: booked } }
}

export async function removeBlackout(raw: unknown): Promise<ActionResult> {
  const s = await requireAdmin()
  const d = date.safeParse(raw)
  if (!d.success) return fail('Pick a date')
  const removed = await withUser(s.userId, async (c) => {
    const row = (await c.query(`delete from public.blackout_dates where date = $1 returning date::text, reason`, [d.data])).rows[0]
    if (row) await c.query(`select public.write_audit('blackout_remove', 'blackout_date', $1, $2, null, null)`, [d.data, row])
    return Boolean(row)
  })
  if (!removed) return fail('That date is not on the list.')
  revalidatePath('/admin/calendar')
  return { ok: true }
}
