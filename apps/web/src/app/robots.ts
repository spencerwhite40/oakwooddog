import type { MetadataRoute } from 'next'
import { ROBOTS_DISALLOW, siteUrl } from '@/lib/site'

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/', disallow: [...ROBOTS_DISALLOW] },
    sitemap: `${siteUrl()}/sitemap.xml`,
  }
}
