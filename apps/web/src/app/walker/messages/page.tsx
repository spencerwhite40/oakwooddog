import { requireRole } from '@/lib/auth'
import { MessagesView } from '@/components/chat/MessagesView'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Messages' }

/** W-15 Messages on the web: one thread per walk you hold, open from claim until 24 hours after. */
export default async function WalkerMessagesPage({ searchParams }: { searchParams: Promise<{ thread?: string }> }) {
  const s = await requireRole('walker')
  const { thread } = await searchParams
  return (
    <>
      <h1 className="font-serif text-title">Messages</h1>
      <MessagesView s={s} base="/walker/messages" threadId={thread} />
    </>
  )
}
