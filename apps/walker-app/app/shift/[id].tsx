import { useState } from 'react'
import { Linking } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import type { AccessView, ShiftCardView } from '@opc/core'
import { newKey } from '@/lib/queue'
import { useApp, useLoad } from '@/state/app'
import { ShiftCard } from '@/ui/cards'
import { money, rate, sizeLabel, when } from '@/ui/format'
import { Banner, Body, Button, Card, Chip, Heading, Label, Loading, Price, Row, Rule, Screen, Small, Stack, Title } from '@/ui/kit'

const REASONS = [
  { key: 'schedule', label: 'Schedule changed' },
  { key: 'sick', label: 'I am sick' },
  { key: 'transport', label: 'No ride' },
  { key: 'other', label: 'Something else' },
] as const

const ACCESS_LABELS: Record<string, string> = {
  keyLocation: 'Key',
  lockboxCode: 'Lockbox code',
  smartLock: 'Smart lock',
  garageCode: 'Garage code',
  doorCode: 'Door code',
  alarmInfo: 'Alarm',
  entryInstructions: 'How to get in',
}

/**
 * W-04 walk detail. An open walk shows the pay breakdown and the Claim button (P-12); losing a race
 * shows the next best walks (P-30). The walker's own walk shows the home, the dogs, home access and
 * release with the penalty spelled out first.
 */
export default function ShiftScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { api } = useApp()
  const { data, error, loading, reload } = useLoad((a) => a.shift(id), [id])
  const [busy, setBusy] = useState(false)
  const [lost, setLost] = useState<{ message: string; next: ShiftCardView[] } | null>(null)
  const [claimed, setClaimed] = useState<string | null>(null)
  const [releasing, setReleasing] = useState(false)
  const [reason, setReason] = useState<(typeof REASONS)[number]['key'] | null>(null)
  const [access, setAccess] = useState<AccessView | null>(null)
  const [note, setNote] = useState<string | null>(null)

  if (loading && !data) return <Loading />
  if (lost) {
    return (
      <Screen>
        <Stack>
          <Banner tone="warning">{lost.message}</Banner>
          <Heading>These are close and still open</Heading>
          {lost.next.length ? lost.next.map((s) => <ShiftCard key={s.id} s={s} />) : <Body muted>Nothing similar right now. Check the board again soon.</Body>}
          <Button kind="secondary" label="Back to the board" onPress={() => router.replace('/board')} />
        </Stack>
      </Screen>
    )
  }
  if (!data) return <Screen>{error ? <Banner tone="danger">{error.message}</Banner> : null}</Screen>

  if (data.kind === 'past') {
    return (
      <Screen>
        <Banner tone="info">This walk is finished. Its pay is under Earnings.</Banner>
        <Button kind="secondary" label="See pay for this walk" onPress={() => router.push(`/pay/${id}`)} />
      </Screen>
    )
  }

  if (data.kind === 'open') {
    const s = data.shift
    const b = data.breakdown
    return (
      <Screen
        footer={
          <Button
            big
            label={`Claim for ${money(s.payCents)}`}
            busy={busy}
            onPress={async () => {
              setBusy(true)
              const r = await api.claim(s.id)
              setBusy(false)
              if (r.body.ok) {
                setClaimed(`It is yours. Pay is locked at ${money(r.body.data.lockedPayCents)}.`)
                void reload()
              } else if (r.lost) setLost({ message: r.body.message, next: r.lost.nextBest })
              else setNote(r.body.message)
            }}
          />
        }
      >
        <Stack>
          {note ? <Banner tone="danger">{note}</Banner> : null}
          <Title>{s.serviceName}</Title>
          <Body>{when(s.start)}</Body>
          <Small>{s.area}</Small>
          <Card>
            <Label>Pay</Label>
            <Price>{money(b.payCents)}</Price>
            <Small>{`${rate(b.baseRateCentsPerHr)} base${b.adjustCentsPerHr ? `, plus ${rate(b.adjustCentsPerHr)}` : ''}, for ${b.walkerMinutes} minutes`}</Small>
            <Small>Your pay counts drive time to and from the house.</Small>
          </Card>
          <Card>
            <Label>Dogs</Label>
            <Body>{`${s.dogCount} dog${s.dogCount === 1 ? '' : 's'}: ${s.dogSizes.map(sizeLabel).join(', ')}`}</Body>
            {s.ratingCount ? <Small>{`Walkers rate this home ${s.ratingAvg?.toFixed(1)} of 5 from ${s.ratingCount} walks.`}</Small> : null}
            {s.recentNotes.map((n, i) => (
              <Small key={i}>{`“${n}”`}</Small>
            ))}
            {s.biteHistory ? <Banner tone="warning">One of these dogs has a bite history. Read the notes before you claim.</Banner> : null}
            {s.reactiveTo.length ? <Small>{`Reactive to ${s.reactiveTo.join(', ')}.`}</Small> : null}
          </Card>
          <Small>You see the address and home access after you claim.</Small>
        </Stack>
      </Screen>
    )
  }

  const d = data
  const r = d.release
  const active = ['arrived', 'walking', 'dropping_off'].includes(d.state)
  return (
    <Screen
      footer={
        d.state === 'claimed' || active ? (
          <Button big label={active ? 'Back to the walk' : 'Start this walk'} onPress={() => router.push(`/active/${d.id}`)} hint="Opens the walk screen with the route and the steps" />
        ) : null
      }
    >
      <Stack>
        {claimed ? <Banner tone="success">{claimed}</Banner> : null}
        <Title>{d.serviceName}</Title>
        <Body>{when(d.start)}</Body>
        <Card>
          <Label>Address</Label>
          <Body>{d.address.line}</Body>
          {d.address.lat != null ? (
            <Button kind="secondary" label="Directions" onPress={() => void Linking.openURL(`https://maps.apple.com/?daddr=${d.address.lat},${d.address.lng}`)} />
          ) : null}
          {d.ownerFirstName ? <Small>{`Owner: ${d.ownerFirstName}`}</Small> : null}
        </Card>
        <Card>
          <Label>Pay</Label>
          <Price>{money(d.lockedPayCents)}</Price>
          <Small>{`${rate(d.lockedRateCentsPerHr)} for ${d.walkerMinutes} minutes. Locked when you claimed.`}</Small>
        </Card>
        {d.dogs.map((g) => (
          <Card key={g.id}>
            <Heading>{g.name}</Heading>
            <Small>{[g.breed, g.sizeClass ? sizeLabel(g.sizeClass) : null].filter(Boolean).join(', ')}</Small>
            {g.biteHistory ? <Banner tone="warning">Bite history. Keep a short leash and avoid other dogs.</Banner> : null}
            {g.reactiveTo.length ? <Body>{`Reactive to ${g.reactiveTo.join(', ')}.`}</Body> : null}
            {g.leashBehavior ? <Body>{`On the leash: ${g.leashBehavior}`}</Body> : null}
            {g.specialInstructions ? <Body>{g.specialInstructions}</Body> : null}
            {g.medications ? <Body>{`Medication: ${g.medications}`}</Body> : null}
          </Card>
        ))}
        <Card>
          <Label>Home access</Label>
          {d.accessNotes
            ? Object.entries(d.accessNotes)
                .filter(([, v]) => v)
                .map(([k, v]) => <Small key={k}>{v as string}</Small>)
            : null}
          {access ? (
            <>
              {Object.entries(access.values).map(([k, v]) => (
                <Body key={k}>{`${ACCESS_LABELS[k] ?? k}: ${v ?? 'Not readable. Call the office.'}`}</Body>
              ))}
              {!Object.keys(access.values).length ? <Body>The owner will let you in.</Body> : null}
              <Button kind="quiet" label="Hide" onPress={() => setAccess(null)} />
            </>
          ) : (
            <Button
              kind="secondary"
              label="Show entry details"
              hint="Each time you open these, we note it for the owner's peace of mind"
              onPress={async () => {
                const a = await api.access(d.id)
                if (a.body.ok) setAccess(a.body.data)
                else setNote(a.body.message)
              }}
            />
          )}
          <Small>We note each time entry details are opened.</Small>
        </Card>
        {note ? <Banner tone="danger">{note}</Banner> : null}

        {d.state === 'claimed' && r ? (
          <Card>
            <Heading>Can't make it?</Heading>
            {r.weatherHold ? (
              <Body>A weather hold is on. You can release with no penalty.</Body>
            ) : r.penalized ? (
              <Body>{`This walk starts in ${Math.round(r.hoursUntilStart)} hours. Releasing now costs ${money(r.deductionCents)}${r.strike ? ' and a strike' : ''}.`}</Body>
            ) : (
              <Body>{`Release more than ${r.waiverHours} hours ahead and there is no penalty.`}</Body>
            )}
            {releasing ? (
              <>
                <Row>
                  {REASONS.map((x) => (
                    <Chip key={x.key} label={x.label} on={reason === x.key} onPress={() => setReason(x.key)} />
                  ))}
                </Row>
                <Button
                  kind="danger"
                  label="Release this walk"
                  disabled={!reason}
                  busy={busy}
                  onPress={async () => {
                    if (!reason) return
                    setBusy(true)
                    const x = await api.release(d.id, reason, newKey())
                    setBusy(false)
                    if (x.body.ok) router.replace('/shifts')
                    else setNote(x.body.message)
                  }}
                />
                <Button kind="quiet" label="Keep the walk" onPress={() => setReleasing(false)} />
              </>
            ) : (
              <Button kind="secondary" label="Release" onPress={() => setReleasing(true)} />
            )}
          </Card>
        ) : null}
        <Rule />
        <Button kind="quiet" label="Report a problem" onPress={() => router.push({ pathname: '/report', params: { shiftId: d.id } })} />
      </Stack>
    </Screen>
  )
}
