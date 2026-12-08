'use client'

import { useState, useTransition } from 'react'
import { Button } from '@opc/ui'
import { runGoLiveTest } from '@/server/goLiveActions'
import type { TestKind } from '@/server/goLive'

const LABEL: Record<TestKind, string> = {
  email: 'Send a test email',
  sms: 'Send a test text',
  stripe: 'Check Stripe',
  supabase: 'Check sign-in',
  mapbox: 'Check maps',
}

/** One Go-live test. The answer shows under the button and is read out to screen readers. */
export function GoLiveTestButton({ kind }: { kind: TestKind }) {
  const [pending, start] = useTransition()
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)
  return (
    <div className="flex flex-col items-start gap-xs">
      <Button
        variant="secondary"
        loading={pending}
        onClick={() =>
          start(async () => {
            setResult(await runGoLiveTest(kind))
          })
        }
      >
        {LABEL[kind]}
      </Button>
      <p role="status" className={result ? (result.ok ? 'text-small text-success' : 'text-small text-danger') : 'sr-only'}>
        {result?.message ?? ''}
      </p>
    </div>
  )
}
