'use client'

import { useActionState, useRef, useState, useTransition } from 'react'
import { Check, Copy, LocateFixed } from 'lucide-react'
import { Banner, Button, Icon, TextField, cx, focusRing } from '@opc/ui'
import { AddressPicker } from '@/components/AddressPicker'
import { addCalendarAction, rotateFeedAction, setHomeBaseAction, type SimpleState } from '@/server/scheduleActions'

function Message({ state }: { state: SimpleState }) {
  if (!state) return null
  return <Banner tone={state.ok ? 'success' : 'error'}>{state.message}</Banner>
}

/** Where the day starts and ends: an address, or the phone's location for people standing at home. */
export function HomeBaseForm({ current }: { current: string | null }) {
  const [state, action, pending] = useActionState(setHomeBaseAction, null)
  const [locating, setLocating] = useState(false)
  const [geoError, setGeoError] = useState<string | null>(null)
  const [address, setAddress] = useState('')
  const form = useRef<HTMLFormElement>(null)
  const lat = useRef<HTMLInputElement>(null)
  const lng = useRef<HTMLInputElement>(null)

  function useLocation() {
    setGeoError(null)
    if (!navigator.geolocation) return setGeoError('This browser cannot share your location. Type your address instead.')
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false)
        lat.current!.value = String(p.coords.latitude)
        lng.current!.value = String(p.coords.longitude)
        form.current!.requestSubmit()
        lat.current!.value = ''
        lng.current!.value = ''
      },
      () => {
        setLocating(false)
        setGeoError('We could not get your location. Allow location for this site, or type your address.')
      },
      { enableHighAccuracy: true, timeout: 15_000 },
    )
  }

  return (
    <form ref={form} action={action} className="flex flex-col gap-sm" id="home-base">
      <Message state={state} />
      {geoError ? <Banner tone="error">{geoError}</Banner> : null}
      <input ref={lat} type="hidden" name="lat" />
      <input ref={lng} type="hidden" name="lng" />
      <AddressPicker
        label="Home base address"
        name="address"
        value={address}
        onChange={setAddress}
        help={current ? `Now: ${current}. Oakwood addresses appear as you type.` : 'Where your day starts and ends, for drive times and when to leave. Oakwood addresses appear as you type. Owners never see it.'}
      />
      <div className="flex flex-wrap gap-sm">
        <Button type="submit" loading={pending && !locating}>
          Save address
        </Button>
        <Button type="button" variant="secondary" onClick={useLocation} loading={locating} loadingLabel="Finding you">
          <span className="inline-flex items-center gap-xs">
            <Icon icon={LocateFixed} /> Use where I am now
          </span>
        </Button>
      </div>
    </form>
  )
}

/** A link with a one-tap copy button. */
export function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex flex-col gap-xs">
      <span className="text-small font-semibold">{label}</span>
      <div className="flex items-stretch gap-sm">
        <input
          readOnly
          value={value}
          aria-label={label}
          onFocus={(e) => e.currentTarget.select()}
          className={cx('min-h-tap min-w-0 flex-1 rounded-control border border-control bg-page px-md font-mono text-small', focusRing)}
        />
        <Button
          type="button"
          variant="secondary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value)
              setCopied(true)
              setTimeout(() => setCopied(false), 2500)
            } catch {
              setCopied(false)
            }
          }}
        >
          <span className="inline-flex items-center gap-xs">
            <Icon icon={copied ? Check : Copy} /> {copied ? 'Copied' : 'Copy'}
          </span>
        </Button>
      </div>
    </div>
  )
}

export function RotateFeedButton() {
  const [state, setState] = useState<SimpleState>(null)
  const [pending, start] = useTransition()
  return (
    <div className="flex flex-col gap-sm">
      <Message state={state} />
      <div>
        <Button
          type="button"
          variant="secondary"
          loading={pending}
          onClick={() => {
            if (!confirm('Make a new link? Calendars using the old link stop updating until you subscribe again.')) return
            start(async () => setState(await rotateFeedAction()))
          }}
        >
          Make a new private link
        </Button>
      </div>
    </div>
  )
}

export function ConnectCalendarForm() {
  const [state, action, pending] = useActionState(addCalendarAction, null)
  return (
    <form action={action} className="flex flex-col gap-sm">
      <Message state={state} />
      <TextField label="Calendar address (iCal)" name="url" placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" required />
      <TextField label="Name it (optional)" name="label" placeholder="Personal" maxLength={60} />
      <div>
        <Button type="submit" loading={pending} loadingLabel="Connecting">
          Connect calendar
        </Button>
      </div>
    </form>
  )
}
