import { useState } from 'react'
import { Linking } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import type { IncidentType, PhotoSource } from '@/lib/api'
import { newKey } from '@/lib/queue'
import { useApp } from '@/state/app'
import { Banner, Body, Button, Card, Chip, Field, Heading, Row, Screen, Small, Stack, Title } from '@/ui/kit'
import { PhotoTaker } from '@/ui/PhotoTaker'

const TYPES: { key: IncidentType; label: string; severity: 'info' | 'urgent' | 'emergency' }[] = [
  { key: 'dog_loose', label: 'Dog got loose', severity: 'emergency' },
  { key: 'bite', label: 'Bite', severity: 'emergency' },
  { key: 'dog_injury', label: 'Dog hurt or sick', severity: 'urgent' },
  { key: 'walker_hurt', label: 'I am hurt or sick', severity: 'urgent' },
  { key: 'owner_emergency', label: 'Owner emergency', severity: 'urgent' },
  { key: 'access_problem', label: 'Cannot get into the home', severity: 'urgent' },
  { key: 'unsafe', label: 'Safety concern', severity: 'urgent' },
  { key: 'property', label: 'Damage at the home', severity: 'urgent' },
  { key: 'other', label: 'Something else', severity: 'info' },
]

/**
 * W-14 and P-14 report a problem. A loose dog or a bite tells the walker to call for help first, then
 * reports. The report is queued like a walk step but in its own lane, so it never waits behind location
 * uploads. The office is alerted as soon as it arrives.
 */
export default function Report() {
  const { shiftId } = useLocalSearchParams<{ shiftId?: string }>()
  const { api, runner } = useApp()
  const [type, setType] = useState<(typeof TYPES)[number] | null>(null)
  const [note, setNote] = useState('')
  const [photo, setPhoto] = useState<PhotoSource | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [sent, setSent] = useState(false)

  if (sent) {
    return (
      <Screen footer={<Button big label="Done" onPress={() => router.back()} />}>
        <Stack>
          <Title>Report sent</Title>
          <Body>The office has it. If you need help now, call them.</Body>
        </Stack>
      </Screen>
    )
  }

  return (
    <Screen
      footer={
        <Button
          big
          kind="danger"
          label="Send report"
          onPress={async () => {
            if (!type) return setErr('Pick what happened.')
            if (!note.trim()) return setErr('Add a few words about what happened.')
            await runner.add('incident', shiftId ?? null, {
              shiftId: shiftId ?? null,
              type: type.key,
              severity: type.severity,
              note: note.trim(),
              photos: photo ? [{ photo, key: newKey() }] : [],
            })
            setSent(true)
          }}
        />
      }
    >
      <Stack>
        <Title>What happened?</Title>
        <Row>
          {TYPES.map((t) => (
            <Chip key={t.key} label={t.label} on={type?.key === t.key} onPress={() => setType(t)} />
          ))}
        </Row>
        {type?.severity === 'emergency' ? (
          <Card>
            <Heading>Get help first</Heading>
            <Body>If anyone is hurt, call 911. If a dog is loose, call the office now, then send this report.</Body>
            <Button kind="danger" label="Call 911" onPress={() => void Linking.openURL('tel:911')} />
          </Card>
        ) : null}
        {err ? <Banner tone="danger">{err}</Banner> : null}
        <Field label="Tell us what happened" value={note} onChangeText={setNote} multiline maxLength={2000} />
        {shiftId ? <PhotoTaker value={photo} onChange={setPhoto} demo={api.mode === 'demo'} label="Add a photo" /> : <Small>Open this from a walk to add a photo.</Small>}
        {api.mode === 'demo' ? <Banner tone="warning">Demo mode. This report stays on your phone.</Banner> : null}
      </Stack>
    </Screen>
  )
}
