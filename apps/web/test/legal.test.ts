import { describe, expect, it } from 'vitest'
import { defaults, loadConfig } from '@opc/config'
import { LEGAL_PAGES, fillTemplate, findBannedClaims, loadLegal } from '@/lib/legal'

describe('legal pages (WP-1.6)', () => {
  it('every page renders, every number resolves, and drafts are flagged unreviewed', async () => {
    for (const slug of LEGAL_PAGES) {
      const doc = await loadLegal(slug, defaults)
      expect(doc.html.length, slug).toBeGreaterThan(200)
      expect(doc.text).not.toMatch(/\{\{/)
      expect(doc.reviewed, slug).toBe(false)
    }
  })

  it('numbers come from config', async () => {
    const before = await loadLegal('cancellation', defaults)
    expect(before.text).toContain('Under 24 hours | 50% of the visit price')
    const changed = loadConfig({ cancellation: { lateFeePct: 40 } })
    expect((await loadLegal('cancellation', changed)).text).toContain('Under 24 hours | 40% of the visit price')
  })

  it('formats money and rates and rejects unknown paths', () => {
    expect(fillTemplate('{{surcharges.holidayCents|money}} {{pay.bandMinCentsPerHr|rate}}', defaults)).toBe('$15 $20/hr')
    expect(() => fillTemplate('{{nope.x}}', defaults)).toThrow(/Unknown config value/)
  })

  it('makes none of the banned claims', async () => {
    for (const slug of LEGAL_PAGES) expect(findBannedClaims((await loadLegal(slug, defaults)).text), slug).toEqual([])
    expect(findBannedClaims('Fully insured and bonded, 500 happy customers')).toHaveLength(3)
  })
})
