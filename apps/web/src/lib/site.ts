import { PUBLIC_PAGES } from '@/components/site/Chrome'

/** The site's public address, for absolute URLs in the sitemap, robots and structured data. */
export function siteUrl(): string {
  return (process.env.SITE_URL ?? 'http://localhost:3000').replace(/\/$/, '')
}

/** Every public page the sitemap lists (WP-1.8): the marketing pages in the footer order. */
export const SITEMAP_PATHS: readonly string[] = PUBLIC_PAGES.map((p) => p.href)

/** Signed-in areas and machine routes that search engines should not crawl. */
export const ROBOTS_DISALLOW = ['/app', '/walker', '/admin', '/api'] as const
