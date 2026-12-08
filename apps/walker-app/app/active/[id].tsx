import { useEffect, useState } from 'react'
import { AppState, Linking } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import {
  describeRoute,
  formatTimer,
  halfwayDueAt,
  halfwayErrors,
  halfwayStatus,
  NOTE_PHRASES,
  ownerWait,
  pendingFor,
  routeName,
  shiftTimer,
  walkStage,
  type MyShiftDetailView,
  type RouteOptionView,
  type ShiftState,
  type WalkPhase,
} from '@opc/core'
import type { PhotoSource, ShiftDetail } from '@/lib/api'
import { newKey } from '@/lib/queue'
import { useApp } from '@/state/app'
import { locationStatus, type LocationStatus } from '@/native/location'
import { getSetting, setSetting } from '@/native/storage'
import { beginWalk, endWalk, halfwayQueued, pickedRoute, press, retryTracking, useWalkSession } from '@/state/walk'
import { money } from '@/ui/format'
import { Banner, Body, Button, Card, Chip, Field, Heading, Label, Loading, Price, Row, Screen, Small, Stack, Steps, Title } from '@/ui/kit'
import { PhotoTaker } from '@/ui/PhotoTaker'
import { RouteMap } from '@/ui/RouteMap'

const PHASE_STATE: Record<WalkPhase, ShiftState> = { approaching: 'claimed', arrived: 'arrived', walking: 'walking', returned: 'dropping_off', done: 'complete' }

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

const DEMO_HALFWAY_AFTER_MS = 60_000

/**
 * W-06 the active walk: five steps (arrive, start, halfway, head home, drop off), the route, the timer,
 * the halfway update and the owner-not-at-the-door wait (P-15). Every step is queued, so it works with
 * no signal; the phone's own geofence moves the steps, and the buttons are there when it does not.
 */
export default function ActiveWalk() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { api, runner, queue, me } = useApp()
  const { session, prompts, tracking } = useWalkSession()
  const [loc, setLoc] = useState<LocationStatus | null>(null)
  const now = useNow()
  const [d, setD] = useState<MyShiftDetailView | null>(null)
  const [terms, setTerms] = useState<{ bonusCents: number; feePct: number; waitEndsAt: string } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [routes, setRoutes] = useState<RouteOptionView[] | null>(null)
  const [picked, setPicked] = useState<string | 'own' | null>(null)
  const [halfOpen, setHalfOpen] = useState(false)
  const [photo, setPhoto] = useState<PhotoSource | null>(null)
  const [note, setNote] = useState('')
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({})
  const [noShow, setNoShow] = useState<'idle' | 'waiting' | 'done'>('idle')
  const [bonus, setBonus] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const demo = api.mode === 'demo' || !!me?.demo

  async function load(rebuild = false) {
    const r = await api.shift(id)
    let x: (MyShiftDetailView & Pick<ShiftDetail, 'ownerNoShow'>) | null = null
    if (r.body.ok && r.body.data.kind === 'mine') {
      x = r.body.data
      // Kept on the phone so the walk opens again with no signal (the app restarted mid-walk).
      if (api.mode === 'live') await setSetting(`walk:${id}`, JSON.stringify(x)).catch(() => {})
    } else if (r.status === 0) {
      const saved = await getSetting(`walk:${id}`).catch(() => null)
      if (saved) x = JSON.parse(saved) as typeof x
    }
    // The walk already ended or moved on (finished, cancelled, no longer this walker's): stop any
    // recording and go back to Today. A lost connection is not that: the walk carries on.
    const over = x ? ['complete', 'cancelled', 'no_show', 'open'].includes(x.state) : r.status >= 400 && r.status < 500
    if (over) {
      if ((await getSetting('activeShift').catch(() => null)) === id) await endWalk()
      await setSetting(`walk:${id}`, null).catch(() => {})
      router.replace('/today')
      return
    }
    if (!x) {
      setErr(r.body.ok ? 'This walk is not yours.' : r.body.message)
      return
    }
    setD(x)
    setTerms(x.ownerNoShow ?? null)
    setPicked(x.walk.ownRoute ? 'own' : x.walk.routeOptionId)
    await beginWalk(x, runner, { native: api.mode === 'live', rebuild })
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  useEffect(() => {
    void api.routes(id).then((r) => r.body.ok && setRoutes(r.body.data.routes))
  }, [api, id])
  // Location settings, checked again whenever the walker comes back from the phone's Settings app.
  useEffect(() => {
    if (api.mode !== 'live') return
    const check = () => void locationStatus().then(setLoc).catch(() => {})
    check()
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return
      check()
      if (tracking === 'failed') void retryTracking()
    })
    return () => sub.remove()
  }, [api, tracking])

  if (err) return <Screen><Banner tone="danger">{err}</Banner></Screen>
  if (!d || !session || session.shiftId !== id) return <Loading />

  if (noShow === 'done') {
    return (
      <Screen footer={<Button big label="Back to Today" onPress={() => router.replace('/today')} />}>
        <Stack>
          <Title>Thanks for waiting</Title>
          <Body>{`We cancelled the walk as an owner no-show and told the owner. ${bonus != null ? `You get ${money(bonus)} for your time.` : ''}`}</Body>
        </Stack>
      </Screen>
    )
  }

  const phase = session.machine.phase
  const state = PHASE_STATE[phase]
  const startedAt = session.machine.walkStartedAt ? new Date(session.machine.walkStartedAt) : d.walk.walkStartedAt ? new Date(d.walk.walkStartedAt) : null
  // Demo walks open the halfway update after one minute, so a reviewer need not wait half the walk.
  const due = startedAt ? (demo ? new Date(startedAt.getTime() + DEMO_HALFWAY_AFTER_MS) : halfwayDueAt(startedAt, d.durationMin)) : null
  const hw = halfwayStatus(now, due, session.machine.halfwayDone ? now : null)
  const stage = walkStage({ state, halfwayDone: session.machine.halfwayDone, halfway: hw, routeChosen: session.routeChosen, geo: phase })
  const timer = shiftTimer(now, startedAt, d.durationMin)
  const pending = pendingFor(queue, id)
  const arrivedAt = d.walk.arrivedAt ? new Date(d.walk.arrivedAt) : null
  const wait = arrivedAt ? ownerWait(arrivedAt, now) : null
  const chosen = routes?.find((r) => r.id === picked) ?? null

  async function choose(v: string | 'own') {
    setPicked(v)
    await runner.add('route', id, v === 'own' ? { own: true } : { routeOptionId: v })
    await pickedRoute()
  }

  async function main() {
    if (stage.key === 'arrive') await press('arrive')
    else if (stage.key === 'start') await press('start')
    else if (stage.key === 'halfway') setHalfOpen(true)
    else if (stage.key === 'return') await press('return')
    else if (stage.key === 'dropoff') router.push(`/wrapup/${id}`)
  }

  async function sendHalfway() {
    const e = halfwayErrors({ photoPath: photo ? 'set' : null, note })
    setFieldErr(e)
    if (Object.keys(e).length || !photo) return
    await runner.add('halfway', id, { photo, photoKey: newKey(), note: note.trim() })
    halfwayQueued()
    setHalfOpen(false)
    setPhoto(null)
    setNote('')
  }

  const footer = halfOpen ? null : (
    <>
      {stage.button ? <Button big label={stage.button} disabled={!stage.enabled} onPress={() => void main()} hint={stage.hint} /> : null}
      {demo && state === 'claimed' ? (
        <Button
          kind="secondary"
          label="Simulate arrival"
          hint="Demo only. Marks you at the house without going there."
          busy={busy}
          onPress={async () => {
            setBusy(true)
            const r = await api.simulateArrival(id)
            setBusy(false)
            if (r.body.ok) await load(true)
            else setErr(r.body.message)
          }}
        />
      ) : null}
    </>
  )

  return (
    <Screen footer={footer}>
      <Stack>
        <Steps index={stage.index} total={stage.total} label={stage.label} />
        <Body muted>{stage.hint}</Body>
        {tracking === 'failed' || loc?.permission === 'denied' || loc?.servicesOn === false ? (
          <Card>
            <Banner tone="danger">
              {loc?.servicesOn === false
                ? 'Location Services are off on this phone, so this walk is not being recorded. Turn them on in Settings, Privacy & Security, Location Services.'
                : 'This walk is not being recorded because location is off for this app. Turn it on, then come back here.'}
            </Banner>
            <Button label="Open Settings" onPress={() => void Linking.openSettings()} hint="Location: choose Always, with Precise Location on" />
          </Card>
        ) : loc?.permission === 'foreground_only' && api.mode === 'live' ? (
          <Banner tone="warning">Location is set to While Using the App. The walk still records with the screen locked, but choose Always in Settings so it carries on if the phone closes the app.</Banner>
        ) : null}
        {loc && !loc.precise && loc.permission !== 'denied' ? (
          <Card>
            <Banner tone="warning">Precise Location is off, so the map the owner sees will be rough. Turn on Precise Location for this app in Settings.</Banner>
            <Button kind="secondary" label="Open Settings" onPress={() => void Linking.openSettings()} />
          </Card>
        ) : null}
        {tracking === 'on' ? <Small>Recording the walk. You can lock the phone and pocket it. Do not swipe the app closed until drop-off.</Small> : null}
        {pending ? <Small>{`${pending} step${pending === 1 ? '' : 's'} waiting for signal. Keep going, they will send.`}</Small> : null}
        {prompts.includes('pick_route') ? <Banner tone="warning">You left the house. Pick a route so the owner knows where you are headed.</Banner> : null}
        {prompts.includes('halfway_needed') ? <Banner tone="warning">You are back early. Send the halfway update first, then head home.</Banner> : null}

        {startedAt ? (
          <Card>
            <Label>Walk time</Label>
            <Price>{formatTimer(timer.elapsedS)}</Price>
            <Small>{timer.overS ? `${formatTimer(timer.overS)} over the scheduled time` : `${formatTimer(timer.remainingS)} to go`}</Small>
            {hw.status === 'waiting' ? <Small>{`Halfway update in ${formatTimer(hw.secondsLeft)}`}</Small> : null}
            {hw.status === 'due' ? <Small>Halfway update is due now.</Small> : null}
          </Card>
        ) : null}

        {halfOpen ? (
          <Card>
            <Heading>Halfway update</Heading>
            <Body muted>A photo and a short note for the owner.</Body>
            <PhotoTaker value={photo} onChange={setPhoto} demo={api.mode === 'demo'} label="Take the halfway photo" />
            {fieldErr.photo ? <Small>{fieldErr.photo}</Small> : null}
            <Row>
              {NOTE_PHRASES.map((p) => (
                <Chip key={p} label={p} on={note.includes(p)} onPress={() => setNote((n) => (n.includes(p) ? n.replace(p, '').trim() : `${n} ${p}`.trim()))} />
              ))}
            </Row>
            <Field label="Note for the owner" value={note} onChangeText={setNote} multiline maxLength={1000} error={fieldErr.note} />
            <Button big label="Send halfway update" onPress={() => void sendHalfway()} />
            <Button kind="quiet" label="Not yet" onPress={() => setHalfOpen(false)} />
          </Card>
        ) : null}

        {(state === 'claimed' || state === 'arrived') && d.address.lat != null && d.address.lng != null ? (
          <Card>
            <Heading>Route</Heading>
            <RouteMap home={{ lat: d.address.lat, lng: d.address.lng }} polyline={chosen?.polyline ?? null} label={chosen ? `${routeName(chosen.optionIndex)} on a map` : 'The house on a map'} />
            <Row>
              {(routes ?? []).map((r) => (
                <Chip key={r.id} label={`${routeName(r.optionIndex)}: ${describeRoute(r.distanceM, r.durationS)}`} on={picked === r.id} onPress={() => void choose(r.id)} />
              ))}
              <Chip label="My own route" on={picked === 'own'} onPress={() => void choose('own')} />
            </Row>
            {routes && !routes.length ? <Small>No suggested loops for this home yet. Choose your own route.</Small> : null}
          </Card>
        ) : null}

        {state === 'arrived' && !startedAt && wait ? (
          <Card>
            <Heading>No one at the door?</Heading>
            {noShow === 'idle' ? (
              <>
                <Body>Knock, ring and check the entry details. If no one lets you in, wait here 15 minutes from when you arrived.</Body>
                <Button kind="secondary" label="No one is home" onPress={() => setNoShow('waiting')} />
              </>
            ) : wait.canConfirm ? (
              <>
                <Body>{`You waited 15 minutes. We will cancel this walk as an owner no-show${terms ? ` and pay you ${money(terms.bonusCents)}` : ''}.`}</Body>
                <Button
                  kind="danger"
                  label="Confirm no one came"
                  busy={busy}
                  onPress={async () => {
                    setBusy(true)
                    const r = await api.ownerNoShow(id)
                    setBusy(false)
                    if (r.body.ok) {
                      setBonus(r.body.data.bonusCents)
                      await endWalk()
                      setNoShow('done')
                    } else setErr(r.body.message)
                  }}
                />
              </>
            ) : (
              <>
                <Price>{formatTimer(wait.secondsLeft)}</Price>
                <Body>Keep trying the door and the owner. You can confirm when the timer ends.</Body>
                <Button kind="quiet" label="They answered" onPress={() => setNoShow('idle')} />
              </>
            )}
          </Card>
        ) : null}

        <Card>
          <Heading>{d.dogs.map((g) => g.name).join(' and ')}</Heading>
          <Small>{d.address.line}</Small>
          <Button kind="secondary" label="Walk details and entry" onPress={() => router.push(`/shift/${id}`)} />
        </Card>
        <Button kind="danger" label="Report a problem" onPress={() => router.push({ pathname: '/report', params: { shiftId: id } })} />
      </Stack>
    </Screen>
  )
}
