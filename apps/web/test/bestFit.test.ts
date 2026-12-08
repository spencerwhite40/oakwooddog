import { describe, expect, it } from 'vitest'

const { markBestFit } = await import('@/server/booking')
const { destination } = await import('@opc/core')

const home = { lat: 39.7253, lng: -84.1741 }
const t = (h: number, m = 0) => new Date(Date.UTC(2027, 2, 10, h, m))
const slot = (h: number, m = 0) => ({ value: `${h}:${m}`, label: `${h}:${m}`, start: t(h, m).toISOString(), available: true, sameDay: false })
const base = { householdId: 'h', service: 'walk30' as const, durationMin: 30, dogCount: 1, maxSizeClass: 'medium' as const, home, inServiceArea: true }
const walker = (claimed: { start: Date; end: Date; home: { lat: number; lng: number } | null }[]) =>
  ({ id: 'w', claimed }) as unknown as Parameters<typeof markBestFit>[2]['walkers'][number]

describe('best-fit times', () => {
  it('tags the times right before and after a nearby visit', () => {
    const near = destination(home, 90, 150)
    const ctx = { walkers: [walker([{ start: t(15), end: t(15, 30), home: near }])], openShifts: [] } as unknown as Parameters<typeof markBestFit>[2]
    const out = markBestFit([slot(12), slot(14, 30), slot(15, 30), slot(16), slot(19)], base, ctx)
    expect(out.filter((s) => s.bestFit).map((s) => s.value)).toEqual(['14:30', '15:30', '16:0'])
  })
  it('tags nothing when the only visit is across town', () => {
    const far = destination(home, 90, 6000)
    const ctx = { walkers: [walker([{ start: t(15), end: t(15, 30), home: far }])], openShifts: [] } as unknown as Parameters<typeof markBestFit>[2]
    expect(markBestFit([slot(14, 30), slot(15, 30)], base, ctx).some((s) => s.bestFit)).toBe(false)
  })
  it('ignores taken times and busy blocks with no home', () => {
    const ctx = { walkers: [walker([{ start: t(15), end: t(15, 30), home: null }])], openShifts: [] } as unknown as Parameters<typeof markBestFit>[2]
    expect(markBestFit([{ ...slot(15, 30), available: false }, slot(16)], base, ctx).some((s) => s.bestFit)).toBe(false)
  })
})
