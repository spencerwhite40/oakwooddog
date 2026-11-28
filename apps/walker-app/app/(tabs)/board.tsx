import { useCallback, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import type { BoardFilters } from '@/lib/api'
import { useLoad } from '@/state/app'
import { ShiftCard } from '@/ui/cards'
import { Banner, Body, Chip, Label, Loading, Row, Screen, Stack } from '@/ui/kit'

const SORTS: { key: NonNullable<BoardFilters['sort']>; label: string }[] = [
  { key: 'soonest', label: 'Soonest' },
  { key: 'pay', label: 'Best pay' },
  { key: 'distance', label: 'Closest' },
]
const DISTANCES = [1, 3, 5]

/** W-03 board: open walks with filters. The address stays hidden until the walk is yours. */
export default function Board() {
  const [f, setF] = useState<BoardFilters>({ sort: 'soonest' })
  const { data, error, loading, reload } = useLoad((a) => a.board(f), [f.sort, f.miles, f.favorites])
  useFocusEffect(
    useCallback(() => {
      void reload()
    }, [reload]),
  )
  return (
    <Screen>
      <Stack>
        <Label>Sort</Label>
        <Row>
          {SORTS.map((s) => (
            <Chip key={s.key} label={s.label} on={f.sort === s.key} onPress={() => setF({ ...f, sort: s.key })} />
          ))}
        </Row>
        <Label>Distance</Label>
        <Row>
          {DISTANCES.map((m) => (
            <Chip key={m} label={`${m} mi`} on={f.miles === m} onPress={() => setF({ ...f, miles: f.miles === m ? undefined : m })} />
          ))}
          <Chip label="Starred" on={!!f.favorites} onPress={() => setF({ ...f, favorites: !f.favorites })} />
        </Row>
        {error ? <Banner tone={error.code === 'FORBIDDEN' ? 'info' : 'danger'}>{error.message}</Banner> : null}
        {loading && !data ? <Loading /> : null}
        {data && !data.length ? <Body muted>No open walks match. Try a wider distance.</Body> : null}
        {data?.map((s) => <ShiftCard key={s.id} s={s} />)}
      </Stack>
    </Screen>
  )
}
