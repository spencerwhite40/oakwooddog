'use client'

import { useEffect, useRef, useState } from 'react'
import { Banner, Button, Card, TextArea, cx, useToast } from '@opc/ui'
import { refreshThreadAction, sendChatAction } from '@/server/chatActions'
import type { ChatMessage, ThreadSummary } from '@/server/chat'

export const CHAT_POLL_MS = 5000
const TZ = 'America/New_York'
const stamp = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
const walkWords = (t: ThreadSummary) =>
  `${t.dogNames.join(' and ') || 'Walk'}, ${new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(t.walkStart))}`

/** Thread list for O-11 and W-15: who, which walk, the last message and an unread badge. */
export function ThreadList({ threads, base, current }: { threads: ThreadSummary[]; base: string; current?: string }) {
  return (
    <ul className="flex flex-col gap-sm" aria-label="Conversations">
      {threads.map((t) => (
        <li key={t.id}>
          <a
            href={`${base}?thread=${t.id}`}
            aria-current={current === t.id ? 'page' : undefined}
            className={cx('flex min-h-tap flex-col gap-xs rounded-card border border-default bg-surface p-md hover:bg-accent-tint', current === t.id && 'bg-accent-tint')}
          >
            <span className="flex items-center justify-between gap-sm">
              <span className="text-body font-bold">{t.otherFirstName}</span>
              {t.unread ? (
                <span className="rounded-full bg-inverse px-sm text-caption text-inverse">
                  {t.unread}
                  <span className="sr-only"> unread</span>
                </span>
              ) : null}
            </span>
            <span className="text-small text-secondary">{walkWords(t)}</span>
            {t.lastBody ? (
              <span className="truncate text-small">
                {t.lastMine ? 'You: ' : ''}
                {t.lastBody}
              </span>
            ) : null}
            {!t.isOpen ? <span className="text-caption text-secondary">Closed</span> : null}
          </a>
        </li>
      ))}
    </ul>
  )
}

const QUICK = {
  owner: ['Thank you!', 'Sounds good.', 'Running a few minutes late.'],
  walker: ['On my way.', 'Arrived, starting now.', 'All done, see the photos.'],
} as const

/** One open thread: walk context bar, messages and the composer. Polls for new messages while open. */
export function ChatThread({ initial, messages: first }: { initial: ThreadSummary; messages: ChatMessage[] }) {
  const toast = useToast()
  const [thread, setThread] = useState(initial)
  const [messages, setMessages] = useState(first)
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' })
  }, [messages.length])

  useEffect(() => {
    if (!thread.isOpen) return
    const t = setInterval(async () => {
      const r = await refreshThreadAction(thread.id)
      if (r.ok) {
        setThread(r.data.thread)
        setMessages(r.data.messages)
      }
    }, CHAT_POLL_MS)
    return () => clearInterval(t)
  }, [thread.id, thread.isOpen])

  async function send(text = body) {
    const clean = text.trim()
    if (!clean) return setError('Write a message first.')
    setSending(true)
    setError(null)
    const r = await sendChatAction({ threadId: thread.id, body: clean })
    setSending(false)
    if (!r.ok) return setError(r.message)
    if (r.data.blocked) setError(r.data.notice ?? 'That message was not sent.')
    else {
      setBody('')
      toast.show(`Sent to ${thread.otherFirstName}`, 'success')
    }
    const fresh = await refreshThreadAction(thread.id)
    if (fresh.ok) {
      setThread(fresh.data.thread)
      setMessages(fresh.data.messages)
    }
  }

  const walkHref = thread.myRole === 'owner' ? `/app/walks/${thread.shiftId}` : `/walker/shifts/${thread.shiftId}`
  return (
    <section aria-label={`Conversation with ${thread.otherFirstName}`} className="flex flex-col gap-md">
      <Card className="flex flex-wrap items-center justify-between gap-sm">
        <div className="flex flex-col">
          <span className="text-body font-bold">{thread.otherFirstName}</span>
          <span className="text-small text-secondary">{walkWords(thread)}</span>
        </div>
        <a href={walkHref} className="min-h-tap text-small underline underline-offset-4">
          See the walk
        </a>
      </Card>
      <ol className="flex flex-col gap-sm" aria-live="polite">
        {messages.length === 0 ? <li className="text-body text-secondary">No messages yet. Say hello.</li> : null}
        {messages.map((m) => (
          <li key={m.id} className={cx('flex flex-col gap-xs', m.mine ? 'items-end' : 'items-start')}>
            <span className={cx('max-w-prose rounded-card px-md py-sm text-body', m.mine ? 'bg-inverse text-inverse' : 'border border-default bg-surface', m.blocked && 'border border-danger bg-danger-tint text-primary')}>
              {m.body}
            </span>
            <span className="text-caption text-secondary">
              {m.blocked ? 'Not sent. Only you and our team can see this. ' : ''}
              {stamp(m.at)}
            </span>
          </li>
        ))}
      </ol>
      <div ref={end} />
      {thread.isOpen ? (
        <form
          className="flex flex-col gap-sm"
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          <div className="flex flex-wrap gap-sm" role="group" aria-label="Quick replies">
            {QUICK[thread.myRole].map((q) => (
              <Button key={q} variant="secondary" type="button" onClick={() => void send(q)} disabled={sending}>
                {q}
              </Button>
            ))}
          </div>
          <TextArea
            label={`Message ${thread.otherFirstName}`}
            help="Keep phone numbers, emails, links and door codes out of chat. Home access lives on the secure access screen."
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={2000}
            rows={3}
            error={error ?? undefined}
          />
          <Button type="submit" variant="primary" loading={sending}>
            Send
          </Button>
        </form>
      ) : (
        <Banner tone="info">This conversation is closed. Chat stays open until 24 hours after the walk. For help, contact support.</Banner>
      )}
    </section>
  )
}
