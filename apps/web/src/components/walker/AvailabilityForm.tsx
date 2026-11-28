'use client'

import { useActionState, useState } from 'react'
import { Banner, Button, Card, Checkbox, Select, Switch, TextField } from '@opc/ui'
import { saveAvailabilityAction } from '@/server/walkerActions'
import type { AvailabilityState } from '@/lib/walkerForms'
import { keepValues } from './keepValues'

const empty: AvailabilityState = {}
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const SIZES = [
  { value: 'small', label: 'Small (up to 25 lb)' },
  { value: 'medium', label: 'Medium (26 to 50 lb)' },
  { value: 'large', label: 'Large (51 to 90 lb)' },
  { value: 'giant', label: 'Giant (over 90 lb)' },
]
const SERVICES = [
  { value: 'walk30', label: '30-minute walks' },
  { value: 'walk60', label: '60-minute walks' },
  { value: 'checkin15', label: '15-minute check-ins' },
]

export type AvailabilityDefaults = {
  windows: { weekday: number; start: string; end: string }[]
  maxDogs: number
  maxSizeClass: string
  paused: boolean
  autoBook: {
    enabled: boolean
    serviceCodes: string[]
    minRateDollars: string
    maxDistanceMiles: number
    maxDogs: number
    maxSizeClass: string
    onlyWithinAvailability: boolean
    earliestHoursAhead: number
    maxShiftsPerDay: number
  }
  bandMin: string
  bandMax: string
}

/**
 * W-08. Weekly hours (two blocks a day), limits, a pause switch and the auto-book rules with a minimum
 * pay. G1: when a change would leave a booked walk with nobody to take it, the server lists those walks
 * and asks once more before saving.
 */
export function AvailabilityForm({ d }: { d: AvailabilityDefaults }) {
  const [state, action, pending] = useActionState(saveAvailabilityAction, empty)
  const [auto, setAuto] = useState(d.autoBook.enabled)
  const [paused, setPaused] = useState(d.paused)
  const slot = (day: number, k: number) => d.windows.filter((w) => w.weekday === day)[k]
  const err = state.errors ?? {}
  return (
    <form action={action} onSubmit={keepValues(action)} className="flex flex-col gap-lg" noValidate>
      {state.message ? (
        <Banner tone={state.ok ? 'success' : state.needsConfirm ? 'warning' : 'error'} title={state.needsConfirm ? 'Booked walks need cover' : undefined}>
          {state.message}
          {state.stranded?.length ? (
            <ul className="mt-sm list-disc pl-lg">
              {state.stranded.map((s) => (
                <li key={s.id}>
                  {s.service}, {s.when}
                </li>
              ))}
            </ul>
          ) : null}
        </Banner>
      ) : null}
      {state.uncovered?.length ? (
        <Banner tone="info" title="Walks you already have">
          These are still yours, even though they are outside your new hours:
          <ul className="mt-sm list-disc pl-lg">
            {state.uncovered.map((s) => (
              <li key={s.id}>{s.when}</li>
            ))}
          </ul>
        </Banner>
      ) : null}

      <Card as="section" className="flex flex-col gap-md" aria-labelledby="hours-h">
        <h2 id="hours-h" className="text-heading">
          Weekly hours
        </h2>
        <p className="text-small text-secondary">Owners can book walks only in times some walker is free. Up to two blocks a day. Leave a day empty if you are not free.</p>
        <div className="flex flex-col gap-md">
          {DAYS.map((name, day) => (
            <fieldset key={name} className="flex flex-col gap-sm border-t border-default pt-sm">
              <legend className="text-body font-bold">{name}</legend>
              {[0, 1].map((k) => (
                <div key={k} className="grid grid-cols-2 gap-sm">
                  <TextField
                    type="time"
                    label={`${name} block ${k + 1} start`}
                    name={`w-${day}-${k}-start`}
                    defaultValue={slot(day, k)?.start ?? ''}
                    step={900}
                    error={err[`w-${day}-${k}-start`]}
                  />
                  <TextField
                    type="time"
                    label={`${name} block ${k + 1} end`}
                    name={`w-${day}-${k}-end`}
                    defaultValue={slot(day, k)?.end ?? ''}
                    step={900}
                    error={err[`w-${day}-${k}-end`]}
                  />
                </div>
              ))}
            </fieldset>
          ))}
        </div>
      </Card>

      <Card as="section" className="flex flex-col gap-md" aria-labelledby="limits-h">
        <h2 id="limits-h" className="text-heading">
          Your limits
        </h2>
        <Select
          label="Most dogs at once"
          name="maxDogs"
          defaultValue={String(d.maxDogs)}
          options={[
            { value: '1', label: '1 dog' },
            { value: '2', label: '2 dogs' },
          ]}
          error={err.maxDogs}
        />
        <Select label="Largest dog you will walk" name="maxSizeClass" defaultValue={d.maxSizeClass} options={SIZES} error={err.maxSizeClass} />
        <Switch label="Take a break from new walks" help="You keep the walks you have. The board and auto-book skip you until you switch this off." checked={paused} onChange={setPaused} />
        {paused ? <input type="hidden" name="paused" value="on" /> : null}
      </Card>

      <Card as="section" className="flex flex-col gap-md" aria-labelledby="auto-h">
        <h2 id="auto-h" className="text-heading">
          Auto-book
        </h2>
        <p className="text-small text-secondary">We claim walks for you that fit these rules, and tell you each time. Pay locks the moment we claim.</p>
        <Switch label="Auto-book walks for me" checked={auto} onChange={setAuto} />
        {auto ? <input type="hidden" name="ab-enabled" value="on" /> : null}
        <fieldset className="flex flex-col gap-xs" aria-describedby={err['ab-services'] ? 'ab-services-err' : undefined}>
          <legend className="text-body font-bold">Kinds of walks</legend>
          {SERVICES.map((s) => (
            <Checkbox key={s.value} name="ab-services" value={s.value} label={s.label} defaultChecked={d.autoBook.serviceCodes.includes(s.value)} />
          ))}
          {err['ab-services'] ? (
            <p id="ab-services-err" role="alert" className="text-small text-danger">
              {err['ab-services']}
            </p>
          ) : null}
        </fieldset>
        <TextField
          type="number"
          label="Minimum pay per hour, in dollars"
          name="ab-minRate"
          inputMode="decimal"
          min={0}
          step="0.5"
          defaultValue={d.autoBook.minRateDollars}
          help={`Walks pay ${d.bandMin} to ${d.bandMax} an hour. We only book walks at or above your minimum.`}
          error={err['ab-minRate']}
        />
        <TextField
          type="number"
          label="Furthest from home, in miles"
          name="ab-maxMiles"
          inputMode="decimal"
          min={0}
          max={25}
          step="0.5"
          defaultValue={String(d.autoBook.maxDistanceMiles)}
          error={err['ab-maxMiles']}
        />
        <Select
          label="Most dogs for auto-booked walks"
          name="ab-maxDogs"
          defaultValue={String(d.autoBook.maxDogs)}
          options={[
            { value: '1', label: '1 dog' },
            { value: '2', label: '2 dogs' },
          ]}
          error={err['ab-maxDogs']}
        />
        <Select label="Largest dog for auto-booked walks" name="ab-maxSize" defaultValue={d.autoBook.maxSizeClass} options={SIZES} error={err['ab-maxSize']} />
        <TextField
          type="number"
          label="Book no sooner than this many hours ahead"
          name="ab-earliest"
          inputMode="decimal"
          min={0}
          max={168}
          step="0.5"
          defaultValue={String(d.autoBook.earliestHoursAhead)}
          error={err['ab-earliest']}
        />
        <TextField
          type="number"
          label="Most auto-booked walks in a day"
          name="ab-maxPerDay"
          inputMode="numeric"
          min={1}
          max={12}
          defaultValue={String(d.autoBook.maxShiftsPerDay)}
          error={err['ab-maxPerDay']}
        />
        <Checkbox name="ab-onlyAvail" label="Only inside my weekly hours" defaultChecked={d.autoBook.onlyWithinAvailability} />
      </Card>

      {state.needsConfirm ? <input type="hidden" name="confirm" value="yes" /> : null}
      <Button type="submit" size="lg" loading={pending} className="self-start">
        {state.needsConfirm ? 'Save anyway' : 'Save availability'}
      </Button>
    </form>
  )
}
