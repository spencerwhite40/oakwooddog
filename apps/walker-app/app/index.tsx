import { useEffect, useState } from 'react'
import { Redirect } from 'expo-router'
import { getSetting } from '@/native/storage'
import { useApp } from '@/state/app'
import { Loading } from '@/ui/kit'

/**
 * Where to start: sign-in, the onboarding checklist, Today, or straight back into a walk that was in
 * progress when the app closed, so the route recording picks up again without hunting for it.
 */
export default function Index() {
  const { status, me, api } = useApp()
  const [active, setActive] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    if (status !== 'signedIn' || api.mode !== 'live') {
      setActive(null)
      return
    }
    void getSetting('activeShift')
      .then((v) => setActive(v))
      .catch(() => setActive(null))
  }, [status, api])
  if (status === 'loading' || (status === 'signedIn' && active === undefined)) return <Loading label="Starting" />
  if (status === 'signedOut') return <Redirect href="/sign-in" />
  if (active) return <Redirect href={`/active/${active}`} />
  if (me && (!me.checklist.complete || me.status !== 'active')) return <Redirect href="/onboarding" />
  return <Redirect href="/today" />
}
