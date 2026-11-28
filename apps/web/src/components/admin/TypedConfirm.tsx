'use client'

import { useState, useTransition } from 'react'
import { Banner, Button, Modal, TextArea, TextField } from '@opc/ui'
import type { ActionResult } from '@/server/adminTypes'

/**
 * P-25 confirm destructive admin action: says what will happen, asks why, and needs a word typed before the
 * danger button works. The server checks the same word, so the dialog is a guide, not the guard.
 */
export function TypedConfirmButton({
  id,
  buttonLabel,
  title,
  consequences,
  word,
  confirmLabel,
  onConfirm,
  onDone,
}: {
  id: string
  buttonLabel: string
  title: string
  consequences: string[]
  word: string
  confirmLabel: string
  onConfirm: (reason: string, confirm: string) => Promise<ActionResult<unknown>>
  onDone?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [typed, setTyped] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const close = () => {
    setOpen(false)
    setTyped('')
    setErrors({})
    setMessage(null)
  }
  return (
    <>
      <Button type="button" variant="danger" onClick={() => setOpen(true)}>
        {buttonLabel}
      </Button>
      <Modal open={open} onClose={close} title={title} description="This cannot be undone from here without a new decision." dismissible={false}>
        <form
          className="flex flex-col gap-md"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            start(async () => {
              const r = await onConfirm(reason, typed.trim())
              if (r.ok) {
                close()
                setReason('')
                onDone?.()
              } else {
                setErrors(r.fields ?? {})
                setMessage(r.message)
              }
            })
          }}
        >
          <Banner tone="warning" title="What will happen">
            <ul className="flex list-disc flex-col gap-xs pl-lg">
              {consequences.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </Banner>
          {message ? <Banner tone="error">{message}</Banner> : null}
          <TextArea id={`${id}-reason`} label="Reason" help="Kept in the audit log." required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} error={errors.reason} />
          <TextField
            id={`${id}-confirm`}
            label={`Type ${word} to confirm`}
            required
            autoComplete="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            error={errors.confirm}
          />
          <div className="flex flex-wrap justify-end gap-sm">
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={pending} disabled={typed.trim() !== word}>
              {confirmLabel}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  )
}
