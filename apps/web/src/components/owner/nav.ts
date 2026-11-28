/**
 * Owner app sections (WP-2.2). The desktop rail shows them all; phones show five (G-02), with Dogs and Billing
 * reached from Account. Messages is on both (skeleton shell: Home, Book a walk, Walks, Dogs, Messages, Account).
 */
export const OWNER_NAV = [
  { href: '/app', label: 'Home', key: 'home' },
  { href: '/app/book', label: 'Book', key: 'book' },
  { href: '/app/walks', label: 'Walks', key: 'walks' },
  { href: '/app/dogs', label: 'Dogs', key: 'dogs' },
  { href: '/app/messages', label: 'Messages', key: 'messages' },
  { href: '/app/billing', label: 'Billing', key: 'billing' },
  { href: '/app/settings', label: 'Account', key: 'account' },
] as const

export type OwnerNavKey = (typeof OWNER_NAV)[number]['key']
export const PHONE_NAV_KEYS: OwnerNavKey[] = ['home', 'book', 'walks', 'messages', 'account']

/** Which section a path belongs to; account covers settings, household, help and the rest. */
export function sectionFor(path: string): OwnerNavKey {
  if (path === '/app' || path === '/app/') return 'home'
  for (const k of ['book', 'walks', 'dogs', 'messages', 'billing'] as const)
    if (path.startsWith(`/app/${k}`)) return k
  if (path.startsWith('/app/plans') || path.startsWith('/app/credit')) return 'billing'
  // household, help, notifications and settings all sit under Account
  return 'account'
}
