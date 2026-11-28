import { useLocalSearchParams } from 'expo-router'
import { useLoad } from '@/state/app'
import { money, rate, when } from '@/ui/format'
import { Banner, Body, Card, Heading, Label, Loading, Price, Row, Screen, Small, Stack } from '@/ui/kit'

const LINE: Record<string, string> = { shift: 'Walk pay', cancellation_pay: 'Cancellation pay', deduction: 'Deduction' }

/** W-10 one walk's pay: rate, minutes, adjustments, the pay lines and any deduction. */
export default function PayDetail() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { data: d, error, loading } = useLoad((a) => a.payDetail(id), [id])
  if (loading && !d) return <Loading />
  if (!d) return <Screen>{error ? <Banner tone="danger">{error.message}</Banner> : null}</Screen>
  const b = d.breakdown
  return (
    <Screen>
      <Stack>
        <Heading>{d.serviceName}</Heading>
        <Body>{when(d.start)}</Body>
        <Card>
          <Label>Total for this walk</Label>
          <Price>{money(d.totalCents)}</Price>
          {b ? (
            <>
              <Small>{`${rate(b.rateCentsPerHr)} for ${b.walkerMinutes} minutes is ${money(b.ratePayCents)}.`}</Small>
              {b.adjustCentsPerHr ? <Small>{`Includes ${rate(b.adjustCentsPerHr)} extra for this walk.`}</Small> : null}
              {b.overrideCents ? <Small>{`The office set this walk's pay to ${money(b.payCents)}.`}</Small> : null}
            </>
          ) : (
            <Small>You released this walk, so only the deduction below applies.</Small>
          )}
        </Card>
        {d.lines.map((l, i) => (
          <Card key={i}>
            <Row>
              <Body>{LINE[l.kind] ?? l.kind}</Body>
              <Body>{money(l.payCents)}</Body>
            </Row>
            <Small>{l.status === 'paid' ? 'Paid' : 'Pending'}</Small>
          </Card>
        ))}
        {d.deductions.map((x, i) => (
          <Card key={`d${i}`}>
            <Row>
              <Body>Deduction</Body>
              <Body>{x.waived ? 'Waived' : `Less ${money(x.amountCents)}`}</Body>
            </Row>
            <Small>{x.waived && x.waivedReason ? x.waivedReason : x.reason}</Small>
          </Card>
        ))}
        {d.distanceM ? <Small>{`Walked ${(d.distanceM / 1609.34).toFixed(1)} mi.`}</Small> : null}
      </Stack>
    </Screen>
  )
}
