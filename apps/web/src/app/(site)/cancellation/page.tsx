import type { Metadata } from 'next'
import { LegalPage } from '@/components/site/LegalPage'

export const metadata: Metadata = { title: 'Cancellation policy', description: 'When a cancellation is free, what a late one costs, and how credit and refunds work at Oakwood Pet Care.', alternates: { canonical: '/cancellation' } }

// Awaited here so the page renders as one tree (tests render it with react-dom/server).
export default async function Page() {
  return await LegalPage({ slug: 'cancellation' })
}
