import 'server-only'
import data from '@/data/oakwood-addresses.json'

/**
 * Every address in the City of Oakwood, from Ohio's statewide address points (LBRS, Montgomery County).
 * Rebuild with scripts/build-oakwood-addresses.py. Each home comes with its own map point, so an address
 * picked from this list never needs a geocoder.
 */
export type OakwoodAddress = { id: number; line: string; unit: string; zip: string; lat: number; lng: number; label: string }

const SUFFIX: Record<string, string> = {
  AVENUE: 'AVE', AV: 'AVE', ROAD: 'RD', DRIVE: 'DR', COURT: 'CT', LANE: 'LN', PLACE: 'PL', CIRCLE: 'CIR', BOULEVARD: 'BLVD',
  STREET: 'ST', TERRACE: 'TER', PARKWAY: 'PKWY', TRAIL: 'TRL', SQUARE: 'SQ', ALLEY: 'ALY',
  NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W',
}
const UNIT_WORDS = new Set(['APT', 'APARTMENT', 'UNIT', 'STE', 'SUITE', '#', 'NO'])
/** The city, state and ZIP that people add after the street, which the list does not need. */
const TAIL = /,?\s*(OAKWOOD|DAYTON|KETTERING)?\s*,?\s*(OH|OHIO)?\s*,?\s*(4541[0-9](-\d{4})?)?\s*(USA|US|UNITED STATES)?\s*$/

export function normalize(s: string): string {
  return s
    .toUpperCase()
    .replace(/[.]/g, '')
    .replace(TAIL, '')
    .replace(/[^A-Z0-9# ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => SUFFIX[w] ?? w)
    .join(' ')
}

type Row = OakwoodAddress & { key: string; street: string; num: string; unitKey: string }

let rows: Row[] | null = null
function all(): Row[] {
  if (rows) return rows
  rows = (data.rows as [string, string, string, number, number][]).map(([line, unit, zip, lat, lng], id) => {
    const key = normalize(line)
    const [num, ...rest] = key.split(' ')
    return {
      id,
      line,
      unit,
      zip,
      lat,
      lng,
      label: unit ? `${line}, ${unit}` : line,
      key,
      num: num ?? '',
      street: rest.join(' '),
      unitKey: unit.replace(/^\D+\s*/, '').toUpperCase(),
    }
  })
  return rows
}

const strip = ({ key: _k, street: _s, num: _n, unitKey: _u, ...a }: Row): OakwoodAddress => a

/** Suggestions while someone types: "25 won" finds 252 Wonderly Ave; "wonderly" lists that street. */
export function searchAddresses(query: string, limit = 8): OakwoodAddress[] {
  const q = normalize(String(query ?? '').slice(0, 120))
  if (q.length < 2) return []
  const [first, ...rest] = q.split(' ')
  const out: Row[] = []
  if (/^\d+$/.test(first!)) {
    const street = rest.filter((w) => !UNIT_WORDS.has(w)).join(' ')
    for (const r of all()) {
      if (!r.num.startsWith(first!)) continue
      if (street && !r.street.startsWith(street) && !r.street.split(' ').some((w) => w.startsWith(street))) continue
      out.push(r)
    }
    // Exact house numbers first, then the shorter ones (252 before 2520).
    out.sort((a, b) => Number(b.num === first) - Number(a.num === first) || a.num.length - b.num.length)
  } else {
    for (const r of all()) if (r.street.startsWith(q) || r.street.split(' ').some((w) => w.startsWith(q))) out.push(r)
  }
  return out.slice(0, limit).map(strip)
}

export function addressById(id: number): OakwoodAddress | null {
  const r = Number.isInteger(id) ? all()[id] : undefined
  return r ? strip(r) : null
}

/**
 * Finds the Oakwood home a typed address means, or null when it is not in Oakwood. "252 Wonderly Avenue,
 * Dayton, OH 45419" and "252 wonderly ave" both match. A building with units needs the unit, unless it was
 * given separately.
 */
export function matchAddress(address: string, unit = ''): OakwoodAddress | null {
  const n = normalize(address)
  const u = normalize(unit).replace(/^(APT|APARTMENT|UNIT|STE|SUITE|#|NO)\s*/, '')
  let hits = all().filter((r) => n === r.key || n.startsWith(r.key + ' '))
  // "252 Wonderly" without the Ave still counts, as long as only one street fits.
  if (!hits.length) {
    hits = all().filter((r) => {
      const bare = r.key.replace(/ (AVE|RD|DR|CT|LN|PL|CIR|BLVD|ST|TER|WAY|PKWY|TRL|SQ|ALY)$/, '')
      return n === bare || n.startsWith(bare + ' ')
    })
    if (new Set(hits.map((r) => r.key)).size > 1) hits = []
  }
  if (!hits.length) return null
  // The longest street match wins (so "10 Oakwood Ave" never matches inside "10 Oakwood Ave Unit 2" wrongly).
  const best = hits.filter((r) => r.key.length === Math.max(...hits.map((h) => h.key.length)))
  const after = n.slice(best[0]!.key.length).trim().replace(/^(APT|APARTMENT|UNIT|STE|SUITE|#|NO)\s*/, '')
  const want = (u || after).replace(/^#/, '')
  if (want) return strip(best.find((r) => r.unitKey === want) ?? best.find((r) => !r.unit) ?? best[0]!)
  return strip(best.find((r) => !r.unit) ?? best[0]!)
}

export const oakwoodAddressCount = () => all().length
