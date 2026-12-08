import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { defaults, loadConfig, type Config } from '@opc/config'
import { formatCents } from '@opc/core'
import { findBannedClaims } from '@/lib/legal'
import { weeklyQuote } from '@/lib/quote'
import { PUBLIC_PAGES } from '@/components/site/Chrome'
import { ROBOTS_DISALLOW, SITEMAP_PATHS, robotsRuleMatches } from '@/lib/site'
import sitemap from '@/app/sitemap'
import robots from '@/app/robots'
import { SERVICES, SITTING } from '@/content/services'

// Pages read config and the session; both are swapped for test values here.
const state = vi.hoisted(() => ({ cfg: null as Config | null }))
vi.mock('@/lib/config', async (orig) => {
  const real = await orig<typeof import('@/lib/config')>()
  const { defaults: d } = await import('@opc/config')
  return { ...real, getConfig: vi.fn(async () => state.cfg ?? d) }
})
vi.mock('@/lib/auth', () => ({
  getSession: vi.fn(async () => null),
  homeFor: (role: string) => (role === 'admin' ? '/admin' : role === 'walker' ? '/walker' : '/app'),
}))

afterEach(() => {
  state.cfg = null
})

type PageModule = { default: (props: { searchParams: Promise<Record<string, string>> }) => unknown }
const ROUTES: Record<string, () => Promise<PageModule>> = {
  '/': () => import('@/app/(site)/page') as Promise<PageModule>,
  '/pricing': () => import('@/app/(site)/pricing/page') as Promise<PageModule>,
  '/how-it-works': () => import('@/app/(site)/how-it-works/page') as Promise<PageModule>,
  '/how-we-choose-walkers': () => import('@/app/(site)/how-we-choose-walkers/page') as Promise<PageModule>,
  '/what-to-expect': () => import('@/app/(site)/what-to-expect/page') as Promise<PageModule>,
  '/service-area': () => import('@/app/(site)/service-area/page') as Promise<PageModule>,
  '/safety': () => import('@/app/(site)/safety/page') as Promise<PageModule>,
  '/faq': () => import('@/app/(site)/faq/page') as Promise<PageModule>,
  '/work-with-us': () => import('@/app/(site)/work-with-us/page') as Promise<PageModule>,
  '/about': () => import('@/app/(site)/about/page') as Promise<PageModule>,
  '/contact': () => import('@/app/(site)/contact/page') as Promise<PageModule>,
  '/rates': () => import('@/app/(site)/rates/page') as Promise<PageModule>,
  '/meet': () => import('@/app/(site)/meet/page') as Promise<PageModule>,
  '/terms': () => import('@/app/(site)/terms/page') as Promise<PageModule>,
  '/privacy': () => import('@/app/(site)/privacy/page') as Promise<PageModule>,
  '/cancellation': () => import('@/app/(site)/cancellation/page') as Promise<PageModule>,
  '/walker-terms': () => import('@/app/(site)/walker-terms/page') as Promise<PageModule>,
}

async function render(href: string, cfg?: Config, query: Record<string, string> = {}): Promise<string> {
  state.cfg = cfg ?? null
  const mod = await ROUTES[href]!()
  const el = await mod.default({ searchParams: Promise.resolve(query) })
  return renderToStaticMarkup(el as ReactElement)
}

const text = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
const dollars = (html: string) => text(html).match(/\$\d[\d,]*(?:\.\d{2})?/g) ?? []

describe('sitemap and robots (WP-1.8)', () => {
  it('the sitemap lists every page in PUBLIC_PAGES, and each one has a route', () => {
    const urls = sitemap().map((e) => new URL(e.url).pathname)
    expect(new Set(SITEMAP_PATHS)).toEqual(new Set(PUBLIC_PAGES.map((p) => p.href)))
    expect(new Set(urls)).toEqual(new Set(PUBLIC_PAGES.map((p) => p.href)))
    for (const p of PUBLIC_PAGES) {
      const file = join(process.cwd(), 'src', 'app', '(site)', p.href === '/' ? '' : p.href.slice(1), 'page.tsx')
      expect(existsSync(file), p.href).toBe(true)
      expect(ROUTES[p.href], `test covers ${p.href}`).toBeDefined()
    }
  })

  it('robots keeps crawlers out of the signed-in areas and the API', () => {
    const r = robots()
    const rules = Array.isArray(r.rules) ? r.rules[0]! : r.rules
    expect(rules.disallow).toEqual([...ROBOTS_DISALLOW])
    const blocked = (path: string) => ROBOTS_DISALLOW.some((rule) => robotsRuleMatches(rule, path))
    for (const path of ['/app', '/app/book', '/walker', '/walker/board', '/admin', '/admin/config', '/api', '/api/cron']) expect(blocked(path), path).toBe(true)
    for (const p of PUBLIC_PAGES) expect(blocked(p.href), `${p.href} must stay crawlable`).toBe(false)
    expect(blocked('/walkers')).toBe(false)
    expect(r.sitemap).toMatch(/\/sitemap\.xml$/)
  })

  it('a staging or development copy closes itself to search engines', () => {
    const was = process.env.APP_ENV
    try {
      for (const e of ['staging', 'development']) {
        process.env.APP_ENV = e
        const r = robots()
        const rules = Array.isArray(r.rules) ? r.rules[0]! : r.rules
        expect(rules.disallow, e).toBe('/')
        expect(r.sitemap, e).toBeUndefined()
      }
      process.env.APP_ENV = 'production'
      const prod = robots()
      expect((Array.isArray(prod.rules) ? prod.rules[0]! : prod.rules).allow).toBe('/')
    } finally {
      process.env.APP_ENV = was
    }
  })
})

describe('every public page (WP-1.2, WP-1.9)', () => {
  for (const { href } of PUBLIC_PAGES) {
    it(`${href} has exactly one h1 and makes no banned claim`, async () => {
      const html = await render(href)
      expect(html.match(/<h1[\s>]/g) ?? [], href).toHaveLength(1)
      expect(findBannedClaims(text(html)), href).toEqual([])
      expect(html).not.toMatch(/City of Oakwood (logo|seal)/i)
    })
  }
})

describe('pricing page (WP-1.3)', () => {
  function allowedAmounts(cfg: Config): Set<string> {
    const out = new Set<string>()
    for (const s of [...SERVICES, ...SITTING]) {
      const p = cfg.prices[s.key]
      for (const c of [p.oneOff, p.recurring, p.extraDogOneOff, p.extraDogRecurring]) out.add(formatCents(c))
    }
    for (const c of [cfg.surcharges.sameDayCents, cfg.surcharges.holidayCents, cfg.surcharges.outOfAreaCents]) out.add(formatCents(c))
    // The calculator's first view: 30-minute walk, 3 visits a week, 1 dog (QuoteWidget defaults).
    const q = weeklyQuote({ service: 'walk30', visitsPerWeek: 3, dogs: 1 }, cfg)
    if (!('error' in q)) {
      for (const c of [q.oneOffWeekCents, q.planWeekCents ?? 0, q.savingCents, q.oneOffVisit.customerPriceCents, q.planVisit?.customerPriceCents ?? 0]) out.add(formatCents(c))
    }
    return out
  }

  it('every price shown equals a config value', async () => {
    const html = await render('/pricing')
    const shown = dollars(html)
    expect(shown.length).toBeGreaterThan(10)
    const allowed = allowedAmounts(defaults)
    for (const d of shown) expect(allowed, d).toContain(d)
    const table = html.slice(html.indexOf('data-testid="price-table"'), html.indexOf('</table>', html.indexOf('data-testid="price-table"')))
    for (const s of SERVICES) {
      const p = defaults.prices[s.key]
      const row = table.slice(table.indexOf(`data-service="${s.key}"`), table.indexOf('</tr>', table.indexOf(`data-service="${s.key}"`)))
      expect(text(row)).toContain(formatCents(p.oneOff))
      expect(text(row)).toContain(formatCents(p.recurring))
      expect(text(row)).toContain(`Extra dog +${formatCents(p.extraDogOneOff)}`)
      expect(text(row)).toContain(`Extra dog +${formatCents(p.extraDogRecurring)}`)
    }
  })

  it('shows pet sitting prices from config', async () => {
    const html = await render('/pricing')
    for (const s of SITTING) {
      const p = defaults.prices[s.key]
      const at = html.indexOf(`data-service="${s.key}"`)
      expect(at, s.key).toBeGreaterThan(-1)
      const card = text(html.slice(at, html.indexOf('</li>', at)))
      expect(card).toContain(formatCents(p.oneOff))
      expect(card).toContain(`extra dog +${formatCents(p.extraDogOneOff)}`)
    }
  })

  it('changing config changes the page', async () => {
    const changed = loadConfig({
      prices: {
        walk30: { oneOff: 3150, recurring: 2950, extraDogOneOff: 975, extraDogRecurring: 725 },
        walk60: { oneOff: 5150, recurring: 4850, extraDogOneOff: 1325, extraDogRecurring: 1125 },
        checkin15: { oneOff: 2250, recurring: 1975, extraDogOneOff: 625, extraDogRecurring: 575 },
        dropin30: { oneOff: 2950, recurring: 2950, extraDogOneOff: 550, extraDogRecurring: 550 },
        overnight: { oneOff: 9900, recurring: 9900, extraDogOneOff: 1650, extraDogRecurring: 1650 },
      },
      surcharges: { sameDayCents: 1250, sameDayHours: 10, holidayCents: 1750, outOfAreaCents: 650, serviceAreaMiles: 3 },
      cancellation: { freeHours: 36, lateFeePct: 40, veryLateHours: 8, veryLateFeePct: 70, ownerNoShowFeePct: 90 },
      recurring: { minVisitsPerWeek: 3, minWeeks: 6 },
    })
    const before = text(await render('/pricing'))
    const after = await render('/pricing', changed)
    const t = text(after)
    for (const d of dollars(after)) expect(allowedAmounts(changed), d).toContain(d)
    // Old values come from the defaults, so this stays true whatever the default prices are.
    const d = defaults.prices
    const olds = [d.walk30.oneOff, d.walk60.oneOff, d.checkin15.oneOff].map((c) => formatCents(c))
    olds.push(`${formatCents(defaults.surcharges.sameDayCents)} more`, `${formatCents(defaults.surcharges.holidayCents)} more`)
    for (const old of olds) {
      // Whole amounts only: "$22" must not match "$22.50".
      const whole = new RegExp(old.replace(/[$.+]/g, '\\$&') + '(?![.\\d])')
      expect(before).toMatch(whole)
      expect(t).not.toMatch(whole)
    }
    for (const now of ['$31.50', '$29.50', '+$9.75', '$51.50', '$22.50', '$12.50 more', '$17.50 more']) expect(t).toContain(now)
    expect(t).toContain('Under 36 hours before 40% of the visit price')
    expect(t).toContain('Under 8 hours before 70% of the visit price')
    expect(t).toContain('No one home at the door 90% of the visit price')
    expect(t).toContain('Booked under 10 hours ahead')
    expect(t).not.toContain('miles beyond') // Oakwood homes only: no distance fee to explain
    expect(t).toContain('A 6-week minimum')
    expect(t).toContain('3 or more visits a week')
  })

  it('links to the rate sheet and shows the cancellation tiers as four rows', async () => {
    const html = await render('/pricing')
    expect(html).toContain('href="/rates"')
    const cancel = html.slice(html.indexOf('data-testid="cancel-table"'))
    const body = cancel.slice(cancel.indexOf('<tbody>'), cancel.indexOf('</tbody>'))
    expect(body.match(/<tr>/g)).toHaveLength(4)
  })
})

describe('other pages read config', () => {
  it('the walker page shows only the hourly band from config and promises no income', async () => {
    const t = text(await render('/work-with-us'))
    expect(t).toContain('$20/hr to $30/hr')
    expect(t).toContain('independent contractor')
    expect(t).toMatch(/do not guarantee any number of walks or any income/i)
    const changed = loadConfig({ pay: { bandMinCentsPerHr: 2100, bandMaxCentsPerHr: 3300 } })
    expect(text(await render('/work-with-us', changed))).toContain('$21/hr to $33/hr')
  })

  it('the rate sheet prints values from config', async () => {
    const t = text(await render('/rates', loadConfig({ surcharges: { holidayCents: 1800 } })))
    expect(t).toContain('Holidays: +$18 per visit')
    expect(t).toContain('Print')
  })

  it('the FAQ filters on the query and keeps anchors', async () => {
    const all = await render('/faq')
    expect(all).toContain('id="cats-or-overnights"')
    const filtered = await render('/faq', undefined, { q: 'overnight' })
    expect(filtered).toContain('id="cats-or-overnights"')
    expect(filtered).not.toContain('id="credit-expire"')
  })
})

describe('legal pages (WP-1.6)', () => {
  for (const href of ['/terms', '/privacy', '/cancellation', '/walker-terms']) {
    it(`${href} shows the draft banner while reviewed is false`, async () => {
      const html = await render(href)
      expect(html).toContain('Draft pending legal review')
      expect(html).toContain('prose-legal')
      expect(html).toMatch(/Version \d+/)
    })
  }
})

describe('conversion funnel (docs/funnel.md)', () => {
  it('the home page repeats the one meet-and-greet action and leaves proof as marked placeholders', async () => {
    const html = await render('/')
    const ctas = html.match(/<a [^>]*href="\/meet"[^>]*data-cta=/g) ?? []
    expect(ctas.length).toBeGreaterThanOrEqual(4)
    expect(html).toContain('data-placeholder="P-1"')
    expect(text(html)).not.toMatch(/\d+(\.\d)?\s*stars?|\breviews?\b\s*\(\d/i)
  })

  it('the meet-and-greet form asks six short questions and no dog count', async () => {
    const { MeetGreetForm } = await import('@/components/site/MeetGreetForm')
    const html = renderToStaticMarkup(<MeetGreetForm maxDogs={2} />)
    const names = [...html.matchAll(/<(?:input|select|textarea)[^>]*name="([^"]+)"/g)].map((m) => m[1]).filter((n) => n !== 'website')
    expect(names).toEqual(['name', 'email', 'phone', 'address', 'dogsText', 'preferredTimes'])
  })
})
