/**
 * Admin left rail. Only pages that exist are listed (wireframe skeleton rule 5: a link to something
 * unlisted is a bug); each phase adds its pages here.
 */
export const ADMIN_NAV: { label: string; items: { href: string; label: string }[] }[] = [
  { label: 'Overview', items: [{ href: '/admin', label: 'Dashboard' }] },
  { label: 'People', items: [{ href: '/admin/meet-greet', label: 'Meet and greets' }] },
]
