import { PUBLIC_PAGES } from '@/components/site/Chrome'

/** The site's public address, for absolute URLs in the sitemap, robots and structured data. */
export function siteUrl(): string {
  return (process.env.SITE_URL ?? 'http://localhost:3000').replace(/\/$/, '')
}

/**
 * Search engines may index the site only in production. Staging and development copies (the test site)
 * answer robots.txt with "disallow everything" and mark every page noindex. Tests keep the production rules.
 */
export function searchIndexingOpen(): boolean {
  const e = process.env.APP_ENV
  return e === 'production' || e === 'test'
}

/** Every public page the sitemap lists (WP-1.8): the marketing pages in the footer order. */
export const SITEMAP_PATHS: readonly string[] = PUBLIC_PAGES.map((p) => p.href)

/**
 * Signed-in areas and machine routes that search engines should not crawl. Robots rules match by
 * prefix, so /walker is written as the exact path plus its folder: a bare "/walker" would also hide
 * the public /walker-terms and /walkers pages.
 */
export const ROBOTS_DISALLOW = ['/app', '/walker$', '/walker/', '/admin', '/api'] as const

/** True when a robots rule (prefix, optional $ end anchor) covers this path. */
export function robotsRuleMatches(rule: string, path: string): boolean {
  return rule.endsWith('$') ? path === rule.slice(0, -1) : path.startsWith(rule)
}
