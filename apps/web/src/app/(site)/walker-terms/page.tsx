import type { Metadata } from 'next'
import { LegalPage } from '@/components/site/LegalPage'

export const metadata: Metadata = { title: 'Walker terms', description: 'The terms for walking dogs with Oakwood Pet Care.', alternates: { canonical: '/walker-terms' } }

// Awaited here so the page renders as one tree (tests render it with react-dom/server).
export default async function Page() {
  return await LegalPage({ slug: 'walker-terms' })
}
