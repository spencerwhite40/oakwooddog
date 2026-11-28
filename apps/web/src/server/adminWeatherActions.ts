'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { fail, issuesToFields, type ActionResult } from './adminTypes'
import { declareHold, liftHold, localInputToUtc, parseZips, previewHold, type HoldPreview } from './weatherHolds'

const holdInput = z.object({
  starts: z.string().trim().min(1, 'Pick when the hold starts'),
  ends: z.string().trim().min(1, 'Pick when the hold ends'),
  zips: z.string().trim().max(200).default(''),
  reason: z.string().trim().max(300).default(''),
})
export type HoldFormInput = z.input<typeof holdInput>

type Parsed = { starts: Date; ends: Date; zips: string[] | null; reason: string }

async function parse(input: HoldFormInput): Promise<{ ok: true; v: Parsed } | { ok: false; r: ActionResult<never> }> {
  const v = holdInput.safeParse(input)
  if (!v.success) return { ok: false, r: fail('Check the highlighted fields.', issuesToFields(v.error.issues)) }
  const tz = (await getConfig()).timezone
  const starts = localInputToUtc(v.data.starts, tz)
  const ends = localInputToUtc(v.data.ends, tz)
  const fields: Record<string, string> = {}
  if (!starts) fields.starts = 'Pick a date and time'
  if (!ends) fields.ends = 'Pick a date and time'
  if (starts && ends && ends <= starts) fields.ends = 'The hold must end after it starts'
  const { zips, bad } = parseZips(v.data.zips)
  if (bad.length) fields.zips = `Use 5-digit ZIP codes (check ${bad.slice(0, 3).join(', ')})`
  if (Object.keys(fields).length) return { ok: false, r: fail('Check the highlighted fields.', fields) }
  return { ok: true, v: { starts: starts!, ends: ends!, zips, reason: v.data.reason } }
}

/** D-04: what a hold would cancel, and the notices, before it is declared. */
export async function previewWeatherHold(input: HoldFormInput): Promise<ActionResult<HoldPreview>> {
  const s = await requireAdmin()
  const p = await parse(input)
  if (!p.ok) return p.r
  return { ok: true, data: await previewHold(s.userId, p.v.starts, p.v.ends, p.v.zips) }
}

export async function declareWeatherHold(input: HoldFormInput): Promise<ActionResult<{ holdId: string; cancelled: number; creditedCents: number }>> {
  const s = await requireAdmin()
  const p = await parse(input)
  if (!p.ok) return p.r
  if (p.v.reason.length < 3) return fail('Check the highlighted fields.', { reason: 'Give a reason, for example the weather alert' })
  const r = await declareHold(s.userId, p.v.starts, p.v.ends, p.v.reason, p.v.zips)
  if (!r.ok) return fail(r.message, r.code === 'REASON_REQUIRED' ? { reason: r.message } : r.code === 'INVALID_INPUT' ? { ends: r.message } : undefined)
  revalidatePath('/admin/weather')
  revalidatePath('/admin/schedule')
  revalidatePath('/admin')
  return { ok: true, data: { holdId: r.data.hold_id, cancelled: r.data.cancelled, creditedCents: r.data.credited_cents } }
}

const liftInput = z.object({ holdId: z.string().uuid(), reason: z.string().trim().min(3, 'Say why the hold is lifted').max(300) })

export async function liftWeatherHold(input: z.input<typeof liftInput>): Promise<ActionResult> {
  const s = await requireAdmin()
  const v = liftInput.safeParse(input)
  if (!v.success) return fail('Check the highlighted fields.', issuesToFields(v.error.issues))
  const r = await liftHold(s.userId, v.data.holdId, v.data.reason)
  if (!r.ok) return fail(r.message)
  revalidatePath('/admin/weather')
  return { ok: true }
}
