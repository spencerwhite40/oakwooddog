'use client'

import { useEffect } from 'react'
import { Button } from '@opc/ui'
import { LostPage } from './LostPage'

/**
 * M-16 error state. Never shows the error message or a stack trace: only the incident reference
 * (Next's digest, which matches the server log line) so support can find it.
 */
export function ErrorView({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('[page error]', error.digest ?? 'client')
  }, [error])
  return (
    <LostPage title="Something went wrong on our side" body="This page did not load. Try again, or go back to the home page.">
      {error.digest ? (
        <p className="text-small text-secondary" data-testid="incident-id">
          Incident reference: {error.digest}
        </p>
      ) : null}
      <div>
        <Button variant="secondary" onClick={() => reset()}>
          Try again
        </Button>
      </div>
    </LostPage>
  )
}
