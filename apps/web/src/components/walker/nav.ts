/**
 * Walker web sections. Phones get five bottom tabs (G-02); the desktop rail also lists what sits under
 * More. W-06, W-07, W-14 and W-17 are not built yet, so they are left out rather than linked.
 *
 * The business owner who walks their own clients (an admin with a walker profile, the solo launch) gets a
 * shorter set: no board to claim from, no walker pay, strikes or training, and the route and messages one
 * tap away.
 */
export type NavItem = { href: string; label: string; key: string; blurb?: string }

export const WALKER_TABS = [
  { href: '/walker', label: 'Today', key: 'today' },
  { href: '/walker/board', label: 'Open board', key: 'board' },
  { href: '/walker/shifts', label: 'My shifts', key: 'shifts' },
  { href: '/walker/earnings', label: 'Earnings', key: 'earnings' },
  { href: '/walker/more', label: 'More', key: 'more' },
] as const

export const WALKER_MORE = [
  { href: '/walker/route', label: 'Route and drive times', key: 'route', blurb: 'Your day in order, when to leave, and the drive between homes' },
  { href: '/walker/calendar', label: 'Calendar sync', key: 'calendar', blurb: 'Put your walks in Google, Apple or Outlook, and block your busy times' },
  { href: '/walker/messages', label: 'Messages', key: 'messages', blurb: 'Chat with owners about walks you hold' },
  { href: '/walker/availability', label: 'Availability and auto-book', key: 'availability', blurb: 'Your weekly hours, limits and the walks we book for you' },
  { href: '/walker/profile', label: 'Profile', key: 'profile', blurb: 'What owners see about you' },
  { href: '/walker/standing', label: 'Standing', key: 'standing', blurb: 'Strikes, deductions and the rules' },
  { href: '/walker/training', label: 'Training', key: 'training', blurb: 'The modules and the quiz' },
  { href: '/walker/metrics', label: 'My numbers', key: 'metrics', blurb: 'Walks, reliability, ratings and pay over time' },
  { href: '/walker/payout', label: 'Payout account', key: 'payout', blurb: 'Where your weekly pay goes' },
  { href: '/walker/documents', label: 'Documents', key: 'documents', blurb: 'Agreement, background check and payout setup' },
  { href: '/walker/agreement', label: 'Walker agreement', key: 'agreement', blurb: 'Read the terms you signed' },
  { href: '/walker/settings/privacy', label: 'Privacy and your data', key: 'privacy', blurb: 'Download your data or close your account' },
] as const

/** The owner who walks: today, their walks, the route and messages, with the rest under More. */
export const OWNER_TABS = [
  { href: '/walker', label: 'Today', key: 'today' },
  { href: '/walker/shifts', label: 'My walks', key: 'shifts' },
  { href: '/walker/route', label: 'Route', key: 'route' },
  { href: '/walker/messages', label: 'Messages', key: 'messages' },
  { href: '/walker/more', label: 'More', key: 'more' },
] as const

export const OWNER_MORE = [
  { href: '/walker/availability', label: 'Your hours', key: 'availability', blurb: 'When clients can book you, and the dogs you take' },
  { href: '/walker/calendar', label: 'Calendar sync', key: 'calendar', blurb: 'Put your walks in Google, Apple or Outlook, and block your busy times' },
  { href: '/walker/board', label: 'Unassigned walks', key: 'board', blurb: 'Any walk that has no one on it yet' },
  { href: '/walker/profile', label: 'Profile', key: 'profile', blurb: 'What clients see about you' },
  { href: '/admin', label: 'Admin console', key: 'admin', blurb: 'Clients, bookings, money and the website' },
  { href: '/walker/settings/privacy', label: 'Privacy and your data', key: 'privacy', blurb: 'Download your data' },
] as const

export type WalkerTabKey = (typeof WALKER_TABS)[number]['key'] | (typeof OWNER_TABS)[number]['key']
export type WalkerMoreKey = (typeof WALKER_MORE)[number]['key'] | (typeof OWNER_MORE)[number]['key']

export const tabsFor = (owner: boolean): readonly NavItem[] => (owner ? OWNER_TABS : WALKER_TABS)
export const moreFor = (owner: boolean): readonly NavItem[] => (owner ? OWNER_MORE : WALKER_MORE)

/** The tab a path belongs to; everything else lights up More on phones. */
export function walkerTabFor(path: string, owner = false): WalkerTabKey {
  if (path === '/walker' || path === '/walker/') return 'today'
  for (const t of tabsFor(owner)) if (t.key !== 'today' && t.key !== 'more' && path.startsWith(t.href)) return t.key as WalkerTabKey
  return 'more'
}

/** The More item a path belongs to, for the desktop rail. */
export function walkerMoreFor(path: string, owner = false): WalkerMoreKey | null {
  return (moreFor(owner).find((m) => path.startsWith(m.href))?.key as WalkerMoreKey | undefined) ?? null
}
