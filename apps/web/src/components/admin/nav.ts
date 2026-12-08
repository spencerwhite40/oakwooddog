/**
 * Admin left rail. Only pages that exist are listed (wireframe skeleton rule 5: a link to something
 * unlisted is a bug); each phase adds its pages here.
 */
export const ADMIN_NAV: { label: string; items: { href: string; label: string }[] }[] = [
  {
    label: 'Overview',
    items: [
      { href: '/admin', label: 'Dashboard' },
      { href: '/admin/schedule', label: 'Schedule' },
      { href: '/admin/tasks', label: 'Tasks' },
    ],
  },
  {
    label: 'Safety',
    items: [
      { href: '/admin/incidents', label: 'Incidents' },
      { href: '/admin/weather', label: 'Weather holds' },
    ],
  },
  {
    label: 'People',
    items: [
      { href: '/admin/customers', label: 'Customers' },
      { href: '/admin/walkers', label: 'Walkers' },
      { href: '/admin/meet-greet', label: 'Meet and greets' },
      { href: '/admin/support', label: 'Support' },
      { href: '/admin/data-requests', label: 'Data requests' },
    ],
  },
  {
    label: 'Money',
    items: [
      { href: '/admin/orders', label: 'Orders' },
      { href: '/admin/credit', label: 'Credit' },
      { href: '/admin/promotions', label: 'Promotions' },
      { href: '/admin/payouts', label: 'Payouts' },
    ],
  },
  { label: 'Reports', items: [{ href: '/admin/reports', label: 'Reports' }] },
  {
    label: 'Settings',
    items: [
      { href: '/admin/pricing', label: 'Pricing and settings' },
      { href: '/admin/calendar', label: 'Calendar and service area' },
      { href: '/admin/site', label: 'Site photos and reviews' },
      { href: '/admin/content', label: 'Content and training' },
      { href: '/admin/team', label: 'Team and roles' },
      { href: '/admin/audit', label: 'Audit log' },
      { href: '/admin/go-live', label: 'Go-live' },
    ],
  },
]

/** Solo: payouts are for paying other walkers, so the page leaves the menu. Earnings live under Reports. */
export function adminNav(solo: boolean): typeof ADMIN_NAV {
  if (!solo) return ADMIN_NAV
  return ADMIN_NAV.map((g) => ({
    ...g,
    items: g.items
      .filter((i) => i.href !== '/admin/payouts')
      .map((i) => (i.href === '/admin/reports' ? { ...i, label: 'Earnings and alerts' } : i)),
  }))
}
