import { useEffect, useState } from 'react'
import { AppState, Linking, Platform } from 'react-native'
import { router } from 'expo-router'
import { askLocation, locationStatus, type LocationStatus } from '@/native/location'
import { Banner, Body, Button, Card, Heading, Screen, Small, Stack, Title } from '@/ui/kit'

const ios = Platform.OS === 'ios'

/**
 * P-16 location explainer, shown before the system prompt. It says what is recorded and when, in plain
 * words, so the walker can choose with the facts. iPhone asks in two steps: "While Using the App" first,
 * then a second prompt offers "Change to Always Allow". The screen checks again when the walker comes
 * back from Settings, so it never shows stale advice.
 */
export default function LocationPermission() {
  const [st, setSt] = useState<LocationStatus | null>(null)
  const [asked, setAsked] = useState(false)
  useEffect(() => {
    const check = () => void locationStatus().then(setSt).catch(() => {})
    check()
    const sub = AppState.addEventListener('change', (s) => s === 'active' && check())
    return () => sub.remove()
  }, [])

  const state = st?.permission ?? null
  const allGood = state === 'granted' && st?.precise && st?.servicesOn
  // After the phone's own prompts, anything short of Always is changed in Settings, not by asking again.
  const toSettings = state === 'denied' || (state === 'foreground_only' && asked) || (st && !st.precise) || st?.servicesOn === false

  return (
    <Screen
      footer={
        allGood ? (
          <Button big label="Done" onPress={() => router.back()} />
        ) : toSettings ? (
          <>
            <Button big label="Open Settings" onPress={() => void Linking.openSettings()} hint={ios ? 'Location: Always, and Precise Location on' : 'Location: Allow all the time'} />
            <Button kind="quiet" label="Not now" onPress={() => router.back()} />
          </>
        ) : (
          <Button
            big
            label="Continue"
            onPress={async () => {
              await askLocation()
              setAsked(true)
              setSt(await locationStatus())
            }}
            hint="Your phone will ask you next"
          />
        )
      }
    >
      <Stack>
        <Title>Location during walks</Title>
        <Card>
          <Heading>What we use it for</Heading>
          <Body>We mark when you reach the house, draw the walk for the owner, and notice when you are back.</Body>
        </Card>
        <Card>
          <Heading>When it is on</Heading>
          <Body>Only from the moment you arrive at the house until you drop the dog off. Nothing is recorded on your way there, between walks or when you are off.</Body>
        </Card>
        <Card>
          <Heading>Why "Always"</Heading>
          <Body>
            {ios
              ? 'Your phone is in your pocket during a walk. With Always, the walk keeps recording with the screen locked, even if the phone closes the app to save memory. A blue location pill shows at the top of the screen while it records.'
              : 'Your phone is in your pocket during a walk. Allow all the time lets the walk keep recording with the screen off. A notice shows while it runs.'}
          </Body>
          {ios ? <Small>When the phone asks, tap "Allow While Using App". A second message then offers "Change to Always Allow": tap that too. Keep Precise Location on.</Small> : null}
        </Card>
        {st?.servicesOn === false ? <Banner tone="warning">Location Services are off for the whole phone. Turn them on in Settings, Privacy & Security, Location Services.</Banner> : null}
        {state === 'foreground_only' ? (
          <Banner tone="warning">{ios ? 'Location is set to While Using the App. In Settings, tap Location and choose Always.' : 'Location is on only while the app is open. In Settings, choose Allow all the time.'}</Banner>
        ) : null}
        {st && state !== 'denied' && !st.precise ? <Banner tone="warning">Precise Location is off, so walk maps will be rough. Turn it on in Settings, under Location.</Banner> : null}
        {state === 'denied' ? <Banner tone="warning">Location is off for this app. You can still tap the steps by hand, and the office will see they were manual. To record walks, turn it on in Settings.</Banner> : null}
        {allGood ? <Banner tone="success">All set. Walks will record with the phone locked.</Banner> : null}
      </Stack>
    </Screen>
  )
}
