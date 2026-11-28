import { router } from 'expo-router'
import { useApp } from '@/state/app'
import { Banner, Body, Button, Card, Heading, Screen, Stack, Title } from '@/ui/kit'

/**
 * W-17 demo mode. Everything runs on sample walks on this phone. No account is needed, nothing is sent,
 * and no money moves. Simulate arrival stands in for walking to a house.
 */
export default function Demo() {
  const { api, enterDemo, signOut } = useApp()
  const inDemo = api.mode === 'demo'
  return (
    <Screen
      footer={
        inDemo ? (
          <Button big label="Leave demo mode" onPress={() => void signOut().then(() => router.replace('/sign-in'))} />
        ) : (
          <Button big label="Start the demo" onPress={() => void enterDemo().then(() => router.replace('/today'))} />
        )
      }
    >
      <Stack>
        <Title>Try the app with sample walks</Title>
        <Banner tone="warning">Sample walks only. No real dogs, owners or money.</Banner>
        <Card>
          <Heading>What you can try</Heading>
          <Body>Claim a walk from the board, open the walk, tap Simulate arrival, pick a route, send the halfway update and finish with a drop-off and a rating.</Body>
        </Card>
        <Card>
          <Heading>What stays real</Heading>
          <Body>Nothing. The demo never reaches our servers. Leave it any time from More.</Body>
        </Card>
      </Stack>
    </Screen>
  )
}
