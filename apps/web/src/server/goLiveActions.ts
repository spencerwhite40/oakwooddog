'use server'

import { requireAdmin } from '@/lib/auth'
import { withService } from '@/lib/db'
import { goLiveTest, type TestResult } from './goLiveTests'
import type { TestKind } from './goLive'

const KINDS: readonly TestKind[] = ['email', 'sms', 'stripe', 'supabase', 'mapbox']

/** Admin only: runs one connection test from the Go-live page and records that it ran (never the result's secrets). */
export async function runGoLiveTest(kind: TestKind): Promise<TestResult> {
  const s = await requireAdmin()
  if (!KINDS.includes(kind)) return { ok: false, message: 'Unknown test.' }
  const r = await goLiveTest(kind, { adminEmail: s.email })
  await withService((c) =>
    c.query(`insert into public.audit_log (actor_id, action, entity, entity_id, after) values ($1, 'golive_test', 'integration', $2, $3)`, [
      s.userId,
      kind,
      { ok: r.ok },
    ]),
  ).catch(() => {})
  return r
}
