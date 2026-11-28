'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Avatar, Banner, Button, Card, Modal, cx, focusRing, useToast } from '@opc/ui'
import { blockWalkerAction, unblockWalkerAction } from '@/app/app/walkers/actions'
import type { MyWalker } from '@/server/myWalkers'

const walks = (n: number) => (n === 1 ? '1 walk' : `${n} walks`)
const lastWords = (iso: string | null) =>
  iso ? `Last walk ${new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' }).format(new Date(iso))}` : 'No walks yet'

/** G-04 walker cards for O-10; each opens P-08, the quick view with block or unblock. */
export function WalkerCards({ walkers }: { walkers: MyWalker[] }) {
  const router = useRouter()
  const toast = useToast()
  const [open, setOpen] = useState<MyWalker | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const close = () => {
    setOpen(null)
    setConfirm(false)
    setError(null)
  }

  async function act() {
    if (!open) return
    setSaving(true)
    setError(null)
    const r = open.blocked ? await unblockWalkerAction({ walkerId: open.id }) : await blockWalkerAction({ walkerId: open.id })
    setSaving(false)
    if (!r.ok) return setError(r.message)
    toast.show(
      open.blocked
        ? `${open.firstName} can walk for you again.`
        : `${open.firstName} will not walk for you.${r.released ? ` We are finding a new walker for ${r.released === 1 ? 'one walk' : `${r.released} walks`}.` : ''}`,
      'success',
    )
    close()
    router.refresh()
  }

  return (
    <>
      <ul className="grid gap-sm sm:grid-cols-2">
        {walkers.map((w) => (
          <li key={w.id}>
            <button type="button" onClick={() => setOpen(w)} className={cx('w-full rounded-card text-left', focusRing)}>
              <Card className="flex items-center gap-md hover:bg-accent-tint">
                <Avatar name={w.firstName} size="lg" />
                <span className="flex flex-col">
                  <span className="text-body font-bold">{w.firstName}</span>
                  <span className="text-small text-secondary">
                    {walks(w.householdWalks)} with you, {lastWords(w.lastWalkAt).toLowerCase()}
                  </span>
                </span>
              </Card>
            </button>
          </li>
        ))}
      </ul>
      <Modal
        open={open != null}
        onClose={close}
        title={open?.firstName ?? 'Walker'}
        footer={
          open ? (
            <>
              <Button variant="secondary" onClick={close}>
                Close
              </Button>
              {open.blocked ? (
                <Button variant="primary" onClick={act} loading={saving}>
                  Unblock {open.firstName}
                </Button>
              ) : confirm ? (
                <Button variant="danger" onClick={act} loading={saving}>
                  Yes, block {open.firstName}
                </Button>
              ) : (
                <Button variant="danger" onClick={() => setConfirm(true)}>
                  Block this walker
                </Button>
              )}
            </>
          ) : null
        }
      >
        {open ? (
          <div className="flex flex-col gap-md">
            {error ? <Banner tone="error">{error}</Banner> : null}
            <div className="flex items-center gap-md">
              <Avatar name={open.firstName} size="lg" />
              <div className="flex flex-col">
                <span className="text-body">{walks(open.totalWalks)} with Oakwood Pet Care</span>
                <span className="text-small text-secondary">{walks(open.householdWalks)} with your dogs</span>
              </div>
            </div>
            {open.blocked ? (
              <p className="text-body">You blocked {open.firstName}. They do not see or take your walks.</p>
            ) : confirm ? (
              <p className="text-body">
                {open.firstName} will not see or take your walks again. If {open.firstName} has one of your upcoming walks, we release it and find a new walker. {open.firstName} is not told why.
              </p>
            ) : (
              <p className="text-small text-secondary">We pick the walker for each walk, so walkers cannot be chosen or requested.</p>
            )}
          </div>
        ) : null}
      </Modal>
    </>
  )
}
