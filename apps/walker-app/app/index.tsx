import { Redirect } from 'expo-router'
import { useApp } from '@/state/app'
import { Loading } from '@/ui/kit'

/** Where to start: sign-in, the onboarding checklist, or Today. */
export default function Index() {
  const { status, me } = useApp()
  if (status === 'loading') return <Loading label="Starting" />
  if (status === 'signedOut') return <Redirect href="/sign-in" />
  if (me && (!me.checklist.complete || me.status !== 'active')) return <Redirect href="/onboarding" />
  return <Redirect href="/today" />
}
