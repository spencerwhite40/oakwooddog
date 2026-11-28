'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth'
import { rpc, withUser } from '@/lib/db'

/** D-15 alert list: mark an alert handled. Audited by the SQL function. */
export async function resolveAlertAction(fd: FormData): Promise<void> {
  const s = await requireAdmin()
  const id = z.string().uuid().safeParse(fd.get('alertId'))
  if (!id.success) redirect('/admin/reports?tab=alerts')
  await withUser(s.userId, (c) => rpc(c, 'admin_resolve_alert', [id.data]))
  revalidatePath('/admin/reports')
  redirect('/admin/reports?tab=alerts')
}
