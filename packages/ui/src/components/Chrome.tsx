import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Map as MapIcon, Radio, WifiOff } from 'lucide-react'
import { cx, focusRing, focusRingInverse, stateTransition } from '../lib/styles'
import { Badge } from './Badge'
import { Icon } from './Icon'
import { Skeleton } from './Skeleton'

export interface MonogramProps {
  /** bar is 40 px for the top bar; min is the smallest allowed, 24 px. */
  size?: 'min' | 'bar' | 'lg'
  /** Leave empty when the brand name is next to it. */
  label?: string
  className?: string
}

const monogramSize = { min: 'size-monogram-min', bar: 'size-xl', lg: 'size-2xl' } as const

/** A fine double gold ring around a gold paw (pad and four toes), like an engraved crest. Never recolored or stretched. */
export function Monogram({ size = 'bar', label, className }: MonogramProps) {
  return (
    <svg
      viewBox="0 0 48 48"
      className={cx('shrink-0', monogramSize[size], className)}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <circle cx="24" cy="24" r="23" className="fill-none stroke-accent" strokeWidth="1.5" />
      <circle cx="24" cy="24" r="19.5" className="fill-none stroke-accent" strokeWidth="0.75" />
      <g className="fill-accent" transform="translate(24 24) scale(0.62) translate(-24 -24)">
        <ellipse cx="24" cy="30" rx="8.5" ry="7" />
        <ellipse cx="13.5" cy="20" rx="3.4" ry="4.4" transform="rotate(-20 13.5 20)" />
        <ellipse cx="20" cy="13.5" rx="3.4" ry="4.6" transform="rotate(-6 20 13.5)" />
        <ellipse cx="28" cy="13.5" rx="3.4" ry="4.6" transform="rotate(6 28 13.5)" />
        <ellipse cx="34.5" cy="20" rx="3.4" ry="4.4" transform="rotate(20 34.5 20)" />
      </g>
    </svg>
  )
}

/** 1 px gold line under the header and above the footer; 2 px on hero bands. The one structural use of gold. */
export function GoldRule({ hero = false, className }: { hero?: boolean; className?: string }) {
  return <hr aria-hidden="true" className={cx('m-0 w-full border-0 border-t border-accent', hero && 'border-t-2', className)} />
}

/** "OAKWOOD" in widely tracked serif capitals over a small gold "Pet Care" label; any other name sets in the serif. */
function BrandWordmark({ name }: { name: string }) {
  const m = /^(.*?)\s+(Pet Care)$/.exec(name)
  if (!m) return <span className="font-serif text-heading">{name}</span>
  return (
    <span className="flex flex-col items-start gap-xs leading-none">
      <span className="font-serif text-heading font-normal uppercase tracking-widest">{m[1]}</span>
      <span className="text-caption uppercase tracking-widest text-accent">{m[2]}</span>
    </span>
  )
}

export interface BrandProps {
  href?: string
  name?: string
}

export function Brand({ href = '/', name = 'Oakwood Pet Care' }: BrandProps) {
  return (
    <a href={href} aria-label={name} className={cx('inline-flex min-h-tap items-center gap-sm rounded-control text-inverse', focusRingInverse)}>
      <Monogram />
      <BrandWordmark name={name} />
    </a>
  )
}

export interface TopBarProps {
  /** Defaults to the monogram and the name, linking home. */
  brand?: ReactNode
  /** Primary links (hidden below 768 px; put them in a menu there). */
  nav?: ReactNode
  /** Right side: the guest's navy button, the bell, the credit chip, account. */
  actions?: ReactNode
  /** Phones: the content of the Menu panel (links and the main button). Without it there is no menu. */
  mobileMenu?: ReactNode
  /** The page has scrolled under the bar: adds the float shadow. */
  scrolled?: boolean
  /** Id of the main content, for the skip link. */
  mainId?: string
  className?: string
}

/** Sticky navy top bar with the gold rule under it (G-01 shell). */
export function TopBar({ brand, nav, actions, mobileMenu, scrolled = false, mainId = 'main', className }: TopBarProps) {
  return (
    <header className={cx('sticky top-0 z-40 bg-inverse text-inverse', scrolled && 'shadow-float', className)} data-scrolled={scrolled || undefined}>
      <a
        href={`#${mainId}`}
        className={cx('sr-only focus:not-sr-only focus:absolute focus:left-sm focus:top-sm focus:z-50 focus:rounded-control focus:bg-surface focus:p-sm focus:text-primary', focusRing)}
      >
        Skip to content
      </a>
      <div className="relative mx-auto flex max-w-content items-center gap-sm px-md py-sm md:gap-md">
        {brand ?? <Brand />}
        {nav ? (
          <nav aria-label="Main" className="hidden flex-1 items-center gap-md md:flex">
            {nav}
          </nav>
        ) : (
          <span className="flex-1" />
        )}
        {actions ? <div className="flex items-center gap-sm">{actions}</div> : null}
        {mobileMenu ? (
          <details className="group md:hidden">
            <summary
              aria-label="Menu"
              className={cx('flex size-tap min-h-tap cursor-pointer list-none items-center justify-center rounded-control text-inverse [&::-webkit-details-marker]:hidden', focusRingInverse)}
            >
              <svg viewBox="0 0 24 24" className="size-icon-bar group-open:hidden" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
              <svg viewBox="0 0 24 24" className="hidden size-icon-bar group-open:block" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </summary>
            <nav aria-label="Menu" className="absolute inset-x-0 top-full z-40 flex max-h-[calc(100dvh-4.5rem)] flex-col gap-xs overflow-y-auto border-t border-accent bg-inverse px-md pb-lg pt-sm shadow-float">
              {mobileMenu}
            </nav>
          </details>
        ) : null}
      </div>
      <GoldRule />
    </header>
  )
}

/** Link styled for the navy top bar. */
export function TopBarLink({ href, children, current = false, className }: { href: string; children: ReactNode; current?: boolean; className?: string }) {
  return (
    <a
      href={href}
      aria-current={current ? 'page' : undefined}
      className={cx('inline-flex min-h-tap items-center rounded-control px-sm text-button uppercase text-inverse hover:underline underline-offset-8 decoration-accent', current && 'underline', focusRingInverse, className)}
    >
      {children}
    </a>
  )
}

export interface BottomNavItem {
  href: string
  label: string
  icon: LucideIcon
  current?: boolean
  /** Unread or pending count; 0 hides it. */
  badge?: number
}

export interface BottomNavProps {
  /** Five items at most (G-02). */
  items: BottomNavItem[]
  label?: string
  className?: string
}

export const BOTTOM_NAV_MAX = 5

/** Phone app chrome at the bottom: icon and word for every item, the current one marked. */
export function BottomNav({ items, label = 'Main', className }: BottomNavProps) {
  if (items.length > BOTTOM_NAV_MAX) throw new Error(`BottomNav takes at most ${BOTTOM_NAV_MAX} items (G-02)`)
  return (
    <nav aria-label={label} className={cx('fixed inset-x-0 bottom-0 z-40 border-t border-default bg-surface md:hidden', className)}>
      <ul className="mx-auto flex max-w-content">
        {items.map((it) => (
          <li key={it.href} className="flex-1">
            <a
              href={it.href}
              aria-current={it.current ? 'page' : undefined}
              className={cx(
                'relative flex min-h-tap-lg flex-col items-center justify-center gap-xs rounded-control px-xs text-caption',
                stateTransition,
                focusRing,
                it.current ? 'font-bold text-primary' : 'text-secondary hover:text-primary',
              )}
            >
              <span className={cx('inline-flex items-center justify-center rounded-full px-sm', it.current && 'bg-accent-tint')}>
                <Icon icon={it.icon} size="bar" />
              </span>
              <span>{it.label}</span>
              {it.badge ? (
                <span className="absolute right-1/4 top-xs rounded-full bg-action-danger px-xs text-caption text-inverse">
                  {it.badge}
                  <span className="sr-only"> new</span>
                </span>
              ) : null}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}

export interface FooterProps {
  children?: ReactNode
  /** Small print at the bottom, for example the service-area line. */
  legal?: ReactNode
  className?: string
}

/** Navy footer with the gold rule above it. */
export function Footer({ children, legal, className }: FooterProps) {
  return (
    <footer className={cx('bg-inverse text-inverse', className)}>
      <GoldRule />
      <div className="mx-auto flex max-w-content flex-col gap-lg px-md py-xl">
        <div className="flex items-center gap-sm">
          <Monogram />
          <span className="font-serif text-heading font-normal">Oakwood Pet Care</span>
        </div>
        {children ? <div className="grid gap-lg sm:grid-cols-2 lg:grid-cols-4">{children}</div> : null}
        {legal ? <div className="text-small text-inverse">{legal}</div> : null}
      </div>
    </footer>
  )
}

/** A column of footer links. */
export function FooterColumn({ title, links }: { title: string; links: { href: string; label: string }[] }) {
  return (
    <div className="flex flex-col gap-xs">
      <h2 className="text-label uppercase text-inverse">{title}</h2>
      <ul className="flex flex-col">
        {links.map((l) => (
          <li key={l.href}>
            <a href={l.href} className={cx('inline-flex min-h-tap items-center rounded-control text-body text-inverse underline-offset-4 hover:underline', focusRingInverse)}>
              {l.label}
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}

export type MapState = 'loading' | 'live' | 'offline'

export interface MapFrameProps {
  state: MapState
  /** Accessible name: what the map shows, for example "Biscuit's walk route". */
  label: string
  /** Age of the last known position, for example "Updated 2 min ago" (offline). */
  updatedText?: string
  /** The map itself (added with the map provider later). Without it a placeholder shows. */
  children?: ReactNode
  /** photo is 4:3; fill takes the parent's height (the live walk's top 60%). */
  fit?: 'photo' | 'fill'
  className?: string
}

/** Container for the walk map with loading, live and offline states (G-07 shell). */
export function MapFrame({ state, label, updatedText, children, fit = 'photo', className }: MapFrameProps) {
  return (
    <section
      aria-label={label}
      aria-busy={state === 'loading' || undefined}
      data-state={state}
      className={cx('relative w-full overflow-hidden rounded-card border border-default bg-page', fit === 'photo' ? 'aspect-photo' : 'h-full', className)}
    >
      {state === 'loading' ? (
        <>
          <Skeleton className="absolute inset-0 rounded-none" />
          <span className="sr-only">Loading map</span>
        </>
      ) : (
        children ?? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-sm text-secondary">
            <Icon icon={MapIcon} size="bar" />
            <span className="text-small">Map</span>
          </div>
        )
      )}
      {state !== 'loading' ? (
        <div className="absolute left-sm top-sm flex flex-col items-start gap-xs">
          {state === 'live' ? (
            <Badge tone="success" icon={Radio}>
              Live
            </Badge>
          ) : (
            <Badge tone="warning" icon={WifiOff}>
              Offline
            </Badge>
          )}
          {state === 'offline' && updatedText ? <span className="rounded-full bg-surface px-sm py-xs text-caption text-primary">{updatedText}</span> : null}
        </div>
      ) : null}
    </section>
  )
}
