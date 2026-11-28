'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { loadConfig, rowsToOverrides } from '@opc/config'
import { requireAdmin } from '@/lib/auth'
import { clearConfigCache } from '@/lib/config'
import { withUser, type Tx } from '@/lib/db'
import { applySection, CONFIG_KEYS, type ConfigKey } from './adminConfigForm'
import { fail, issuesToFields, type ActionResult } from './adminTypes'

async function liveConfig(c: Tx) {
  const rows = (await c.query(`select key, value from public.config`)).rows as { key: string; value: unknown }[]
  return loadConfig(rowsToOverrides(rows))
}

function afterConfigChange() {
  clearConfigCache()
  revalidatePath('/admin/pricing')
  // Public pages read prices from config on each render; refresh the cached ones.
  revalidatePath('/', 'layout')
}

const sectionInput = z.object({
  key: z.enum(CONFIG_KEYS as [ConfigKey, ...ConfigKey[]]),
  fields: z.record(z.string().max(200), z.string().max(5000)),
  reason: z.string().trim().max(500).optional(),
})

/**
 * WP-2.10: save one config section. The new value is validated with the config schema over the whole config,
 * written to the `config` table (which overlays the @opc/config defaults), and audited with old and new values.
 */
export async function saveConfigSection(key: string, fields: Record<string, string>, reason?: string): Promise<ActionResult> {
  const s = await requireAdmin()
  const input = sectionInput.safeParse({ key, fields, reason })
  if (!input.success) return fail('That section cannot be edited.')
  const out = await withUser(s.userId, async (c): Promise<ActionResult> => {
    // Lock the row so two admins saving at once apply in order.
    const row = (await c.query(`select value from public.config where key = $1 for update`, [input.data.key])).rows[0]
    const cfg = await liveConfig(c)
    const applied = applySection(cfg, input.data.key, input.data.fields)
    if (!applied.ok) return fail(applied.message, applied.fields)
    if (!applied.changed) return { ok: true }
    await c.query(
      `insert into public.config (key, value, updated_by, updated_at) values ($1, $2, $3, now())
       on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
      [input.data.key, JSON.stringify(applied.value), s.userId],
    )
    await c.query(`select public.write_audit('config_update', 'config', $1, $2, $3, $4)`, [
      input.data.key,
      JSON.stringify(row?.value ?? cfg[input.data.key]),
      JSON.stringify(applied.value),
      input.data.reason || 'pricing editor',
    ])
    return { ok: true }
  })
  if (out.ok) afterConfigChange()
  return out
}

const holidayInput = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date'),
  name: z.string().trim().min(2, 'Name the holiday').max(80),
})

/** D-14 holiday list, edited from the pricing page: holiday dates add the holiday surcharge. Audited. */
export async function saveHoliday(date: string, name: string): Promise<ActionResult> {
  const s = await requireAdmin()
  const input = holidayInput.safeParse({ date, name })
  if (!input.success) return fail('Check the highlighted fields.', issuesToFields(input.error.issues))
  await withUser(s.userId, async (c) => {
    const before = (await c.query(`select date::text, name from public.holidays where date = $1`, [input.data.date])).rows[0] ?? null
    await c.query(`insert into public.holidays (date, name) values ($1, $2) on conflict (date) do update set name = excluded.name`, [input.data.date, input.data.name])
    await c.query(`select public.write_audit('holiday_save', 'holiday', $1, $2, $3, null)`, [input.data.date, before, { date: input.data.date, name: input.data.name }])
  })
  revalidatePath('/admin/pricing')
  revalidatePath('/admin/calendar')
  return { ok: true }
}

export async function removeHoliday(date: string): Promise<ActionResult> {
  const s = await requireAdmin()
  const d = holidayInput.shape.date.safeParse(date)
  if (!d.success) return fail('Pick a date')
  const removed = await withUser(s.userId, async (c) => {
    const row = (await c.query(`delete from public.holidays where date = $1 returning date::text, name`, [d.data])).rows[0]
    if (row) await c.query(`select public.write_audit('holiday_remove', 'holiday', $1, $2, null, null)`, [d.data, row])
    return Boolean(row)
  })
  if (!removed) return fail('That date is not on the list.')
  revalidatePath('/admin/pricing')
  revalidatePath('/admin/calendar')
  return { ok: true }
}
