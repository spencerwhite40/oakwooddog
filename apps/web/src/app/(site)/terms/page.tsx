import type { Metadata } from 'next'
import { LegalPage } from '@/components/site/LegalPage'

export const metadata: Metadata = { title: 'Terms of service', description: 'The terms for booking walks, drop-in visits and overnight stays with Oakwood Pet Care.', alternates: { canonical: '/terms' } }

// Awaited here so the page renders as one tree (tests render it with react-dom/server).
export default async function Page() {
  return await LegalPage({ slug: 'terms' })
}
