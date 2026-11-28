import type { ReactNode } from 'react'
import { Brand, GoldRule, ToastProvider } from '@opc/ui'
import { requireRole } from '@/lib/auth'

export const dynamic = 'force-dynamic'

/** A-05 shell: the owner's own wizard, outside the app tabs so the steps have the whole screen. */
export default async function WelcomeLayout({ children }: { children: ReactNode }) {
  await requireRole('owner')
  return (
    <ToastProvider>
      <a href="#main" className="sr-only focus:not-sr-only">
        Skip to content
      </a>
      <header className="sticky top-0 z-30 bg-inverse text-inverse">
        <div className="mx-auto flex max-w-content items-center gap-md px-md py-sm">
          <Brand href="/app" />
          <span className="flex-1" />
          <a href="/app" className="flex min-h-tap items-center text-small text-inverse underline underline-offset-4">
            Finish later
          </a>
        </div>
        <GoldRule />
      </header>
      <main id="main" className="mx-auto flex w-full max-w-content flex-col gap-lg bg-page px-md pt-lg pb-2xl">
        {children}
      </main>
    </ToastProvider>
  )
}
