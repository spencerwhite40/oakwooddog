'use client'

import { useRef, useState, useTransition } from 'react'
import { Button, TextArea, cx, focusRing, useToast } from '@opc/ui'
import { replyToMyTicket } from './actions'

/** O-17 thread reply. Adds to the ticket and lets us know. */
export function ReplyForm({ ticketId }: { ticketId: string }) {
  const form = useRef<HTMLFormElement>(null)
  const [errors, setErrors] = useState<{ message?: string; photos?: string }>({})
  const [message, setMessage] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const toast = useToast()
  return (
    <form
      ref={form}
      className="flex flex-col gap-md"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        const fd = new FormData(e.currentTarget)
        setMessage(null)
        start(async () => {
          const r = await replyToMyTicket(ticketId, fd)
          if (r.ok) {
            form.current?.reset()
            setErrors({})
            toast.show('Sent. We will reply soon.', 'success')
          } else {
            setErrors(r.fields ?? {})
            setMessage(r.message)
          }
        })
      }}
    >
      <TextArea id="reply-message" name="message" label="Reply" rows={4} maxLength={5000} required error={errors.message} />
      <div className="flex flex-col gap-xs">
        <label htmlFor="reply-photos" className="text-label">
          Photos (optional)
        </label>
        <input
          id="reply-photos"
          name="photos"
          type="file"
          accept="image/jpeg,image/png,image/webp,image/heic"
          multiple
          className={cx('min-h-tap text-body', focusRing)}
          aria-describedby={errors.photos ? 'reply-photos-help reply-photos-error' : 'reply-photos-help'}
          aria-invalid={errors.photos ? true : undefined}
        />
        <p id="reply-photos-help" className="text-small text-secondary">
          Up to 3 photos, each under 10 MB.
        </p>
        {errors.photos ? (
          <p id="reply-photos-error" className="text-small text-danger">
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
          Send reply
        </Button>
      </div>
    </form>
  )
}
