/**
 * Admin left rail. Only pages that exist are listed (wireframe skeleton rule 5: a link to something
 * unlisted is a bug); each phase adds its pages here.
 */
export const ADMIN_NAV: { label: string; items: { href: string; label: string }[] }[] = [
  { label: 'Overview', items: [{ href: '/admin', label: 'Dashboard' }] },
  {
    label: 'People',
    items: [
      { href: '/admin/customers', label: 'Customers' },
      { href: '/admin/meet-greet', label: 'Meet and greets' },
      { href: '/admin/support', label: 'Support' },
      { href: '/admin/data-requests', label: 'Data requests' },
    ],
  },
  {
    label: 'Money',
    items: [
      { href: '/admin/credit', label: 'Credit' },
      { href: '/admin/promotions', label: 'Promotions' },
      { href: '/admin/payouts', label: 'Payouts' },
    ],
  },
  { label: 'Reports', items: [{ href: '/admin/reports', label: 'Reports' }] },
  { label: 'Settings', items: [{ href: '/admin/pricing', label: 'Pricing and settings' }] },
]
