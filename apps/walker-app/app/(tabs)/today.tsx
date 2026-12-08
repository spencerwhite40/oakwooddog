import { useCallback, useEffect, useState } from 'react'
import { AppState } from 'react-native'
import type { OfferView } from '@opc/core'
import { router, useFocusEffect } from 'expo-router'
import { DEMO_BANNER } from '@/lib/demoApi'
import { locationStatus, type LocationStatus } from '@/native/location'
import { newKey } from '@/lib/queue'
import { useApp, useLoad } from '@/state/app'
import { MyShiftCard, ShiftCard } from '@/ui/cards'
import { money, when } from '@/ui/format'
import { Banner, Body, Button, Card, Heading, Loading, Price, Row, Screen, Small, Stack, Title } from '@/ui/kit'

/** W-02 Today: the next walk, today's walks, walks near me, this week's pay, standing and holds. */
export default function Today() {
  const { api, online, queue } = useApp()
  const { data, error, loading, reload } = useLoad((a) => a.today())
  const offers = useLoad((a) => a.offers())
  const reloadOffers = offers.reload
  useFocusEffect(
    useCallback(() => {
      void reload()
      void reloadOffers()
    }, [reload, reloadOffers]),
  )
  if (loading && !data) return <Loading />
  if (!data) return <Screen>{error ? <Banner tone="danger">{error.message}</Banner> : null}</Screen>

  return (
    <Screen>
      <Stack>
        {api.mode === 'demo' ? <Banner tone="warning">{DEMO_BANNER}</Banner> : null}
        {!online ? <Banner tone="warning">{`You are offline. ${queue.items.length ? `${queue.items.length} steps will send when you are back online.` : 'We will catch up when you are back online.'}`}</Banner> : null}
        <Title>{data.greetingName ? `Hi, ${data.greetingName}` : 'Today'}</Title>
        {api.mode === 'live' ? <LocationCheck /> : null}
        {data.holds.length ? <Banner tone="warning">{`Weather hold until ${when(data.holds[0]!.endsAt)}. ${data.holds[0]!.reason}`}</Banner> : null}
        {data.standing.deactivated ? (
          <Banner tone="danger">Your account is paused after missed walks. Contact the office.</Banner>
        ) : data.standing.activeStrikes ? (
          <Banner tone="warning">{`You have ${data.standing.activeStrikes} of ${data.standing.limit} strikes. They clear with time.`}</Banner>
        ) : null}

        {offers.data?.length ? (
          <>
            <Heading>Offered to you</Heading>
            {offers.data.map((o) => (
              <OfferCard
                key={o.offerId}
                o={o}
                onDone={() => {
                  void reload()
                  void reloadOffers()
                }}
              />
            ))}
          </>
        ) : null}

        <Heading>Next walk</Heading>
        {data.next ? <MyShiftCard s={data.next} /> : <Body muted>{data.solo ? 'No walks booked yet. New bookings show up here on their own.' : 'No walks booked yet. The board has open walks.'}</Body>}

        {data.today.length > 1 ? (
          <>
            <Heading>Later today</Heading>
            {data.today.slice(1).map((s) => (
              <MyShiftCard key={s.id} s={s} />
            ))}
          </>
        ) : null}

        <Card>
          <Small>This week</Small>
          <Row>
            <Price>{money(data.weekEarnedCents)}</Price>
            <Small>{`${data.weekWalks} walk${data.weekWalks === 1 ? '' : 's'}`}</Small>
          </Row>
          <Button kind="secondary" label="See earnings" onPress={() => router.push('/earnings')} />
        </Card>

        {data.boardLocked || data.solo ? null : (
          <>
            <Heading>Near you</Heading>
            {data.urgentOpen ? <Banner tone="info">{`${data.urgentOpen} walk${data.urgentOpen === 1 ? '' : 's'} near you start in the next six hours.`}</Banner> : null}
            {data.nearMe.length ? data.nearMe.map((s) => <ShiftCard key={s.id} s={s} />) : <Body muted>Nothing open near you right now.</Body>}
            <Button label="Open the board" onPress={() => router.push('/board')} />
          </>
        )}
      </Stack>
    </Screen>
  )
}

/**
 * Before the first walk of the day: is the phone set to record a walk with the screen locked? Shown only
 * when something needs changing, and checked again whenever the app comes back to the front.
 */
function LocationCheck() {
  const [st, setSt] = useState<LocationStatus | null>(null)
  useEffect(() => {
    const check = () => void locationStatus().then(setSt).catch(() => {})
    check()
    const sub = AppState.addEventListener('change', (s) => s === 'active' && check())
    return () => sub.remove()
  }, [])
  if (!st || (st.permission === 'granted' && st.precise && st.servicesOn)) return null
  const what =
    st.servicesOn === false
      ? 'Location Services are off on this phone.'
      : st.permission === 'undetermined'
        ? 'Location is not set up yet.'
        : st.permission === 'denied'
          ? 'Location is off for this app.'
          : st.permission === 'foreground_only'
            ? 'Location is only on while the app is open.'
            : 'Precise Location is off.'
  return (
    <Card>
      <Banner tone="warning">{`${what} Walks will not record properly with the phone locked until this is fixed.`}</Banner>
      <Button label="Set up location" onPress={() => router.push('/permissions/location')} />
    </Card>
  )
}

/** P-23: an offer the office sent this walker. Accepting claims it; the key makes a retried tap safe. */
function OfferCard({ o, onDone }: { o: OfferView; onDone: () => void }) {
  const { api } = useApp()
  const [busy, setBusy] = useState<'accept' | 'decline' | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [key] = useState(() => ({ accept: newKey(), decline: newKey() }))
  const act = async (action: 'accept' | 'decline') => {
    setBusy(action)
    setMsg(null)
    const r = await api.respondOffer(o.offerId, action, key[action])
    setBusy(null)
    if (r.body.ok) onDone()
    else setMsg(r.body.message)
  }
  return (
    <Card>
      <ShiftCard s={o.shift} />
      {o.reason ? <Body>{o.reason}</Body> : null}
      {o.expiresAt ? <Small>{`Offer open until ${when(o.expiresAt)}`}</Small> : null}
      {msg ? <Banner tone="danger">{msg}</Banner> : null}
      <Row>
        <Button label="Accept" busy={busy === 'accept'} disabled={busy != null} onPress={() => void act('accept')} />
        <Button kind="secondary" label="Decline" busy={busy === 'decline'} disabled={busy != null} onPress={() => void act('decline')} />
      </Row>
    </Card>
  )
}
