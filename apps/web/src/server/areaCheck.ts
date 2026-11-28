'use server'

import { getConfig } from '@/lib/config'
import { classify, geocode } from '@/lib/geocode'
import { clientIp, underLimit } from '@/lib/rateLimit'
import { has } from '@/lib/env'

export type AreaAnswer =
  | { kind: 'inside' }
  | { kind: 'outside'; feeCents: number }
  | { kind: 'unknown'; message: string }

/** G-20 service-area checker. Never a rejection: outside the area means the out-of-area fee (WP-1.4). */
export async function checkAddress(address: string): Promise<AreaAnswer> {
  const a = String(address ?? '').trim().slice(0, 200)
  if (a.length < 5) return { kind: 'unknown', message: 'Enter a street address.' }
  const ip = await clientIp()
  if (has.db() && !(await underLimit('area_check', ip, 30, 3600))) {
    return { kind: 'unknown', message: 'Too many checks. Try again in an hour.' }
  }
  const cfg = await getConfig()
  const area = classify(await geocode(a, cfg), cfg)
  if (!area.located) return { kind: 'unknown', message: "We couldn't find that address. Ask us on the meet and greet form and we'll check it." }
  return area.inServiceArea ? { kind: 'inside' } : { kind: 'outside', feeCents: cfg.surcharges.outOfAreaCents }
}
