'use client'

import { useState } from 'react'
import { Banner, Button, Card, Checkbox, Switch, TextField, useToast } from '@opc/ui'
import { savePrefsAction } from '@/app/app/notifications/actions'
import type { NotificationPrefs } from '@/server/notifications'

/**
 * O-15 notification preferences. Channels, quiet hours and which kinds to mute. Walk-day safety updates
 * (missed walk, weather, incidents, a walker change) always go, so they are not listed.
 */
export function PrefsForm({ initial, kinds, showPush = true }: { initial: NotificationPrefs; kinds: { kind: string; label: string }[]; showPush?: boolean }) {
  const toast = useToast()
  const [p, setP] = useState(initial)
  const [quiet, setQuiet] = useState(initial.quietStart != null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    setError(null)
    const r = await savePrefsAction({ ...p, quietStart: quiet ? p.quietStart || '21:00' : null, quietEnd: quiet ? p.quietEnd || '07:00' : null })
    setSaving(false)
    if (!r.ok) return setError(r.message)
    setP(r.data)
    toast.show('Notification settings saved.', 'success')
  }

  return (
    <Card className="flex flex-col gap-md">
      <h2 id="notifications" className="text-heading">
        Notifications
      </h2>
      <p className="text-small text-secondary">Updates always show in the app. Anything that changes a booked walk, like weather, a missed walk or an incident, always reaches you.</p>
      <Switch label="Email" checked={p.email} onChange={(v) => setP({ ...p, email: v })} />
      {showPush ? <Switch label="Push notifications" help="On the phone app." checked={p.push} onChange={(v) => setP({ ...p, push: v })} /> : null}
      <Switch label="Text messages" help="For time-sensitive walk updates." checked={p.sms} onChange={(v) => setP({ ...p, sms: v })} />
      <Switch label="Quiet hours" help={showPush ? 'Hold push and text notices overnight. Safety updates still go.' : 'Hold text messages overnight. Safety updates still go.'} checked={quiet} onChange={setQuiet} />
      {quiet ? (
        <div className="grid grid-cols-2 gap-sm">
          <TextField label="From" type="time" value={p.quietStart ?? '21:00'} onChange={(e) => setP({ ...p, quietStart: e.target.value })} />
          <TextField label="Until" type="time" value={p.quietEnd ?? '07:00'} onChange={(e) => setP({ ...p, quietEnd: e.target.value })} error={error && /quiet/i.test(error) ? error : undefined} />
        </div>
      ) : null}
      <fieldset className="flex flex-col gap-sm">
        <legend className="text-label uppercase">Send me</legend>
        {kinds.map((k) => (
          <Checkbox
            key={k.kind}
            label={k.label}
            checked={!p.muted.includes(k.kind)}
            onChange={(e) => setP({ ...p, muted: e.target.checked ? p.muted.filter((m) => m !== k.kind) : [...p.muted, k.kind] })}
          />
        ))}
      </fieldset>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <Button variant="primary" onClick={save} loading={saving}>
        Save notification settings
      </Button>
    </Card>
  )
}
