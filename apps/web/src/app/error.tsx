'use client'

import { ErrorView } from '@/components/site/ErrorView'

/** M-16: errors above the marketing layout (for example the layout itself). */
export default function RootError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main id="main" className="min-h-screen">
      <ErrorView {...props} />
    </main>
  )
}
