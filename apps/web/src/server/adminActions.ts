'use server'

import { revalidatePath } from 'next/cache'
import { requireAdmin } from '@/lib/auth'
import { rpc, withUser } from '@/lib/db'
import { MEET_GREET_STATUSES, type MeetGreetStatus } from '@/lib/meetGreet'


/** WP-1.7: an admin changes a meet-and-greet request's status. The SQL function checks the role and writes the audit row. */
export async function setMeetGreetStatus(id: string, status: MeetGreetStatus, note?: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const s = await requireAdmin()
  if (!MEET_GREET_STATUSES.includes(status)) return { ok: false, message: 'Unknown status' }
  const r = await withUser(s.userId, (c) => rpc(c, 'admin_set_meet_greet_status', [id, status, note?.trim() || null]))
  if (!r.ok) return { ok: false, message: r.message }
  revalidatePath('/admin/meet-greet')
  return { ok: true }
}
