import { configSchema, type Config } from '@opc/config'
import { centsToDollars, dollarsToCents, issuesToFields, type FieldErrors } from './adminTypes'

/**
 * The pricing and config editor (WP-2.10, D-13) as data: each config section becomes a list of fields the
 * form renders, and the submitted strings become the section's new value. Validation is the config schema
 * itself, run over the whole config so cross-section rules (band min under band max) apply too.
 */
export type ConfigKey = Exclude<keyof Config, 'timezone'>
export type FieldKind = 'cents' | 'number' | 'boolean' | 'text' | 'json' | 'readonly'
export type ConfigField = {
  path: string
  label: string
  kind: FieldKind
  value: string
  help?: string
}
export type ConfigSection = { key: ConfigKey; title: string; help: string; fields: ConfigField[] }

export const SECTIONS: { key: ConfigKey; title: string; help: string }[] = [
  {
    key: 'prices',
    title: 'Visit prices',
    help: 'Changes apply to quotes from now on. Visits already booked keep their price.',
  },
  {
    key: 'surcharges',
    title: 'Surcharges',
    help: 'Added on top of the visit price. Promotions never lower these.',
  },
  {
    key: 'cancellation',
    title: 'Cancellation fees and walker bonus',
    help: 'Owner fees by notice given, and the bonus a walker earns when an owner cancels late.',
  },
  {
    key: 'credits',
    title: 'Credit rules',
    help: 'How returned money is kept and when an admin grant needs a typed confirmation.',
  },
  { key: 'recurring', title: 'Recurring plans', help: 'Plan minimums.' },
  {
    key: 'unclaimed',
    title: 'Unclaimed walks',
    help: 'When admin is alerted, the owner is told, and the walk is cancelled with full credit.',
  },
  {
    key: 'pay',
    title: 'Walker pay band and ramp',
    help: 'The pay engine inputs. The ramp is a list of hours out and cents per hour, most hours first.',
  },
  {
    key: 'penalties',
    title: 'Walker penalties',
    help: 'Late cancel and no-show deductions and the strike rule.',
  },
  { key: 'support', title: 'Support', help: 'Reply target in business days.' },
  {
    key: 'incidents',
    title: 'Incidents',
    help: 'Minutes before an unacknowledged incident escalates.',
  },
  {
    key: 'training',
    title: 'Walker training',
    help: 'Raising the version sends every walker back through training.',
  },
  {
    key: 'service',
    title: 'Service area',
    help: 'Oakwood homes only uses the official list of every City of Oakwood address. Turn it off to accept nearby homes again, with the out-of-area fee; the center and radius settings then appear here.',
  },
  {
    key: 'access',
    title: 'Home access',
    help: 'How long after a walk the walker can still see access details.',
  },
  { key: 'chat', title: 'Chat', help: 'How long after a walk the chat stays open.' },
  { key: 'geo', title: 'Walk tracking', help: 'Arrival and tracking thresholds.' },
  { key: 'routes', title: 'Route suggestions', help: 'Suggested route lengths.' },
  { key: 'retention', title: 'Data retention', help: 'Months to keep routes and chat.' },
  {
    key: 'deletion',
    title: 'Account deletion',
    help: 'Days before erasing, and years to keep money records.',
  },
  { key: 'payouts', title: 'Payouts', help: 'Payout weekday, 0 is Sunday.' },
]
export const CONFIG_KEYS = SECTIONS.map((s) => s.key)

const READONLY = new Set(['recurring.billing', 'routes.profile'])
const PRICE_LEAVES = new Set(['oneOff', 'recurring', 'extraDogOneOff', 'extraDogRecurring'])
const LABELS: Record<string, string> = {
  walk30: '30-minute walk',
  walk60: '60-minute walk',
  checkin15: '15-minute check-in',
  dropin30: 'Pet sitting drop-in visit',
  overnight: 'Pet sitting overnight stay',
  oneOff: 'one-time price',
  recurring: 'plan price',
  extraDogOneOff: 'second dog, one-time',
  extraDogRecurring: 'second dog, plan',
  maxDogs: 'most dogs per visit',
  minutes: 'minutes',
  sameDayCents: 'Same-day surcharge',
  sameDayHours: 'Same day means under this many hours',
  holidayCents: 'Holiday surcharge',
  outOfAreaCents: 'Out-of-area fee',
  serviceAreaMiles: 'Included service radius in miles',
  oakwoodOnly: 'Oakwood homes only (addresses must be on the City of Oakwood list)',
  adminGrantConfirmAboveCents: 'Typed confirmation for grants above',
}

const humanize = (k: string) => {
  const s = k
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/Cents( Per Hr)?$/i, '')
    .trim()
    .toLowerCase()
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function labelFor(path: string[]): string {
  return path
    .map((p, i) => {
      const l = LABELS[p]
      if (l) return i === 0 && path.length > 1 ? l : l.charAt(0).toUpperCase() + l.slice(1)
      return humanize(p)
    })
    .join(', ')
}

function kindFor(key: ConfigKey, path: string[], value: unknown): FieldKind {
  const dotted = [key, ...path].join('.')
  if (READONLY.has(dotted)) return 'readonly'
  if (Array.isArray(value)) return 'json'
  const leaf = path.at(-1) ?? ''
  if (typeof value === 'boolean') return 'boolean'
  if (key === 'prices' && PRICE_LEAVES.has(leaf)) return 'cents'
  if (/Cents(PerHr)?$/.test(leaf)) return 'cents'
  if (typeof value === 'number' || value === null) return 'number'
  return 'text'
}

function leaves(value: unknown, path: string[] = []): [string[], unknown][] {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.entries(value).flatMap(([k, v]) => leaves(v, [...path, k]))
  }
  return [[path, value]]
}

function display(kind: FieldKind, v: unknown): string {
  if (kind === 'cents') return centsToDollars(v as number)
  if (kind === 'json') return JSON.stringify(v)
  if (v === null || v === undefined) return ''
  return String(v)
}

/**
 * Fields that mean nothing in the current setup and are left off the form (they keep their stored value, since
 * applySection only changes submitted fields). With Oakwood homes only, the City list decides who is inside, so
 * the center point and radius are not used.
 */
function hiddenPaths(cfg: Config, key: ConfigKey): Set<string> {
  if (key === 'service' && cfg.service.oakwoodOnly)
    return new Set(['centerLat', 'centerLng', 'oakwoodRadiusMiles'])
  return new Set()
}

/** Sections about paying and managing other walkers. Hidden while the owner is the only walker. */
export const TEAM_ONLY: readonly ConfigKey[] = ['pay', 'penalties', 'training', 'payouts']

export function describeSection(cfg: Config, key: ConfigKey): ConfigSection {
  const meta = SECTIONS.find((s) => s.key === key)!
  const hidden = hiddenPaths(cfg, key)
  const fields = leaves(cfg[key])
    .filter(([path]) => !hidden.has(path.join('.')))
    .map(([path, v]): ConfigField => {
      const kind = kindFor(key, path, v)
      return {
        path: path.join('.'),
        label: labelFor(path),
        kind,
        value: display(kind, v),
        help:
          kind === 'cents'
            ? 'In dollars, for example 25 or 25.50'
            : kind === 'json'
              ? 'A list, written as JSON'
              : undefined,
      }
    })
  return { ...meta, fields }
}

function setPath(obj: Record<string, unknown>, path: string[], v: unknown) {
  let o = obj
  for (const p of path.slice(0, -1)) o = o[p] as Record<string, unknown>
  o[path.at(-1)!] = v
}

export type ApplyResult =
  | { ok: true; value: unknown; config: Config; changed: boolean }
  | { ok: false; message: string; fields: FieldErrors }

/** Submitted strings (by dotted path) to the section's new value, validated against the whole config. */
export function applySection(
  cfg: Config,
  key: ConfigKey,
  submitted: Record<string, string>,
): ApplyResult {
  const current = cfg[key]
  const next = structuredClone(current) as unknown as Record<string, unknown>
  const fields: FieldErrors = {}
  for (const [path, v] of leaves(current)) {
    const dotted = path.join('.')
    const kind = kindFor(key, path, v)
    if (kind === 'readonly' || !(dotted in submitted)) continue
    const raw = String(submitted[dotted] ?? '').trim()
    let parsed: unknown
    if (kind === 'cents') {
      const c = dollarsToCents(raw)
      if (c === null) {
        fields[dotted] = 'Enter an amount like 25 or 25.50'
        continue
      }
      parsed = c
    } else if (kind === 'number') {
      if (raw === '' && v === null) parsed = null
      else if (raw === '' || !Number.isFinite(Number(raw))) {
        fields[dotted] = 'Enter a number'
        continue
      } else parsed = Number(raw)
    } else if (kind === 'boolean') parsed = raw === 'true' || raw === 'on'
    else if (kind === 'json') {
      try {
        parsed = JSON.parse(raw)
      } catch {
        fields[dotted] = 'This is not valid JSON'
        continue
      }
    } else parsed = raw
    setPath(next, path, parsed)
  }
  if (Object.keys(fields).length)
    return { ok: false, message: 'Check the highlighted fields.', fields }
  const candidate = configSchema.safeParse({ ...cfg, [key]: next })
  if (!candidate.success) {
    const inSection = candidate.error.issues.filter((i) => i.path[0] === key)
    const out = issuesToFields(inSection, 1)
    const other = candidate.error.issues.find((i) => i.path[0] !== key)
    return {
      ok: false,
      message: other ? `Not saved: ${other.message}` : 'Check the highlighted fields.',
      fields: out,
    }
  }
  return {
    ok: true,
    value: candidate.data[key],
    config: candidate.data,
    changed: JSON.stringify(candidate.data[key]) !== JSON.stringify(current),
  }
}
