'use client'

import { startTransition, type FormEvent } from 'react'

/**
 * React resets a form after its action runs, which would wipe what the walker typed when the server sends
 * back an error. This submit handler runs the same action without the reset. The form keeps its `action`
 * too, so it still posts before the page's script loads.
 */
export function keepValues(action: (fd: FormData) => void) {
  return (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    startTransition(() => action(fd))
  }
}
