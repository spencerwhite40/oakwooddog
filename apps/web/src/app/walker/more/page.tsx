import { buttonClasses } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadWalkerStatus } from '@/lib/walker'
import { MoreList } from '@/components/walker/WalkerNav'
import { PageHead } from '@/components/walker/WalkerParts'

export const metadata = { title: 'More' }

/** W-20 More. Only built screens are listed; badges mark unfinished steps. */
export default async function MorePage() {
  const s = await requireRole('walker')
  const st = await loadWalkerStatus(s.userId, await getConfig())
  const attention = [
    ...(st && !st.trainingCurrent ? ['training'] : []),
    ...(st && !st.agreementCurrent ? ['agreement', 'documents'] : []),
    ...(st && !st.availabilityCount ? ['availability'] : []),
  ]
  return (
    <>
      <PageHead title="More" />
      <MoreList attention={attention} owner={s.role === 'admin'} />
      <form action="/signout" method="post">
        <button type="submit" className={buttonClasses('secondary', 'lg')}>
          Sign out
        </button>
      </form>
    </>
  )
}
