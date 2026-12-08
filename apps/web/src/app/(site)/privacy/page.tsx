import type { Metadata } from 'next'
import { LegalPage } from '@/components/site/LegalPage'

export const metadata: Metadata = { title: 'Privacy', description: 'What Oakwood Pet Care collects, why, who can see it, and how to download or delete your data.', alternates: { canonical: '/privacy' } }

// Awaited here so the page renders as one tree (tests render it with react-dom/server).
export default async function Page() {
  return await LegalPage({ slug: 'privacy' })
}
