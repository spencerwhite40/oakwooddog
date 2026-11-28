import { describe, expect, it } from 'vitest'
import { one, q, readyOwner, shiftAt } from './fixtures'

// L4 Pay ramp: with the clock advanced, a neutral shift (one small unrated dog, no distance) posts $20, $22,
// $24, $26, $28 and $30 an hour at the ramp boundaries in config (72, 48, 24, 12, 6 and 2 hours out). The
// ramp entry applies at its boundary and up to the next one, so each step is checked an hour either side.

const { runPayJob } = await import('@/lib/walkerJobs')
const { getConfig } = await import('@/lib/config')

describe('L4 pay ramp', () => {
  it('follows the ramp at every boundary for a neutral shift', async () => {
    const cfg = await getConfig()
    expect(cfg.pay.ramp).toEqual([
      { hoursOut: 72, cents: 2000 },
      { hoursOut: 48, cents: 2200 },
      { hoursOut: 24, cents: 2400 },
      { hoursOut: 12, cents: 2600 },
      { hoursOut: 6, cents: 2800 },
      { hoursOut: 2, cents: 3000 },
    ])
    const o = await readyOwner({ weightLb: 15 })
    await q(`update public.households set distance_miles_from_oakwood = 0 where id = $1`, [o.household])
    expect((await one(`select size_class from public.dogs where id = $1`, [o.dogs[0]])).size_class).toBe('small')
    const start = new Date(Date.now() + 100 * 3_600_000)
    const shift = await shiftAt(o.household, o.dogs, start, { max_size_class: 'small', posted_pay_cents: null, posted_rate_cents_per_hr: null })

    const steps: [number, number][] = [
      [73, 2000],
      [72, 2000],
      [49, 2000],
      [48, 2200],
      [25, 2200],
      [24, 2400],
      [13, 2400],
      [12, 2600],
      [7, 2600],
      [6, 2800],
      [3, 2800],
      [2, 3000],
      [0.5, 3000],
    ]
    const T = 30 + cfg.pay.bufferMinutes
    for (const [hoursOut, rate] of steps) {
      const r = await runPayJob(new Date(start.getTime() - hoursOut * 3_600_000), cfg)
      expect('skipped' in r).toBe(false)
      const p = await one(`select posted_rate_cents_per_hr rate, posted_pay_cents pay, take_floor_applied from public.shifts where id = $1`, [shift])
      expect({ hoursOut, rate: p.rate }).toEqual({ hoursOut, rate })
      expect(p.pay).toBe(Math.round((rate * T) / 60))
      expect(p.take_floor_applied).toBe(false)
    }
    const history = (await q(`select rate_cents_per_hr r from public.pay_history where shift_id = $1 order by computed_at`, [shift])).map((x) => x.r)
    expect([...new Set(history)]).toEqual([2000, 2200, 2400, 2600, 2800, 3000])
  })
})
