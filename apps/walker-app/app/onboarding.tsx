import { useCallback, useState } from 'react'
import { Linking } from 'react-native'
import Constants from 'expo-constants'
import { router, useFocusEffect } from 'expo-router'
import { useApp } from '@/state/app'
import { Banner, Body, Button, Card, Heading, Row, Screen, Small, Stack, Title } from '@/ui/kit'

/**
 * W-01 onboarding checklist. The agreement, training and availability are done on the website, which
 * opens from here; this screen checks again when the walker comes back. Then the two permission
 * explainers (P-16, P-17) before the board opens.
 */
export default function Onboarding() {
  const { me, refreshMe, signOut } = useApp()
  const [busy, setBusy] = useState(false)
  useFocusEffect(
    useCallback(() => {
      void refreshMe()
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []),
  )
  const web = (process.env.EXPO_PUBLIC_API_BASE_URL || (Constants.expoConfig?.extra as { apiBaseUrl?: string } | undefined)?.apiBaseUrl || '').replace(/\/$/, '')
  if (!me) return null

  return (
    <Screen
      footer={
        <>
          <Button
            big
            label={me.checklist.complete && me.status === 'active' ? 'Go to Today' : 'Check again'}
            busy={busy}
            onPress={async () => {
              setBusy(true)
              await refreshMe()
              setBusy(false)
              if (me.checklist.complete && me.status === 'active') router.replace('/today')
            }}
          />
          <Button kind="quiet" label="Sign out" onPress={() => void signOut().then(() => router.replace('/sign-in'))} />
        </>
      }
    >
      <Stack>
        <Title>{me.firstName ? `Welcome, ${me.firstName}` : 'Welcome'}</Title>
        <Body muted>{`${me.checklist.done} of ${me.checklist.total} done. Finish these to start claiming walks.`}</Body>
        {me.status === 'pending' ? <Banner tone="info">We are still reviewing your application. We will email you when you are approved.</Banner> : null}
        {me.status === 'deactivated' ? <Banner tone="danger">Your walker account is paused. Contact the office to talk it through.</Banner> : null}
        {me.checklist.items.map((i) => (
          <Card key={i.key}>
            <Row>
              <Heading>{`${i.done ? '✓' : '○'} ${i.title}`}</Heading>
            </Row>
            <Body muted>{i.body}</Body>
            {!i.done && i.webPath && web ? <Button kind="secondary" label="Open on the website" onPress={() => void Linking.openURL(`${web}${i.webPath}`)} /> : null}
          </Card>
        ))}
        <Heading>On your phone</Heading>
        <Card>
          <Body>Location, so the owner sees the walk and we know when you arrive.</Body>
          <Button kind="secondary" label="Set up location" onPress={() => router.push('/permissions/location')} />
        </Card>
        <Card>
          <Body>Camera, for the halfway and drop-off photos.</Body>
          <Button kind="secondary" label="Set up camera" onPress={() => router.push('/permissions/camera')} />
        </Card>
        <Small>Questions? The office can help with any step.</Small>
      </Stack>
    </Screen>
  )
}
