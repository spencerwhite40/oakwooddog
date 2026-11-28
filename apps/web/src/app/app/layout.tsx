import type { ReactNode } from 'react'
import { requireRole } from '@/lib/auth'

export const dynamic = 'force-dynamic'

/** Owner app (O pages). Role is checked here on every request; row-level security guards the data. */
export default async function OwnerLayout({ children }: { children: ReactNode }) {
  await requireRole('owner')
  return children
}
