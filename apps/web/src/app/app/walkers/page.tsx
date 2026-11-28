import { UserRound } from 'lucide-react'
import { EmptyState } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { listMyWalkers } from '@/server/myWalkers'
import { WalkerCards } from '@/components/walkers/WalkerCards'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'My walkers' }

/** O-10 My walkers: past walkers and blocked walkers. Block or unblock from the quick view (P-08). */
export default async function MyWalkersPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const s = await requireRole('owner')
  const tab = (await searchParams).tab === 'blocked' ? 'blocked' : 'past'
  const all = await listMyWalkers(s)
  const shown = all.filter((w) => (tab === 'blocked' ? w.blocked : !w.blocked))
  const tabLink = (t: 'past' | 'blocked', label: string) => (
    <a
      href={`/app/walkers${t === 'blocked' ? '?tab=blocked' : ''}`}
      role="tab"
      aria-selected={tab === t}
      className={`flex min-h-tap items-center border-b-2 px-md text-body ${tab === t ? 'border-accent font-bold' : 'border-transparent text-secondary'}`}
    >
      {label}
    </a>
  )
  return (
    <>
      <h1 className="font-serif text-title">My walkers</h1>
      <div role="tablist" aria-label="Walkers" className="flex border-b border-default">
        {tabLink('past', 'Past walkers')}
        {tabLink('blocked', 'Blocked')}
      </div>
      {shown.length ? (
        <WalkerCards walkers={shown} />
      ) : (
        <EmptyState
          icon={UserRound}
          title={tab === 'blocked' ? 'You have not blocked anyone' : 'No walkers yet'}
          body={tab === 'blocked' ? 'A blocked walker never sees or takes your walks.' : 'Walkers who walk your dogs show up here.'}
        />
      )}
    </>
  )
}
