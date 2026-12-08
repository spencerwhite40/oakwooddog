import type { ReactNode } from 'react'
import { Brand, GoldRule, ToastProvider, buttonClasses } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { WalkerRail, WalkerTabs } from '@/components/walker/WalkerNav'

export const dynamic = 'force-dynamic'

/**
 * Walker web shell (Phase 3). Rail on desktop, five bottom tabs on phones. The role is checked on every
 * request and row-level security guards the data. A deactivated walker still gets in, so they can see
 * their standing and earnings; the board and claims stay locked by the database.
 */
export default async function WalkerLayout({ children }: { children: ReactNode }) {
  const s = await requireRole('walker')
  // The business owner walking their own clients gets the owner's shorter menu.
  const owner = s.role === 'admin'
  return (
    <ToastProvider>
      <a href="#main" className="sr-only focus:not-sr-only">
        Skip to content
      </a>
      <header className="sticky top-0 z-30 bg-inverse text-inverse">
        <div className="mx-auto flex items-center gap-sm px-md py-sm md:gap-md">
          <Brand href="/walker" />
          <span className="flex-1" />
          <span className="hidden text-small md:inline">{s.firstName ?? s.email}</span>
          {s.role === 'admin' ? (
            <a href="/admin" className="inline-flex min-h-tap items-center whitespace-nowrap px-sm text-button uppercase underline-offset-4 hover:underline">
              Admin
            </a>
          ) : null}
          <form action="/signout" method="post">
            <button type="submit" className={`${buttonClasses('ghost')} px-sm md:px-lg`}>
              <span className="whitespace-nowrap text-inverse">Sign out</span>
            </button>
          </form>
        </div>
        <GoldRule />
      </header>
      <div className="flex min-h-screen bg-page">
        <WalkerRail owner={owner} />
        <main id="main" className="mx-auto flex w-full min-w-0 max-w-content flex-col gap-lg px-md pt-lg pb-2xl md:pb-lg">
          {children}
        </main>
      </div>
      <WalkerTabs owner={owner} />
    </ToastProvider>
  )
}
