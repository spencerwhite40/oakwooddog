import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import Script from 'next/script'
import { colors } from '@opc/design-tokens/native'
import { searchIndexingOpen } from '@/lib/site'
import './globals.css'

const site = process.env.SITE_URL ?? 'http://localhost:3000'

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: { default: 'Oakwood Pet Care', template: '%s | Oakwood Pet Care' },
  description: 'Oakwood residents caring for Oakwood dogs. Neighborhood dog walks with live updates, photos, and a route you can follow.',
  openGraph: { type: 'website', siteName: 'Oakwood Pet Care', locale: 'en_US' },
  twitter: { card: 'summary_large_image' },
  appleWebApp: { title: 'Oakwood Pet', capable: true, statusBarStyle: 'default' },
  formatDetection: { telephone: false },
  // Only the production site is indexed; the test copy keeps out of search results.
  robots: searchIndexingOpen() ? { index: true, follow: true } : { index: false, follow: false },
}

export const viewport: Viewport = { themeColor: colors.bgInverse, width: 'device-width', initialScale: 1 }

export default function RootLayout({ children }: { children: ReactNode }) {
  const analyticsId = process.env.ANALYTICS_ID
  return (
    <html lang="en">
      <body>
        {children}
        {analyticsId ? (
          // Cookie-free analytics only when ANALYTICS_ID is set (WP-1.8).
          <Script src="https://plausible.io/js/script.js" data-domain={analyticsId} strategy="afterInteractive" />
        ) : null}
      </body>
    </html>
  )
}
