'use client'

import { useActionState, useState } from 'react'
import { Plus, X } from 'lucide-react'
import {
  Banner,
  Button,
  Card,
  Checkbox,
  Icon,
  Select,
  Switch,
  TextField,
  buttonClasses,
  cx,
  focusRing,
} from '@opc/ui'
import { saveAvailabilityAction } from '@/server/walkerActions'
import type { AvailabilityState } from '@/lib/walkerForms'
import { keepValues } from './keepValues'

const empty: AvailabilityState = {}
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
/** Monday first, the way people think about a working week. */
const WEEK = [1, 2, 3, 4, 5, 6, 0]
type Block = { start: string; end: string }
type Hours = Block[][]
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
export function AvailabilityForm({
  d,
  owner = false,
}: {
  d: AvailabilityDefaults
  owner?: boolean
}) {
  const [state, action, pending] = useActionState(saveAvailabilityAction, empty)
  const [auto, setAuto] = useState(d.autoBook.enabled)
  const [paused, setPaused] = useState(d.paused)
  const [hours, setHours] = useState<Hours>(() =>
    DAYS.map((_, day) =>
      d.windows
        .filter((w) => w.weekday === day)
        .slice(0, 2)
        .map((w) => ({ start: w.start, end: w.end })),
    ),
  )
  const setBlock = (day: number, k: number, v: Partial<Block>) =>
    setHours((h) =>
      h.map((blocks, i) =>
        i === day ? blocks.map((b, j) => (j === k ? { ...b, ...v } : b)) : blocks,
      ),
    )
  const addBlock = (day: number) =>
    setHours((h) =>
      h.map((blocks, i) =>
        i === day
          ? [...blocks, blocks.length ? { start: '', end: '' } : { start: '09:00', end: '17:00' }]
          : blocks,
      ),
    )
  const removeBlock = (day: number, k: number) =>
    setHours((h) => h.map((blocks, i) => (i === day ? blocks.filter((_, j) => j !== k) : blocks)))
  const copyFrom = (day: number, to: number[]) =>
    setHours((h) =>
      h.map((blocks, i) => (to.includes(i) ? h[day]!.map((b) => ({ ...b })) : blocks)),
    )
  const firstSet = WEEK.find((day) => hours[day]!.some((b) => b.start && b.end))
  const err = state.errors ?? {}
  return (
    <form action={action} onSubmit={keepValues(action)} className="flex flex-col gap-lg" noValidate>
      {state.message ? (
        <Banner
          tone={state.ok ? 'success' : state.needsConfirm ? 'warning' : 'error'}
          title={state.needsConfirm ? 'Booked walks need cover' : undefined}
        >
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
        <div className="flex flex-col gap-xs">
          <h2 id="hours-h" className="text-heading">
            Weekly hours
          </h2>
          <p className="text-small text-secondary">
            {owner
              ? 'Clients can book only inside these hours.'
              : 'Owners can book you only inside these hours.'}{' '}
            Up to two blocks a day, for a break in the middle. A day with no hours is a day off.
          </p>
        </div>
        {firstSet != null ? (
          <div className="flex flex-wrap gap-sm">
            <button
              type="button"
              onClick={() => copyFrom(firstSet, [1, 2, 3, 4, 5])}
              className={cx(buttonClasses('secondary', 'md'), 'normal-case tracking-normal')}
            >
              Copy {DAYS[firstSet]} to weekdays
            </button>
            <button
              type="button"
              onClick={() => copyFrom(firstSet, [0, 1, 2, 3, 4, 5, 6])}
              className={cx(buttonClasses('ghost', 'md'), 'normal-case tracking-normal')}
            >
              Copy to every day
            </button>
          </div>
        ) : null}
        <ul className="flex flex-col">
          {WEEK.map((day) => {
            const name = DAYS[day]!
            const blocks = hours[day]!
            return (
              <li key={name} className="flex flex-col gap-xs border-t border-default py-sm">
                <div className="flex min-h-tap items-center justify-between gap-sm">
                  <span className="text-body font-semibold">{name}</span>
                  {blocks.length ? (
                    <button
                      type="button"
                      onClick={() => setHours((h) => h.map((b, i) => (i === day ? [] : b)))}
                      aria-label={`Make ${name} a day off`}
                      className={cx(
                        'inline-flex min-h-tap items-center rounded-control px-xs text-small text-secondary underline underline-offset-4',
                        focusRing,
                      )}
                    >
                      Make it a day off
                    </button>
                  ) : (
                    <span className="rounded-full bg-page px-sm text-small font-semibold text-secondary">
                      Day off
                    </span>
                  )}
                </div>
                {blocks.map((b, k) => (
                  <div key={k} className="flex items-end gap-sm">
                    <TextField
                      type="time"
                      label="From"
                      aria-label={`${name}${k ? ', second block,' : ''} from`}
                      name={`w-${day}-${k}-start`}
                      value={b.start}
                      onChange={(e) => setBlock(day, k, { start: e.target.value })}
                      step={900}
                      error={err[`w-${day}-${k}-start`]}
                      className="min-w-0 flex-1"
                    />
                    <TextField
                      type="time"
                      label="To"
                      aria-label={`${name}${k ? ', second block,' : ''} to`}
                      name={`w-${day}-${k}-end`}
                      value={b.end}
                      onChange={(e) => setBlock(day, k, { end: e.target.value })}
                      step={900}
                      error={err[`w-${day}-${k}-end`]}
                      className="min-w-0 flex-1"
                    />
                    {k ? (
                      <button
                        type="button"
                        onClick={() => removeBlock(day, k)}
                        aria-label={`Remove ${name}'s second block`}
                        className={cx(
                          'inline-flex size-tap shrink-0 items-center justify-center rounded-control text-secondary hover:bg-accent-tint',
                          focusRing,
                        )}
                      >
                        <Icon icon={X} />
                      </button>
                    ) : null}
                  </div>
                ))}
                {blocks.length < 2 ? (
                  <button
                    type="button"
                    onClick={() => addBlock(day)}
                    className={cx(
                      'inline-flex min-h-tap items-center gap-xs self-start rounded-control px-xs text-small font-semibold text-primary underline-offset-4 hover:underline',
                      focusRing,
                    )}
                  >
                    <Icon icon={Plus} /> {blocks.length ? 'Add a second block' : `Work on ${name}`}
                  </button>
                ) : null}
              </li>
            )
          })}
        </ul>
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
        <Select
          label={owner ? 'Largest dog you take' : 'Largest dog you will walk'}
          name="maxSizeClass"
          defaultValue={d.maxSizeClass}
          options={SIZES}
          error={err.maxSizeClass}
        />
        <Switch
          label={owner ? 'Pause new bookings' : 'Take a break from new walks'}
          help={
            owner
              ? 'Clients cannot book new walks until you switch this off. Walks already booked stay booked.'
              : 'You keep the walks you have. The board and auto-book skip you until you switch this off.'
          }
          checked={paused}
          onChange={setPaused}
        />
        {paused ? <input type="hidden" name="paused" value="on" /> : null}
      </Card>

      {owner ? (
        // The founder takes every walk already; the auto-book rules stay as they were.
        <>
          {d.autoBook.enabled ? <input type="hidden" name="ab-enabled" value="on" /> : null}
          {d.autoBook.serviceCodes.map((c) => (
            <input key={c} type="hidden" name="ab-services" value={c} />
          ))}
          <input type="hidden" name="ab-minRate" value={d.autoBook.minRateDollars} />
          <input type="hidden" name="ab-maxMiles" value={String(d.autoBook.maxDistanceMiles)} />
          <input type="hidden" name="ab-maxDogs" value={String(d.autoBook.maxDogs)} />
          <input type="hidden" name="ab-maxSize" value={d.autoBook.maxSizeClass} />
          <input type="hidden" name="ab-earliest" value={String(d.autoBook.earliestHoursAhead)} />
          <input type="hidden" name="ab-maxPerDay" value={String(d.autoBook.maxShiftsPerDay)} />
          {d.autoBook.onlyWithinAvailability ? (
            <input type="hidden" name="ab-onlyAvail" value="on" />
          ) : null}
        </>
      ) : (
        <Card as="section" className="flex flex-col gap-md" aria-labelledby="auto-h">
          <h2 id="auto-h" className="text-heading">
            Auto-book
          </h2>
          <p className="text-small text-secondary">
            We claim walks for you that fit these rules, and tell you each time. Pay locks the
            moment we claim.
          </p>
          <Switch label="Auto-book walks for me" checked={auto} onChange={setAuto} />
          {auto ? <input type="hidden" name="ab-enabled" value="on" /> : null}
          <fieldset
            className="flex flex-col gap-xs"
            aria-describedby={err['ab-services'] ? 'ab-services-err' : undefined}
          >
            <legend className="text-body font-bold">Kinds of walks</legend>
            {SERVICES.map((s) => (
              <Checkbox
                key={s.value}
                name="ab-services"
                value={s.value}
                label={s.label}
                defaultChecked={d.autoBook.serviceCodes.includes(s.value)}
              />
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
          <Select
            label="Largest dog for auto-booked walks"
            name="ab-maxSize"
            defaultValue={d.autoBook.maxSizeClass}
            options={SIZES}
            error={err['ab-maxSize']}
          />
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
          <Checkbox
            name="ab-onlyAvail"
            label="Only inside my weekly hours"
            defaultChecked={d.autoBook.onlyWithinAvailability}
          />
        </Card>
      )}

      {state.needsConfirm ? <input type="hidden" name="confirm" value="yes" /> : null}
      <Button type="submit" size="lg" loading={pending} className="self-start">
        {state.needsConfirm ? 'Save anyway' : owner ? 'Save hours' : 'Save availability'}
      </Button>
    </form>
  )
}
