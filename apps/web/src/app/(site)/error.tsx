'use client'

import { ErrorView } from '@/components/site/ErrorView'

/** M-16: errors inside a marketing page keep the site chrome around them. */
export default function SiteError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorView {...props} />
}
