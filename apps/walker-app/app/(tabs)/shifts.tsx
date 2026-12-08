import { useCallback, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import { useApp, useLoad } from '@/state/app'
import { MyShiftCard } from '@/ui/cards'
import { Banner, Body, Chip, Loading, Row, Screen, Stack } from '@/ui/kit'

type Tab = 'upcoming' | 'completed' | 'cancelled'
const TABS: { key: Tab; label: string }[] = [
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'completed', label: 'Done' },
  { key: 'cancelled', label: 'Cancelled' },
]

/** W-05 My shifts. Release is on the walk's own screen, with the penalty shown first. */
export default function Shifts() {
  const { me } = useApp()
  const [tab, setTab] = useState<Tab>('upcoming')
  const { data, error, loading, reload } = useLoad((a) => a.myShifts(tab), [tab])
  useFocusEffect(
    useCallback(() => {
      void reload()
    }, [reload]),
  )
  return (
    <Screen>
      <Stack>
        <Row>
          {TABS.map((t) => (
            <Chip key={t.key} label={t.label} on={tab === t.key} onPress={() => setTab(t.key)} />
          ))}
        </Row>
        {error ? <Banner tone="danger">{error.message}</Banner> : null}
        {loading && !data ? <Loading /> : null}
        {data && !data.length ? <Body muted>{tab === 'upcoming' ? (me?.solo ? 'No upcoming walks. New bookings show up here on their own.' : 'No upcoming walks. Claim one from the board.') : 'Nothing here yet.'}</Body> : null}
        {data?.map((s) => <MyShiftCard key={s.id} s={s} />)}
      </Stack>
    </Screen>
  )
}
