'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth'
import { withUser, type Tx } from '@/lib/db'
import { auditShape, promotionForm, type PromotionFormValues } from './adminPromotionForm'
import { PROMOTION_SELECT, type PromotionRow } from './adminQuote'
import { fail, issuesToFields, type ActionResult } from './adminTypes'

const one = async (c: Tx, id: string) => (await c.query(`${PROMOTION_SELECT} where p.id = $1`, [id])).rows[0] as PromotionRow | undefined

/** D-19: create or edit a promotion. Promotions lower the base price only (E1 step 3). Every change is audited. */
export async function savePromotion(values: PromotionFormValues): Promise<ActionResult<{ id: string }>> {
  const s = await requireAdmin()
  const parsed = promotionForm.safeParse(values)
  if (!parsed.success) return fail('Check the highlighted fields.', issuesToFields(parsed.error.issues))
  const v = parsed.data
  try {
    const id = await withUser(s.userId, async (c) => {
      const serviceIds = (await c.query(`select id from public.services where code = any ($1::text[]) order by code`, [v.services])).rows.map((r) => r.id)
      const cols = [v.code, v.name, v.kind, v.value, serviceIds, v.tiers, v.startsAt, v.endsAt, v.maxRedemptions, v.newCustomersOnly]
      if (!v.id) {
        const id = (
          await c.query(
            `insert into public.promotions (code, name, kind, value, service_ids, tiers, starts_at, ends_at, max_redemptions, new_customers_only)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
            cols,
          )
        ).rows[0].id as string
        await c.query(`select public.write_audit('promotion_create', 'promotion', $1, null, $2, null)`, [id, auditShape((await one(c, id))!)])
        return id
      }
      const before = await one(c, v.id)
      if (!before) return null
      await c.query(
        `update public.promotions set code = $1, name = $2, kind = $3, value = $4, service_ids = $5, tiers = $6, starts_at = $7, ends_at = $8,
           max_redemptions = $9, new_customers_only = $10 where id = $11`,
        [...cols, v.id],
      )
      await c.query(`select public.write_audit('promotion_update', 'promotion', $1, $2, $3, null)`, [v.id, auditShape(before), auditShape((await one(c, v.id))!)])
      return v.id
    })
    if (!id) return fail('That promotion no longer exists.')
    revalidatePath('/admin/promotions')
    return { ok: true, data: { id } }
  } catch (e) {
    if ((e as { code?: string }).code === '23505') return fail('Check the highlighted fields.', { code: 'That code is already used' })
    throw e
  }
}

/** End a promotion now. It stays in the list with its redemption count; codes are never reused. */
export async function endPromotion(id: string, reason?: string): Promise<ActionResult> {
  const s = await requireAdmin()
  if (!z.string().uuid().safeParse(id).success) return fail('That promotion no longer exists.')
  const done = await withUser(s.userId, async (c) => {
    const before = await one(c, id)
    if (!before) return false
    await c.query(`update public.promotions set active = false, ends_at = least(coalesce(ends_at, now()), now()) where id = $1`, [id])
    await c.query(`select public.write_audit('promotion_end', 'promotion', $1, $2, $3, $4)`, [id, auditShape(before), auditShape((await one(c, id))!), reason?.trim().slice(0, 500) || null])
    return true
  })
  if (!done) return fail('That promotion no longer exists.')
  revalidatePath('/admin/promotions')
  return { ok: true }
}
