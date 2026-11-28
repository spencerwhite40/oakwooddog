import type { MetadataRoute } from 'next'
import { SITEMAP_PATHS, siteUrl } from '@/lib/site'

export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl()
  return SITEMAP_PATHS.map((path) => ({
    url: `${base}${path === '/' ? '' : path}`,
    changeFrequency: path === '/pricing' || path === '/rates' ? 'weekly' : 'monthly',
    priority: path === '/' ? 1 : path === '/pricing' || path === '/meet' ? 0.8 : 0.5,
  }))
}
