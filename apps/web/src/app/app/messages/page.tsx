import { requireRole } from '@/lib/auth'
import { MessagesView } from '@/components/chat/MessagesView'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Messages' }

/** O-11 Messages: threads tied to walks, open from claim until 24 hours after the walk. */
export default async function OwnerMessagesPage({ searchParams }: { searchParams: Promise<{ thread?: string }> }) {
  const s = await requireRole('owner')
  const { thread } = await searchParams
  return (
    <>
      <h1 className="font-serif text-title">Messages</h1>
      <MessagesView s={s} base="/app/messages" threadId={thread} />
    </>
  )
}
