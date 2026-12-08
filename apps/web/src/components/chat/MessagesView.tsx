import { MessageCircle } from 'lucide-react'
import { EmptyState, buttonClasses } from '@opc/ui'
import { takesWalks, type Session } from '@/lib/auth'
import { listThreads, loadThread } from '@/server/chat'
import { ChatThread, ThreadList } from './Chat'

/** Shared body of O-11 (/app/messages) and W-15 (/walker/messages). */
export async function MessagesView({ s, base, threadId }: { s: Session; base: string; threadId?: string }) {
  const threads = await listThreads(s)
  const open = threadId ? await loadThread(s, threadId) : null
  if (!threads.length) {
    return (
      <EmptyState
        icon={MessageCircle}
        title="No conversations yet"
        body={
          takesWalks(s)
            ? 'A conversation opens when you claim a walk.'
            : 'Each booked walk gets its own conversation once it is confirmed, open until 24 hours after the walk. For anything else, reach us from Help.'
        }
        action={
          takesWalks(s) ? undefined : (
            <a href="/app/help" className={buttonClasses('secondary')}>
              Get help
            </a>
          )
        }
      />
    )
  }
  return (
    <div className="flex flex-col gap-lg md:flex-row">
      <div className={open ? 'hidden md:block md:w-1/3' : 'md:w-1/3'}>
        <ThreadList threads={threads} base={base} current={open?.thread.id} />
      </div>
      <div className="min-w-0 flex-1">
        {open ? (
          <>
            <a href={base} className="min-h-tap text-small underline underline-offset-4 md:hidden">
              All conversations
            </a>
            <ChatThread key={open.thread.id} initial={open.thread} messages={open.messages} />
          </>
        ) : threadId ? (
          <p className="text-body">We could not find that conversation.</p>
        ) : (
          <p className="hidden text-body text-secondary md:block">Pick a conversation.</p>
        )}
      </div>
    </div>
  )
}
