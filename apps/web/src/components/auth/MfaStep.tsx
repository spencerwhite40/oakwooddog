'use client'

import { useEffect, useState, useTransition } from 'react'
import { Banner, Button, Skeleton, TextField } from '@opc/ui'
import { mfaStart, mfaVerify, type MfaStart } from '@/server/adminMfa'

/** A-12 second factor: scan the code once, then enter the 6 digits on every sign-in. */
export function MfaStep() {
  const [start, setStart] = useState<MfaStart | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, run] = useTransition()

  useEffect(() => {
    mfaStart().then(setStart, () => setStart({ error: 'We could not start the second step. Reload the page.' }))
  }, [])

  if (!start) return <Skeleton className="h-2xl w-full" />
  if ('error' in start) return <Banner tone="error">{start.error}</Banner>

  return (
    <form
      className="flex flex-col gap-md"
      onSubmit={(e) => {
        e.preventDefault()
        run(async () => {
          const r = await mfaVerify(start.factorId, code.trim())
          if (r?.error) setError(r.error)
        })
      }}
    >
      {start.qr ? (
        <div className="flex flex-col gap-sm">
          <p className="text-body">Scan this with an authenticator app, then enter the code it shows.</p>
          {/* The QR is an SVG data URL from Supabase Auth. */}
          <img src={start.qr} alt="QR code for your authenticator app" className="aspect-avatar w-1/2 self-start bg-surface" />
          <p className="text-small text-secondary">
            Can&apos;t scan? Enter this key in the app: <code>{start.secret}</code>
          </p>
        </div>
      ) : (
        <p className="text-body">Enter the 6-digit code from your authenticator app.</p>
      )}
      {error ? <Banner tone="error">{error}</Banner> : null}
      <TextField label="Code" name="code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required />
      <Button type="submit" size="lg" fullWidth loading={pending}>
        Verify
      </Button>
    </form>
  )
}
