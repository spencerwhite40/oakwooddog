import { Linking } from 'react-native'
import { router } from 'expo-router'
import { useCameraPermissions } from 'expo-camera'
import { Banner, Body, Button, Card, Heading, Screen, Stack, Title } from '@/ui/kit'

/** P-17 camera explainer, shown before the system prompt. */
export default function CameraPermission() {
  const [perm, ask] = useCameraPermissions()
  const footer = perm?.granted ? (
    <Button big label="Done" onPress={() => router.back()} />
  ) : perm && !perm.canAskAgain ? (
    <Button big label="Open phone settings" onPress={() => void Linking.openSettings()} />
  ) : (
    <Button big label="Continue" onPress={() => void ask()} hint="Your phone will ask you next" />
  )
  return (
    <Screen footer={footer}>
      <Stack>
        <Title>Camera for walk photos</Title>
        <Card>
          <Heading>What we use it for</Heading>
          <Body>Each walk has two photos: one at the halfway point and one at drop-off. The owner sees them with your note.</Body>
        </Card>
        <Card>
          <Heading>What we do not do</Heading>
          <Body>We never open the camera on our own and never look at your photo library. Photos are shrunk on your phone and their location tags are removed before they upload.</Body>
        </Card>
        {perm?.granted ? <Banner tone="success">All set.</Banner> : null}
        {perm && !perm.granted && !perm.canAskAgain ? <Banner tone="warning">The camera is off for this app. Turn it on in your phone settings.</Banner> : null}
      </Stack>
    </Screen>
  )
}
