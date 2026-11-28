import type { ReactNode } from 'react'
import { requireRole } from '@/lib/auth'

export const dynamic = 'force-dynamic'

/** Walker web (W screens that are not live-shift screens). */
export default async function WalkerLayout({ children }: { children: ReactNode }) {
  await requireRole('walker')
  return children
}
