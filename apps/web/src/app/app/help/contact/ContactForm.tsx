'use client'

import { useRef, useState, useTransition } from 'react'
import { Banner, Button, Card, Select, TextArea, TextField, cx, focusRing } from '@opc/ui'
import { TOPIC_OPTIONS } from '@/server/adminSupportTopics'
import { sendHelpMessage } from './actions'

type Walk = { id: string; label: string }
type Errors = Partial<Record<'topic' | 'subject' | 'message' | 'shiftId' | 'photos', string>>

/** O-17 message form: topic, an optional walk, the message and up to three photos. */
export function ContactForm({ walks, initialTopic, initialWalk }: { walks: Walk[]; initialTopic: string; initialWalk: string }) {
  const form = useRef<HTMLFormElement>(null)
  const [topic, setTopic] = useState(initialTopic)
  const [errors, setErrors] = useState<Errors>({})
  const [message, setMessage] = useState<string | null>(null)
  const [sentId, setSentId] = useState<string | null>(null)
  const [pending, start] = useTransition()

  if (sentId)
    return (
      <Banner tone="success" title="Message sent">
        Thanks. We will reply by email and here.{' '}
        <a href={`/app/help/contact/${sentId}`} className="underline underline-offset-4">
          See your message
        </a>
      </Banner>
    )

  return (
    <Card as="section" aria-labelledby="contact-form" className="flex flex-col gap-md">
      <h2 id="contact-form" className="text-heading">
        Send us a message
      </h2>
      <form
        ref={form}
        className="flex flex-col gap-md"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          const fd = new FormData(e.currentTarget)
          setMessage(null)
          start(async () => {
            const r = await sendHelpMessage(fd)
            if (r.ok) setSentId(r.ticketId)
            else {
              setErrors(r.fields ?? {})
              setMessage(r.message)
            }
          })
        }}
      >
        <Select id="contact-topic" name="topic" label="What is it about?" value={topic} onChange={(e) => setTopic(e.target.value)} options={TOPIC_OPTIONS} error={errors.topic} required />
        {walks.length ? (
          <Select
            id="contact-walk"
            name="shiftId"
            label="Which walk? (optional)"
            defaultValue={initialWalk}
            options={[{ value: '', label: 'Not about one walk' }, ...walks.map((w) => ({ value: w.id, label: w.label }))]}
            error={errors.shiftId}
          />
        ) : null}
        <TextField id="contact-subject" name="subject" label="Subject (optional)" maxLength={120} error={errors.subject} />
        <TextArea id="contact-message" name="message" label="Message" required rows={6} maxLength={5000} error={errors.message} />
        <div className="flex flex-col gap-xs">
          <label htmlFor="contact-photos" className="text-label">
            Photos (optional)
          </label>
          <input
            id="contact-photos"
            name="photos"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/heic"
            multiple
            className={cx('min-h-tap text-body', focusRing)}
            aria-describedby={errors.photos ? 'contact-photos-help contact-photos-error' : 'contact-photos-help'}
            aria-invalid={errors.photos ? true : undefined}
          />
          <p id="contact-photos-help" className="text-small text-secondary">
            Up to 3 photos, each under 10 MB.
          </p>
          {errors.photos ? (
            <p id="contact-photos-error" className="text-small text-danger">
              {errors.photos}
            </p>
          ) : null}
        </div>
        {message ? (
          <p role="alert" className="text-small text-danger">
            {message}
          </p>
        ) : null}
        <div>
          <Button type="submit" loading={pending}>
            Send message
          </Button>
        </div>
      </form>
    </Card>
  )
}
