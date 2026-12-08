import type { MetadataRoute } from 'next'
import { colors } from '@opc/design-tokens/native'

/** Lets owners add the site to a phone's home screen with the right name, icon and colors. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Oakwood Pet Care',
    short_name: 'Oakwood Pet',
    description: 'Private dog walking, drop-in visits and overnight stays in Oakwood, Ohio.',
    start_url: '/',
    display: 'standalone',
    background_color: colors.bgPage,
    theme_color: colors.bgInverse,
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
      { src: '/apple-icon', sizes: '180x180', type: 'image/png' },
    ],
  }
}
