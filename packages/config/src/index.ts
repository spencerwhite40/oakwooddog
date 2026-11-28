export * from './schema'
export { defaults } from './defaults'
import { configSchema, type Config } from './schema'
import { defaults } from './defaults'

/** Deep-merge a partial override (for example the admin-edited `config` table rows) over defaults and validate. */
export function loadConfig(overrides: Record<string, unknown> = {}): Config {
  const merged = deepMerge(structuredClone(defaults) as unknown as Record<string, unknown>, overrides)
  return configSchema.parse(merged)
}

function deepMerge(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  for (const [k, v] of Object.entries(over)) {
    const b = base[k]
    if (v && typeof v === 'object' && !Array.isArray(v) && b && typeof b === 'object' && !Array.isArray(b)) {
      base[k] = deepMerge(b as Record<string, unknown>, v as Record<string, unknown>)
    } else {
      base[k] = v
    }
  }
  return base
}

/** Convert config-table rows ({key: 'pay', value: {...}}) to an override object. */
export function rowsToOverrides(rows: { key: string; value: unknown }[]): Record<string, unknown> {
  return Object.fromEntries(rows.map((r) => [r.key, r.value]))
}
