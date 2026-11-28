import { useCallback, useState } from 'react'
import { router, useFocusEffect } from 'expo-router'
import { useApp, useLoad } from '@/state/app'
import { day, money, when } from '@/ui/format'
import { Banner, Body, Button, Card, Heading, Loading, Price, Row, Rule, Screen, Small, Stack } from '@/ui/kit'

const LINE: Record<string, string> = { shift: 'Walk', cancellation_pay: 'Cancellation pay', deduction: 'Deduction' }

/** W-09 earnings by week: pay, hours, the average per hour, and each line. */
export default function Earnings() {
  const { api } = useApp()
  const [week, setWeek] = useState<string | undefined>(undefined)
  const { data, error, loading, reload } = useLoad((a) => a.earnings(week), [week])
  useFocusEffect(
    useCallback(() => {
      void reload()
    }, [reload]),
  )
  if (loading && !data) return <Loading />
  if (!data) return <Screen>{error ? <Banner tone="danger">{error.message}</Banner> : null}</Screen>
  return (
    <Screen>
      <Stack>
        {api.mode === 'demo' ? <Banner tone="warning">Sample pay. No real money in demo mode.</Banner> : null}
        <Row>
          <Button kind="secondary" label="Previous week" onPress={() => setWeek(data.prevWeek)} />
          {data.nextWeek ? <Button kind="secondary" label="Next week" onPress={() => setWeek(data.nextWeek ?? undefined)} /> : null}
        </Row>
        <Heading>{`Week of ${day(`${data.weekStart}T12:00:00Z`)}`}</Heading>
        <Card>
          <Price>{money(data.netCents)}</Price>
          <Small>{`${data.walks} walks · ${data.hours} hours${data.averagePerHourCents != null ? ` · ${money(data.averagePerHourCents)} an hour on average` : ''}`}</Small>
          <Rule />
          <Row>
            <Small>{`Pending ${money(data.pendingCents)}`}</Small>
            <Small>{`Paid ${money(data.paidCents)}`}</Small>
            {data.deductionCents ? <Small>{`Deductions ${money(data.deductionCents)}`}</Small> : null}
          </Row>
          <Small>{`This year so far: ${money(data.yearToDateCents)}`}</Small>
        </Card>
        {data.lines.length ? null : <Body muted>No pay this week yet.</Body>}
        {data.lines.map((l) => (
          <Card key={l.id} onPress={l.shiftId ? () => router.push(`/pay/${l.shiftId}`) : undefined} label={`${LINE[l.kind] ?? l.kind}, ${money(l.payCents)}`}>
            <Row>
              <Body>{LINE[l.kind] ?? l.kind}</Body>
              <Body>{money(l.payCents)}</Body>
            </Row>
            <Small>{[l.serviceName, when(l.start), l.status === 'paid' ? 'Paid' : 'Pending'].filter(Boolean).join(' · ')}</Small>
          </Card>
        ))}
        {data.deductions.map((d) => (
          <Card key={d.id}>
            <Row>
              <Body>Deduction</Body>
              <Body>{`Less ${money(d.amountCents)}`}</Body>
            </Row>
            <Small>{d.reason}</Small>
          </Card>
        ))}
      </Stack>
    </Screen>
  )
}
