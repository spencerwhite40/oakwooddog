'use client'
import { usePathname } from 'next/navigation'
import { CalendarPlus, CreditCard, Dog, Footprints, House, MessageCircle, UserRound } from 'lucide-react'
import { BottomNav, Icon, cx } from '@opc/ui'
import { OWNER_NAV, PHONE_NAV_KEYS, sectionFor, type OwnerNavKey } from './nav'

const ICONS: Record<OwnerNavKey, typeof House> = {
  home: House,
  book: CalendarPlus,
  walks: Footprints,
  dogs: Dog,
  messages: MessageCircle,
  billing: CreditCard,
  account: UserRound,
}

/** Desktop rail (md and up). */
export function OwnerRail() {
  const current = sectionFor(usePathname() ?? '/app')
  return (
    <nav
      aria-label="Owner"
      className="hidden w-1/5 shrink-0 border-r border-default bg-surface p-md md:block"
    >
      <ul className="flex flex-col gap-xs">
        {OWNER_NAV.map((i) => (
          <li key={i.key}>
            <a
              href={i.href}
              aria-current={current === i.key ? 'page' : undefined}
              className={cx(
                'flex min-h-tap items-center gap-sm rounded-control px-sm text-body hover:bg-accent-tint',
                current === i.key && 'bg-accent-tint font-bold',
              )}
            >
              <Icon icon={ICONS[i.key]} size="bar" />
              {i.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** Phone bottom tabs (G-02, five at most). */
export function OwnerTabs() {
  const current = sectionFor(usePathname() ?? '/app')
  const items = OWNER_NAV.filter((i) => PHONE_NAV_KEYS.includes(i.key)).map((i) => ({
    href: i.href,
    label: i.label,
    icon: ICONS[i.key],
    current: current === i.key || (i.key === 'account' && (current === 'billing' || current === 'dogs')),
  }))
  return <BottomNav items={items} label="Owner" />
}
