import 'server-only'
import { rpc, withService } from './db'

/** WP-6.9: one SQL function does the deleting (system_retention) and logs each run to retention_runs. */
export async function runRetention(now: Date = new Date()) {
  const r = await withService((c) => rpc(c, 'system_retention', [now]))
  if (!r.ok) throw new Error(`${r.code}: ${r.message}`)
  return r.data
}
