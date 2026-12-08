'use server'

import { getConfig } from '@/lib/config'
import { placeAddress } from '@/lib/geocode'
import { searchAddresses, type OakwoodAddress } from '@/lib/oakwoodAddresses'
import { clientIp, underLimit } from '@/lib/rateLimit'
import { has } from '@/lib/env'

export type AreaAnswer =
  | { kind: 'inside'; label?: string }
  | { kind: 'outside'; feeCents: number }
  | { kind: 'notOakwood' }
  | { kind: 'unknown'; message: string }

/** G-20 service-area checker. With Oakwood homes only, a home off the City of Oakwood list gets a polite no. */
export async function checkAddress(address: string): Promise<AreaAnswer> {
  const a = String(address ?? '').trim().slice(0, 200)
  if (a.length < 5) return { kind: 'unknown', message: 'Enter a street address.' }
  const ip = await clientIp()
  if (has.db() && !(await underLimit('area_check', ip, 30, 3600))) {
    return { kind: 'unknown', message: 'Too many checks. Try again in an hour.' }
  }
  const cfg = await getConfig()
  const p = await placeAddress(a, cfg)
  if (p.oakwood) return { kind: 'inside', label: p.label ?? undefined }
  if (cfg.service.oakwoodOnly) return { kind: 'notOakwood' }
  if (!p.located) return { kind: 'unknown', message: "We couldn't find that address. Ask us on the introduction form and we'll check it." }
  return p.inServiceArea ? { kind: 'inside' } : { kind: 'outside', feeCents: cfg.surcharges.outOfAreaCents }
}

export type AddressSuggestion = Pick<OakwoodAddress, 'id' | 'label' | 'line' | 'unit' | 'zip'>

/** Address suggestions while someone types. The list is public record, so no sign-in is needed. */
export async function suggestAddresses(query: string): Promise<AddressSuggestion[]> {
  const q = String(query ?? '').slice(0, 120)
  if (q.trim().length < 2) return []
  return searchAddresses(q, 8).map(({ id, label, line, unit, zip }) => ({ id, label, line, unit, zip }))
}
