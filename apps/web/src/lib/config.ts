import 'server-only'
import { defaults, loadConfig, rowsToOverrides, type Config } from '@opc/config'
import { has } from './env'
import { withService } from './db'

/**
 * The live config: packages/config defaults overlaid with the config table that admin edits.
 * Every number on every page comes from here (WP-1.9). Cached for 30 seconds per server instance.
 */
let cache: { at: number; value: Config } | undefined
const TTL_MS = 30_000

export async function getConfig(): Promise<Config> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value
  let value: Config = defaults
  if (has.db()) {
    try {
      const rows = await withService(async (c) => (await c.query(`select key, value from public.config`)).rows)
      try {
        value = loadConfig(rowsToOverrides(rows as { key: string; value: unknown }[]))
      } catch (e) {
        console.error('config table failed validation; using defaults', (e as Error).message.slice(0, 300))
      }
    } catch (e) {
      console.error('config read failed; using defaults', (e as Error).message)
    }
  }
  cache = { at: Date.now(), value }
  return value
}

export function clearConfigCache() {
  cache = undefined
}

/** Oakwood, Ohio, when admin has not yet set the service center (config service.centerLat/Lng). */
export const OAKWOOD_CENTER = { lat: 39.7253, lng: -84.1741 }

export function serviceCenter(cfg: Config) {
  return cfg.service.centerLat != null && cfg.service.centerLng != null
    ? { lat: cfg.service.centerLat, lng: cfg.service.centerLng }
    : OAKWOOD_CENTER
}
