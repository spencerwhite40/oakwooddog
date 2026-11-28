'use server'

import { revalidatePath } from 'next/cache'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { underLimit } from '@/lib/rateLimit'
import { chooseHoldOption, type ChoiceInput, type ChoiceResult } from './weatherHolds'

/** O-18 / P-19 Confirm choice. */
export async function chooseWeatherOption(input: ChoiceInput): Promise<ChoiceResult> {
  const s = await requireRole('owner')
  if (!(await underLimit('weather_choice', s.userId, 20, 3600))) return { ok: false, code: 'RATE_LIMITED', message: 'Too many tries. Wait a few minutes and try again.' }
  const r = await chooseHoldOption(s, input, await getConfig())
  if (r.ok) {
    revalidatePath('/app')
    revalidatePath('/app/credit')
    revalidatePath(`/app/walks/${input.shiftId}/hold`)
  }
  return r
}
