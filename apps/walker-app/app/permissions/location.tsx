import { useEffect, useState } from 'react'
import { Linking } from 'react-native'
import { router } from 'expo-router'
import { askLocation, locationPermission, type PermissionState } from '@/native/location'
import { Banner, Body, Button, Card, Heading, Screen, Stack, Title } from '@/ui/kit'

/**
 * P-16 location explainer, shown before the system prompt. It says what is recorded and when, in plain
 * words, so the walker can choose with the facts.
 */
export default function LocationPermission() {
  const [state, setState] = useState<PermissionState | null>(null)
  useEffect(() => {
    void locationPermission().then(setState)
  }, [])
  return (
    <Screen
      footer={
        state === 'granted' ? (
          <Button big label="Done" onPress={() => router.back()} />
        ) : state === 'denied' ? (
          <Button big label="Open phone settings" onPress={() => void Linking.openSettings()} />
        ) : (
          <Button big label="Continue" onPress={async () => setState(await askLocation())} hint="Your phone will ask you next" />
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
          <Body>Your phone is in your pocket during a walk. "Always" lets the walk keep recording with the screen off. Android shows a notice while it runs.</Body>
        </Card>
        {state === 'foreground_only' ? <Banner tone="warning">Location is on only while the app is open. Pick "Always" in your phone settings so walks record with the screen off.</Banner> : null}
        {state === 'denied' ? <Banner tone="warning">Location is off. You can still tap the steps by hand, and the office will see they were manual.</Banner> : null}
        {state === 'granted' ? <Banner tone="success">All set.</Banner> : null}
      </Stack>
    </Screen>
  )
}
