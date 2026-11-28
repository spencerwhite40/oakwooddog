import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { Badge, Icon, buttonClasses } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadScorecard } from '@/lib/walkerMetrics'
import { Scorecard } from '@/components/admin/Scorecard'

export const metadata: Metadata = { title: 'Walker scorecard', robots: { index: false } }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** WP-6.5 one walker's scorecard. The same component can sit on the walker detail page when that is built. */
export default async function WalkerScorecard({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireAdmin()
  const { id } = await params
  if (!UUID.test(id)) notFound()
  const card = await loadScorecard(s.userId, id, await getConfig())
  if (!card) notFound()
  return (
    <>
      <a href="/admin/reports?tab=scorecards" className={`${buttonClasses('ghost')} self-start`}>
        <Icon icon={ChevronLeft} />
        All scorecards
      </a>
      <div className="flex flex-wrap items-center gap-sm">
        <h1 className="font-serif text-title">{card.name}</h1>
        {card.status !== 'active' ? <Badge tone="warning">{card.status === 'deactivated' ? 'Deactivated' : 'Pending'}</Badge> : null}
      </div>
      <Scorecard card={card} />
    </>
  )
}
