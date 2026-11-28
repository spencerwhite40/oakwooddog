import { router } from 'expo-router'
import { useApp } from '@/state/app'
import { Banner, Body, Button, Card, Heading, Screen, Small, Stack } from '@/ui/kit'

/** More: report a problem, phone permissions, the offline queue, demo mode and sign out. */
export default function More() {
  const { me, api, queue, rejected, dismissRejected, runner, signOut } = useApp()
  return (
    <Screen>
      <Stack>
        {me ? <Heading>{me.firstName ?? 'Your account'}</Heading> : null}
        {api.mode === 'demo' ? <Banner tone="warning">You are in demo mode.</Banner> : null}
        <Button big kind="danger" label="Report a problem" onPress={() => router.push('/report')} hint="Lost dog, bite, injury or anything else" />
        <Card>
          <Heading>Waiting to send</Heading>
          <Body>{queue.items.length ? `${queue.items.length} step${queue.items.length === 1 ? '' : 's'} will send when there is signal.` : 'Everything is sent.'}</Body>
          {queue.items.length ? <Button kind="secondary" label="Try now" onPress={() => void runner.reconnected()} /> : null}
          {rejected.map((r, i) => (
            <Small key={i}>{`Not sent: ${r.message}`}</Small>
          ))}
          {rejected.length ? <Button kind="quiet" label="Clear these notes" onPress={dismissRejected} /> : null}
        </Card>
        <Card>
          <Heading>Phone settings</Heading>
          <Button kind="secondary" label="Location" onPress={() => router.push('/permissions/location')} />
          <Button kind="secondary" label="Camera" onPress={() => router.push('/permissions/camera')} />
        </Card>
        <Button kind="secondary" label="About demo mode" onPress={() => router.push('/demo')} />
        <Button kind="quiet" label="Sign out" onPress={() => void signOut().then(() => router.replace('/sign-in'))} />
      </Stack>
    </Screen>
  )
}
