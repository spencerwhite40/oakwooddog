'use client'
import { usePathname } from 'next/navigation'
import { CalendarSync, ChartColumn, CalendarClock, Route, ClipboardList, Ellipsis, FileCheck, GraduationCap, House, Landmark, LayoutDashboard, LockKeyhole, MessageCircle, ScrollText, ShieldAlert, UserRound, Wallet } from 'lucide-react'
import { Badge, BottomNav, Icon, cx } from '@opc/ui'
import { moreFor, tabsFor, walkerMoreFor, walkerTabFor, type WalkerMoreKey, type WalkerTabKey } from './nav'

/** Icons live here, in the client wrapper, so the server layout never passes a component to a client one. */
const TAB_ICONS: Record<WalkerTabKey, typeof House> = {
  today: House,
  board: ClipboardList,
  shifts: CalendarClock,
  earnings: Wallet,
  route: Route,
  messages: MessageCircle,
  more: Ellipsis,
}
const MORE_ICONS: Record<WalkerMoreKey, typeof House> = {
  route: Route,
  calendar: CalendarSync,
  messages: MessageCircle,
  availability: CalendarClock,
  profile: UserRound,
  standing: ShieldAlert,
  training: GraduationCap,
  documents: FileCheck,
  agreement: ScrollText,
  metrics: ChartColumn,
  payout: Landmark,
  privacy: LockKeyhole,
  board: ClipboardList,
  admin: LayoutDashboard,
}

const railLink = (on: boolean) =>
  cx('flex min-h-tap items-center gap-sm rounded-control px-sm text-body hover:bg-accent-tint', on && 'bg-accent-tint font-bold')

/** Desktop rail (md and up): the four main tabs, then what sits under More. */
export function WalkerRail({ owner = false }: { owner?: boolean }) {
  const path = usePathname() ?? '/walker'
  const tab = walkerTabFor(path, owner)
  const more = walkerMoreFor(path, owner)
  return (
    <nav aria-label="Walker" className="hidden w-1/5 shrink-0 border-r border-default bg-surface p-md md:block">
      <ul className="flex flex-col gap-xs">
        {tabsFor(owner).filter((t) => t.key !== 'more').map((t) => (
          <li key={t.key}>
            <a href={t.href} aria-current={tab === t.key ? 'page' : undefined} className={railLink(tab === t.key)}>
              <Icon icon={TAB_ICONS[t.key as WalkerTabKey]} size="bar" />
              {t.label}
            </a>
          </li>
        ))}
      </ul>
      <hr className="my-md border-default" />
      <ul className="flex flex-col gap-xs">
        {moreFor(owner).map((m) => (
          <li key={m.key}>
            <a href={m.href} aria-current={more === m.key ? 'page' : undefined} className={railLink(more === m.key)}>
              <Icon icon={MORE_ICONS[m.key as WalkerMoreKey]} size="bar" />
              {m.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** Phone bottom tabs (G-02): Today, Open board, My shifts, Earnings, More (the owner: Today, My walks, Route, Messages, More). */
export function WalkerTabs({ owner = false }: { owner?: boolean }) {
  const tab = walkerTabFor(usePathname() ?? '/walker', owner)
  return (
    <BottomNav
      label="Walker"
      items={tabsFor(owner).map((t) => ({ href: t.href, label: t.label, icon: TAB_ICONS[t.key as WalkerTabKey], current: tab === t.key }))}
    />
  )
}

/** The More list (W-20) with its icons. `attention` names items with something unfinished. */
export function MoreList({ attention = [], owner = false }: { attention?: string[]; owner?: boolean }) {
  return (
    <ul className="flex flex-col rounded-card border border-default bg-surface">
      {moreFor(owner).map((m) => (
        <li key={m.key} className="border-b border-default last:border-b-0">
          <a href={m.href} className="flex min-h-tap-lg items-center gap-md px-md py-sm hover:bg-accent-tint">
            <Icon icon={MORE_ICONS[m.key as WalkerMoreKey]} size="bar" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-body font-bold">{m.label}</span>
              <span className="text-small text-secondary">{m.blurb}</span>
            </span>
            {attention.includes(m.key) ? <Badge tone="warning">To do</Badge> : null}
          </a>
        </li>
      ))}
    </ul>
  )
}
