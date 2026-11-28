import type { MyShiftView, ShiftCardView } from '@opc/core'
import { router } from 'expo-router'
import { Body, Card, Heading, Label, Price, Row, Small } from './kit'
import { miles, money, rate, sizeLabel, stateLabel, when } from './format'

/** A board walk (W-03): no address, only the area, until it is claimed. */
export function ShiftCard({ s }: { s: ShiftCardView }) {
  const dogs = `${s.dogCount} dog${s.dogCount === 1 ? '' : 's'}, ${s.dogSizes.map(sizeLabel).join(' and ').toLowerCase()}`
  return (
    <Card onPress={() => router.push(`/shift/${s.id}`)} label={`${s.serviceName}, ${when(s.start)}, ${money(s.payCents)}`}>
      <Row>
        <Price>{money(s.payCents)}</Price>
        <Small>{rate(s.rateCentsPerHr)}</Small>
        {s.rising ? <Label>Pay going up</Label> : null}
        {s.favorite ? <Label>Starred</Label> : null}
      </Row>
      <Heading>{s.serviceName}</Heading>
      <Body>{when(s.start)}</Body>
      <Small>{[s.area, miles(s.distanceMiles), dogs].filter(Boolean).join(' · ')}</Small>
      {s.biteHistory ? <Small>Bite history noted. Read the dog notes first.</Small> : null}
    </Card>
  )
}

/** One of the walker's own walks (W-02, W-05). */
export function MyShiftCard({ s, onPress }: { s: MyShiftView; onPress?: () => void }) {
  const go = onPress ?? (() => router.push(['arrived', 'walking', 'dropping_off'].includes(s.state) ? `/active/${s.id}` : `/shift/${s.id}`))
  return (
    <Card onPress={go} label={`${s.serviceName}, ${when(s.start)}, ${stateLabel(s.state)}`}>
      <Row>
        <Label>{stateLabel(s.state)}</Label>
        {s.payCents != null ? <Small>{money(s.payCents)}</Small> : null}
        {s.bonusCents ? <Small>{`Bonus ${money(s.bonusCents)}`}</Small> : null}
      </Row>
      <Heading>{s.serviceName}</Heading>
      <Body>{when(s.start)}</Body>
      <Small>{s.dogNames.join(' and ')}</Small>
    </Card>
  )
}
