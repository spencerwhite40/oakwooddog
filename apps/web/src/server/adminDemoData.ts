'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/auth'
import { rpc, withService } from '@/lib/db'

export type DemoSummary = { people: number; households: number; rows: Record<string, number> }

/** What the seed left behind: demo accounts (never admins) and every row tied to them. Counts only. */
export async function demoDataSummary(): Promise<DemoSummary | null> {
  await requireAdmin()
  const r = await withService((c) => rpc<DemoSummary>(c, 'system_purge_demo_data', [false]))
  if (!r.ok || r.data.people === 0) return null
  return r.data
}

/**
 * Before launch: remove the demo accounts and their walks, dogs and households in one transaction. Only a
 * business owner can do it, and only after typing REMOVE. Real accounts and admins are never touched; if a
 * real customer's walk was made by a demo walker, nothing is removed and the reason comes back.
 */
export async function purgeDemoDataAction(fd: FormData): Promise<void> {
  const s = await requireAdmin()
  if (
    String(fd.get('confirm') ?? '')
      .trim()
      .toUpperCase() !== 'REMOVE'
  )
    redirect('/admin/team?demo=confirm#demo')
  const ownerRole = await withService(
    async (c) =>
      (await c.query(`select admin_role from public.profiles where id = $1`, [s.userId])).rows[0]
        ?.admin_role as string | undefined,
  )
  if (ownerRole && ownerRole !== 'owner') redirect('/admin/team?demo=owner#demo')
  const r = await withService((c) => rpc<DemoSummary>(c, 'system_purge_demo_data', [true]))
  revalidatePath('/admin', 'layout')
  revalidatePath('/walker', 'layout')
  if (!r.ok)
    redirect(`/admin/team?demo=error&why=${encodeURIComponent(r.message.slice(0, 200))}#demo`)
  redirect(`/admin/team?demo=removed&n=${r.data.people}#demo`)
}
