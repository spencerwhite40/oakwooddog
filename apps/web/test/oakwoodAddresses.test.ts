import { describe, expect, it } from 'vitest'
import { matchAddress, normalize, oakwoodAddressCount, searchAddresses } from '@/lib/oakwoodAddresses'
import { suggestAddresses } from '@/server/areaCheck'

describe('the City of Oakwood address list', () => {
  it('holds every Oakwood address, each with a map point inside the city', () => {
    expect(oakwoodAddressCount()).toBeGreaterThan(3700)
    const all = searchAddresses('far hills', 500)
    expect(all.length).toBeGreaterThan(100)
    for (const a of all) {
      expect(a.lat).toBeGreaterThan(39.7)
      expect(a.lat).toBeLessThan(39.74)
      expect(a.lng).toBeGreaterThan(-84.2)
      expect(a.lng).toBeLessThan(-84.16)
    }
  })

  it('reads addresses the way people type them', () => {
    expect(normalize('252 Wonderly Avenue, Dayton, OH 45419')).toBe('252 WONDERLY AVE')
    expect(normalize('112 far hills ave.')).toBe('112 FAR HILLS AVE')
    for (const typed of ['112 Far Hills Ave', '112 far hills avenue', '112 Far Hills Ave, Oakwood, OH 45409', '112 FAR HILLS', '112 Far Hills Ave, Dayton OH 45409-1234']) {
      expect(matchAddress(typed)?.line, typed).toBe('112 Far Hills Ave')
    }
  })

  it('finds the unit in a building with units', () => {
    const units = searchAddresses('927 far hills', 50).filter((a) => a.line === '927 Far Hills Ave' && a.unit)
    expect(units.length).toBeGreaterThan(1)
    const u = units[1]!
    const n = u.unit.replace(/^\D+/, '')
    expect(matchAddress(`927 Far Hills Ave Unit ${n}`)?.unit).toBe(u.unit)
    expect(matchAddress('927 Far Hills Ave', `Apt ${n}`)?.unit).toBe(u.unit)
  })

  it('refuses homes outside Oakwood', () => {
    for (const away of ['1 Main St, Dayton OH', '100 Far Away Rd', '5240 Little Woods Ln', '1600 Pennsylvania Ave NW', '']) expect(matchAddress(away), away).toBeNull()
  })

  it('suggests as you type, exact house numbers first', async () => {
    const s = await suggestAddresses('112 far')
    expect(s[0]).toMatchObject({ label: '112 Far Hills Ave', zip: '45409' })
    expect((await suggestAddresses('wonder')).every((a) => a.line.includes('Wonderly'))).toBe(true)
    expect(await suggestAddresses('a')).toEqual([])
  })
})
