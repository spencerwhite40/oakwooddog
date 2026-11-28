'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Banner, Button, Modal, Select, useToast } from '@opc/ui'
import {
  cancelAction,
  cancelPreviewAction,
  pauseAction,
  pausePreviewAction,
  type CancelView,
  type PauseView,
} from '@/app/app/plans/actions'

const day = (d: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(`${d}T12:00:00Z`))

const WEEKS = [1, 2, 3, 4].map((n) => ({ value: String(n), label: n === 1 ? '1 week' : `${n} weeks` }))

/** P-07 Pause or end plan. Both follow the 4-week minimum and say exactly what happens before anything changes. */
export function PlanPanel({ planId, canPause, canCancel }: { planId: string; canPause: boolean; canCancel: boolean }) {
  const router = useRouter()
  const toast = useToast()
  const [mode, setMode] = useState<'pause' | 'cancel' | null>(null)
  const [weeks, setWeeks] = useState('1')
  const [pause, setPause] = useState<PauseView | null>(null)
  const [cancel, setCancel] = useState<CancelView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!mode) return
    let live = true
    setLoading(true)
    setError(null)
    const run = mode === 'pause' ? pausePreviewAction({ planId, weeks: Number(weeks) }) : cancelPreviewAction({ planId })
    run.then((r) => {
      if (!live) return
      setLoading(false)
      if (!r.ok) return setError(r.message)
      if (mode === 'pause') setPause(r.data as PauseView)
      else setCancel(r.data as CancelView)
    })
    return () => {
      live = false
    }
  }, [mode, weeks, planId])

  async function confirm() {
    setSaving(true)
    setError(null)
    const r = mode === 'pause' ? await pauseAction({ planId, weeks: Number(weeks) }) : await cancelAction({ planId })
    setSaving(false)
    if (!r.ok) return setError(r.message)
    toast.show(mode === 'pause' ? 'Your plan is paused.' : 'Your plan is set to end.', 'success')
    setMode(null)
    router.refresh()
  }

  if (!canPause && !canCancel) return null
  return (
    <div className="flex flex-wrap gap-sm">
      {canPause ? (
        <Button variant="secondary" onClick={() => setMode('pause')}>
          Pause plan
        </Button>
      ) : null}
      {canCancel ? (
        <Button variant="ghost" onClick={() => setMode('cancel')}>
          End plan
        </Button>
      ) : null}
      <Modal
        open={mode !== null}
        onClose={() => setMode(null)}
        title={mode === 'pause' ? 'Pause your plan' : 'End your plan'}
        loading={loading && !pause && !cancel}
        footer={
          <>
            <Button variant="secondary" onClick={() => setMode(null)}>
              Keep my plan
            </Button>
            <Button variant={mode === 'cancel' ? 'danger' : 'primary'} onClick={confirm} loading={saving} disabled={loading || !!error}>
              {mode === 'pause' ? 'Pause plan' : 'End plan'}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-md">
          {error ? <Banner tone="error">{error}</Banner> : null}
          {mode === 'pause' ? (
            <>
              <Select label="How long" options={WEEKS} value={weeks} onChange={(e) => setWeeks(e.target.value)} help="You can pause for up to 4 weeks." />
              {pause ? (
                <div className="flex flex-col gap-sm text-body">
                  <p>Walks you already paid for go ahead. No visits from {day(pause.pauseFrom)}.</p>
                  <p>Walks start again on {day(pause.resumeOn)}. We charge for that week on {day(pause.nextChargeOn)}.</p>
                  {pause.minEndMoved ? (
                    <p className="text-secondary">Paused weeks do not count toward the 4-week minimum, so it now ends on {day(pause.minEndOn)}.</p>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : null}
          {mode === 'cancel' && cancel ? (
            <div className="flex flex-col gap-sm text-body">
              <p>Your plan ends on {day(cancel.endsOn)}.</p>
              {cancel.heldByMinimum ? (
                <p>
                  Plans have a 4-week minimum. {cancel.remainingBilledVisits} more {cancel.remainingBilledVisits === 1 ? 'visit is' : 'visits are'} still charged each Sunday as usual
                  {cancel.lastVisitOn ? `, the last on ${day(cancel.lastVisitOn)}` : ''}.
                </p>
              ) : (
                <p>Walks you already paid for go ahead. Nothing more is charged.</p>
              )}
            </div>
          ) : null}
        </div>
      </Modal>
    </div>
  )
}
