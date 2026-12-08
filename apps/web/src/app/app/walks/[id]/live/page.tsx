import { notFound } from 'next/navigation'
import { requireRole } from '@/lib/auth'
import { env } from '@/lib/env'
import { dogList } from '@/lib/format'
import { liveData } from '@/server/ownerWalks'
import { LiveWalk } from '@/components/walks/LiveWalk'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Live walk' }

/** O-04 Live walk. The first view is rendered here; the page then polls the owner-scoped live route. */
export default async function LivePage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireRole('owner')
  const { id } = await params
  const d = await liveData(s, id)
  if (!d) notFound()
  return (
    <>
      <div className="flex flex-col gap-xs">
        <a href={`/app/walks/${id}`} className="min-h-tap text-small underline underline-offset-4">
          Walk details
        </a>
        <h1 className="font-serif text-title">{dogList(d.dogNames)}&apos;s walk</h1>
      </div>
      <LiveWalk initial={d} mapToken={env().MAPBOX_PUBLIC_TOKEN ?? null} />
    </>
  )
}
