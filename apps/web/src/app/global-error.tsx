'use client'

import './globals.css'
import { ErrorView } from '@/components/site/ErrorView'

/** M-16: last-resort error page when the root layout itself fails. Same message, no technical detail. */
export default function GlobalError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <main id="main" className="min-h-screen">
          <ErrorView {...props} />
        </main>
      </body>
    </html>
  )
}
