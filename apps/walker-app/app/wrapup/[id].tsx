import { useEffect, useState } from 'react'
import { router, useLocalSearchParams } from 'expo-router'
import { DOG_RATING_TAGS, NOTE_PHRASES, wrapUpErrors, type DogView } from '@opc/core'
import type { PhotoSource } from '@/lib/api'
import { newKey } from '@/lib/queue'
import { useApp } from '@/state/app'
import { endWalk } from '@/state/walk'
import { money } from '@/ui/format'
import { Banner, Body, Button, Card, Chip, Field, Heading, Loading, Row, Screen, Small, Stack, Stars, Title } from '@/ui/kit'
import { PhotoTaker } from '@/ui/PhotoTaker'

type Rating = { stars: number; tags: string[]; note: string }

/**
 * W-07 wrap-up: a drop-off photo, a note for the owner, and for every dog a star rating, tags and a note
 * for the next walker. All required. It is queued like every step, so it goes even with no signal.
 */
export default function WrapUp() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { api, runner } = useApp()
  const [dogs, setDogs] = useState<DogView[] | null>(null)
  const [pay, setPay] = useState<number | null>(null)
  const [photo, setPhoto] = useState<PhotoSource | null>(null)
  const [note, setNote] = useState('')
  const [ratings, setRatings] = useState<Record<string, Rating>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [sent, setSent] = useState(false)

  useEffect(() => {
    void api.shift(id).then((r) => {
      if (r.body.ok && r.body.data.kind === 'mine') {
        setDogs(r.body.data.dogs)
        setPay(r.body.data.lockedPayCents)
      }
    })
  }, [api, id])

  if (!dogs) return <Loading />
  const rate = (dogId: string, p: Partial<Rating>) => setRatings((r) => ({ ...r, [dogId]: { stars: 0, tags: [], note: '', ...r[dogId], ...p } }))

  if (sent) {
    return (
      <Screen footer={<Button big label="Back to Today" onPress={() => router.replace('/today')} />}>
        <Stack>
          <Title>Walk done</Title>
          <Body>{`Thanks. The owner gets your photo and note.${pay != null ? ` ${money(pay)} goes on this week's pay.` : ''}`}</Body>
          {api.mode === 'demo' ? <Banner tone="warning">Demo mode. No real money.</Banner> : null}
        </Stack>
      </Screen>
    )
  }

  async function submit() {
    const list = dogs!.map((g) => ({ dogId: g.id, stars: ratings[g.id]?.stars ?? 0, tags: ratings[g.id]?.tags ?? [], note: (ratings[g.id]?.note ?? '').trim() }))
    const e = wrapUpErrors({ photoPath: photo ? 'set' : null, note, ratings: list }, dogs!.map((g) => g.id))
    setErrors(e)
    if (Object.keys(e).length || !photo) return
    await runner.add('dropoff', id, { photo, photoKey: newKey(), note: note.trim(), ratings: list })
    await endWalk()
    setSent(true)
  }

  return (
    <Screen footer={<Button big label="Send drop-off" onPress={() => void submit()} />}>
      <Stack>
        <Title>Drop-off</Title>
        {Object.keys(errors).length ? <Banner tone="danger">A few things are missing. They are marked below.</Banner> : null}
        <Card>
          <Heading>Photo</Heading>
          <PhotoTaker value={photo} onChange={setPhoto} demo={api.mode === 'demo'} label="Take the drop-off photo" />
          {errors.photo ? <Small>{errors.photo}</Small> : null}
        </Card>
        <Card>
          <Heading>Note for the owner</Heading>
          <Row>
            {NOTE_PHRASES.map((p) => (
              <Chip key={p} label={p} on={note.includes(p)} onPress={() => setNote((n) => (n.includes(p) ? n.replace(p, '').trim() : `${n} ${p}`.trim()))} />
            ))}
          </Row>
          <Field label="How did it go?" value={note} onChangeText={setNote} multiline maxLength={1000} error={errors.note} />
        </Card>
        {dogs.map((g) => (
          <Card key={g.id}>
            <Heading>{`Rate ${g.name}`}</Heading>
            <Small>Only walkers and the office see this.</Small>
            <Stars label={`Stars for ${g.name}`} value={ratings[g.id]?.stars ?? 0} onChange={(n) => rate(g.id, { stars: n })} />
            {errors[`stars.${g.id}`] ? <Small>{errors[`stars.${g.id}`]}</Small> : null}
            <Row>
              {DOG_RATING_TAGS.map((t) => {
                const on = ratings[g.id]?.tags.includes(t) ?? false
                return <Chip key={t} label={t} on={on} onPress={() => rate(g.id, { tags: on ? ratings[g.id]!.tags.filter((x) => x !== t) : [...(ratings[g.id]?.tags ?? []), t] })} />
              })}
            </Row>
            <Field label={`Note about ${g.name} for the next walker`} value={ratings[g.id]?.note ?? ''} onChangeText={(v) => rate(g.id, { note: v })} multiline maxLength={500} error={errors[`note.${g.id}`]} />
          </Card>
        ))}
      </Stack>
    </Screen>
  )
}
