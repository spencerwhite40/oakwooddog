import type { Metadata } from 'next'
import { defaults } from '@opc/config'
import { getConfig } from '@/lib/config'
import { getSession } from '@/lib/auth'
import { SiteFooter, SiteTopBar } from '@/components/site/Chrome'
import { LostPage } from '@/components/site/LostPage'

export const metadata: Metadata = { title: 'Page not found', robots: { index: false } }

/** M-16: not found, inside the site chrome. */
export default async function NotFound() {
  const [cfg, session] = await Promise.all([getConfig().catch(() => defaults), getSession().catch(() => null)])
  return (
    <>
      <SiteTopBar session={session} solo={cfg.solo.enabled} />
      <main id="main" className="min-h-screen">
        <LostPage title="We can’t find that page" body="The link may be old, or the page may have moved. Try one of these instead." />
      </main>
      <SiteFooter cfg={cfg} />
    </>
  )
}
