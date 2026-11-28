import { permanentRedirect } from 'next/navigation'

/** WP-1.5 named /walkers; the skeleton puts the walker page at /work-with-us (M-09), with the form there. */
export default function WalkersPage() {
  permanentRedirect('/work-with-us#apply')
}
