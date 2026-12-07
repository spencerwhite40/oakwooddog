'use client'

import { useEffect, useState } from 'react'

/**
 * "3:12" until `to`, ticking each second; `doneText` once it has passed. Announced politely, once a minute.
 * The server and the browser render it a moment apart, so the text differs by design: suppressHydrationWarning
 * keeps React from discarding the page over it.
 */
export function Countdown({ to, doneText = 'now' }: { to: string; doneText?: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const left = Math.max(0, Math.floor((new Date(to).getTime() - now) / 1000))
  if (left === 0) return <span suppressHydrationWarning>{doneText}</span>
  const text = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
  return (
    <span className="tabular-nums">
      <span aria-hidden="true" suppressHydrationWarning>{text}</span>
      <span className="sr-only" suppressHydrationWarning>{`${Math.ceil(left / 60)} minutes`}</span>
    </span>
  )
}
