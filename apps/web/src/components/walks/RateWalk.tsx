'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Banner, Button, Card, Chip, RatingStars, TextArea, useToast } from '@opc/ui'
import { rateWalkAction, skipRatingAction } from '@/app/app/walks/actions'

const TAGS = ['On time', 'Friendly', 'Great photos', 'Took good care'] as const

/** P-04 Rate this walk: five stars, optional tags and a private note to our team. Shown once per walk. No tipping. */
export function RateWalk({ shiftId, walkerName, showSkip }: { shiftId: string; walkerName: string; showSkip: boolean }) {
  const router = useRouter()
  const toast = useToast()
  const [stars, setStars] = useState(0)
  const [tags, setTags] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function submit() {
    if (!stars) return setError('Pick 1 to 5 stars.')
    setSaving(true)
    setError(null)
    const r = await rateWalkAction({ shiftId, stars, tags, note: note.trim() || undefined })
    setSaving(false)
    if (!r.ok) return setError(r.message)
    toast.show('Thank you for rating this walk.', 'success')
    router.refresh()
  }

  async function skip() {
    await skipRatingAction({ shiftId })
    router.refresh()
  }

  return (
    <Card className="flex flex-col gap-md">
      <h2 id="rate" className="text-heading">
        How was the walk with {walkerName}?
      </h2>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <RatingStars value={stars} onChange={setStars} label="Your rating" />
      <div role="group" aria-label="What went well" className="flex flex-wrap gap-sm">
        {TAGS.map((t) => (
          <Chip key={t} selected={tags.includes(t)} onToggle={(on) => setTags((x) => (on ? [...x, t] : x.filter((y) => y !== t)))}>
            {t}
          </Chip>
        ))}
      </div>
      <TextArea label="A note for our team (optional)" help="Only our team reads this. Your walker does not see it." value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} />
      <div className="flex flex-wrap gap-sm">
        <Button variant="primary" onClick={submit} loading={saving}>
          Submit rating
        </Button>
        {showSkip ? (
          <Button variant="ghost" onClick={skip}>
            Skip
          </Button>
        ) : null}
      </div>
    </Card>
  )
}
