import type { ReactNode } from 'react'
import { Brand, GoldRule, ToastProvider, buttonClasses } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { OwnerRail, OwnerTabs } from '@/components/owner/OwnerNav'
import { Bell } from '@/components/notifications/Bell'
import { bellData } from '@/server/notifications'

export const dynamic = 'force-dynamic'

/** Owner app shell (WP-2.2): rail on desktop, bottom tabs on phones. Role is checked on every request; row-level security guards the data. */
export default async function OwnerLayout({ children }: { children: ReactNode }) {
  const s = await requireRole('owner')
  const bell = await bellData(s)
  return (
    <ToastProvider>
      <a href="#main" className="sr-only focus:not-sr-only">
        Skip to content
      </a>
      <header className="sticky top-0 z-30 bg-inverse text-inverse">
        <div className="mx-auto flex items-center gap-sm px-md py-sm md:gap-md">
          <Brand href="/app" />
          <span className="flex-1" />
          <span className="hidden text-small md:inline">{s.firstName ?? s.email}</span>
          <Bell unread={bell.unread} latest={bell.latest} />
          <form action="/signout" method="post">
            <button type="submit" className={`${buttonClasses('ghost')} px-sm md:px-lg`}>
              <span className="whitespace-nowrap text-inverse">Sign out</span>
            </button>
          </form>
        </div>
        <GoldRule />
      </header>
      <div className="flex min-h-screen bg-page">
        <OwnerRail />
        <main
          id="main"
          className="mx-auto flex w-full min-w-0 max-w-content flex-col gap-lg px-md pt-lg pb-2xl md:pb-lg"
        >
          {children}
        </main>
      </div>
      <OwnerTabs />
    </ToastProvider>
  )
}
