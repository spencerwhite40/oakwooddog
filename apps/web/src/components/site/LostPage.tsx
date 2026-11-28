import type { ReactNode } from 'react'
import { buttonClasses, cx, focusRing } from '@opc/ui'

/**
 * M-16 body: plain message, a search of the questions, and the ways back. No technical detail.
 * Used by the client error boundary too, so it imports nothing server-only.
 */
export function LostPage({ title, body, children }: { title: string; body: string; children?: ReactNode }) {
  return (
    <section aria-label={title} className="px-md py-2xl">
      <div className="mx-auto flex max-w-content flex-col gap-lg">
        <h1 className="font-serif text-title md:text-display">{title}</h1>
        <p className="text-body text-secondary">{body}</p>
        {children}
        <form action="/faq" method="get" role="search" className="flex flex-col gap-xs">
          <label htmlFor="lost-q" className="text-body font-bold">
            Search our questions
          </label>
          <div className="flex flex-col gap-sm sm:flex-row">
            <input id="lost-q" name="q" type="search" className={cx('block min-h-tap w-full rounded-control border border-control bg-surface px-md py-sm text-body text-primary', focusRing)} />
            <button type="submit" className={buttonClasses('secondary')}>
              Search
            </button>
          </div>
        </form>
        <div className="flex flex-wrap items-center gap-md">
          <a href="/" className={buttonClasses('primary')}>
            Go home
          </a>
          <a href="/pricing" className="inline-flex min-h-tap items-center text-body underline underline-offset-4">
            Pricing
          </a>
          <a href="/contact" className="inline-flex min-h-tap items-center text-body underline underline-offset-4">
            Contact
          </a>
        </div>
      </div>
    </section>
  )
}
