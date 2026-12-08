import type { MetadataRoute } from 'next'
import { ROBOTS_DISALLOW, searchIndexingOpen, siteUrl } from '@/lib/site'

export default function robots(): MetadataRoute.Robots {
  // A staging or development copy (the test site) stays out of search results entirely, so it can never
  // compete with the real site or show half-finished pages.
  if (!searchIndexingOpen()) return { rules: { userAgent: '*', disallow: '/' } }
  return {
    rules: { userAgent: '*', allow: '/', disallow: [...ROBOTS_DISALLOW] },
    sitemap: `${siteUrl()}/sitemap.xml`,
  }
}
