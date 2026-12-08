import type { ReactNode } from 'react'

// Signed-in owners see Book a walk instead of the meet and greet (skeleton cross-links), so these pages read the session.
export const dynamic = 'force-dynamic'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { SiteFooter, SiteTopBar } from '@/components/site/Chrome'
import { MobileCta } from '@/components/site/MobileCta'

/** Marketing site shell: G-01 top bar and the footer on every M page. */
export default async function SiteLayout({ children }: { children: ReactNode }) {
  const [cfg, session] = await Promise.all([getConfig(), getSession().catch(() => null)])
  return (
    <>
      <SiteTopBar session={session} solo={cfg.solo.enabled} />
      <main id="main" className="min-h-screen">
        {children}
      </main>
      <SiteFooter cfg={cfg} />
      <MobileCta show={!session} />
    </>
  )
}
