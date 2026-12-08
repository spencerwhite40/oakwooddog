'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button, Card, cx, focusRing } from '@opc/ui'
import { askHelpAction } from '@/app/app/help/actions'

type Turn = { role: 'customer' | 'agent'; text: string; error?: boolean }

const STARTERS = ['When is my next walk?', 'I need to cancel a visit', 'How does pet sitting work?', 'How much credit do I have?']

/** The AI help assistant: answers questions, looks up visits, cancels with the fee shown first, or hands off to a person. */
export function HelpChat({ firstName }: { firstName: string | null }) {
  const router = useRouter()
  const [turns, setTurns] = useState<Turn[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (turns.length) end.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [turns, busy])

  async function send(text: string) {
    const message = text.trim()
    if (!message || busy) return
    const history = turns.filter((t) => !t.error).map(({ role, text }) => ({ role, text }))
    setTurns((t) => [...t, { role: 'customer', text: message }])
    setDraft('')
    setBusy(true)
    try {
      const r = await askHelpAction({ history, message })
      setTurns((t) => [...t, r.ok ? { role: 'agent', text: r.text } : { role: 'agent', text: r.message, error: true }])
      if (r.ok && (r.changed || r.ticketId)) router.refresh()
    } catch {
      setTurns((t) => [...t, { role: 'agent', text: 'Something went wrong. Try again, or send us a message.', error: true }])
    } finally {
      setBusy(false)
      box.current?.focus()
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    void send(draft)
  }

  return (
    <Card as="section" aria-labelledby="help-chat" className="flex flex-col gap-md">
      <div className="flex flex-col gap-xs">
        <h2 id="help-chat" className="font-serif text-heading">
          Ask us anything
        </h2>
        <p className="text-small text-secondary">Instant answers from our assistant. It can look up your visits, cancel one for you, or pass you to a person.</p>
      </div>

      {/* design-exception: the chat log scrolls inside a fixed height so the input stays in view */}
      <div className="flex max-h-[28rem] flex-col gap-sm overflow-y-auto" role="log" aria-live="polite" aria-label="Help conversation">
        {turns.length === 0 ? (
          <div className="flex flex-col gap-sm">
            <p className="text-body">Hi{firstName ? ` ${firstName}` : ''}, how can we help?</p>
            <div className="flex flex-wrap gap-sm">
              {STARTERS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => send(s)}
                  className={cx('min-h-tap rounded-full border border-control bg-surface px-md text-small hover:bg-accent-tint', focusRing)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {turns.map((t, i) => (
          <div
            key={i}
            className={cx(
              'max-w-[85%] whitespace-pre-wrap rounded-card px-md py-sm text-body', /* design-exception: chat bubbles keep a margin on the far side */
              t.role === 'customer' ? 'self-end bg-accent-tint' : t.error ? 'self-start border border-default bg-warning-tint' : 'self-start border border-default bg-page',
            )}
          >
            <span className="sr-only">{t.role === 'customer' ? 'You said: ' : 'Assistant: '}</span>
            {t.text}
          </div>
        ))}
        {busy ? (
          <div className="self-start rounded-card border border-default bg-page px-md py-sm text-small text-secondary" aria-label="Assistant is typing">
            Looking into it…
          </div>
        ) : null}
        <div ref={end} />
      </div>

      <form onSubmit={submit} className="flex items-end gap-sm">
        <label htmlFor="help-chat-input" className="sr-only">
          Your question
        </label>
        <textarea
          id="help-chat-input"
          ref={box}
          rows={2}
          maxLength={2000}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void send(draft)
            }
          }}
          placeholder="Type your question"
          className={cx('min-h-tap flex-1 resize-none rounded-control border border-control bg-surface px-md py-sm text-body', focusRing)}
        />
        <Button type="submit" loading={busy} loadingLabel="Sending" disabled={!draft.trim()}>
          Send
        </Button>
      </form>
      <p className="text-small text-secondary">
        Answers come from an AI assistant and can be wrong. For an emergency with your dog, call us. Prefer a person?{' '}
        <Link href="/app/help/contact" className={cx('underline', focusRing)}>
          Send us a message
        </Link>
        .
      </p>
    </Card>
  )
}
