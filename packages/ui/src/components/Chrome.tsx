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

/** The crest: a fine double gold ring around a paw whose main pad is the handle loop of a lead, the strap
 * running down to its clasp. Gold on any ground; never recolored or stretched. */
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
      <circle cx="24" cy="24" r="23.2" className="fill-none stroke-accent" strokeWidth="1.1" />
      <circle cx="24" cy="24" r="20.8" className="fill-none stroke-accent" strokeWidth="0.45" />
      <g transform="translate(24 24) scale(0.86) translate(-24 -26.4)">
        <ellipse
          cx="16.2"
          cy="19.2"
          rx="2.05"
          ry="2.75"
          transform="rotate(-22 16.2 19.2)"
          className="fill-accent"
        />
        <ellipse
          cx="20.5"
          cy="15.2"
          rx="2.1"
          ry="2.9"
          transform="rotate(-7 20.5 15.2)"
          className="fill-accent"
        />
        <ellipse
          cx="27.5"
          cy="15.2"
          rx="2.1"
          ry="2.9"
          transform="rotate(7 27.5 15.2)"
          className="fill-accent"
        />
        <ellipse
          cx="31.8"
          cy="19.2"
          rx="2.05"
          ry="2.75"
          transform="rotate(22 31.8 19.2)"
          className="fill-accent"
        />
        <path
          className="fill-none stroke-accent"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2.0"
          d="M22.5 31.7 C19.2 31.7 15.8 31.4 15.2 29.1 C14.6 26.8 16.6 24.2 18.9 22.6 C20.6 21.4 22.3 20.8 24 20.8 C25.7 20.8 27.4 21.4 29.1 22.6 C31.4 24.2 33.4 26.8 32.8 29.1 C32.2 31.4 28.8 31.7 25.5 31.7"
        />
        <rect x="22.2" y="30.8" width="3.6" height="2.5" rx="0.6" className="fill-accent" />
        <path
          className="fill-none stroke-accent"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.9"
          d="M24 33.3 L24 36.5"
        />
        <circle cx="24" cy="37.6" r="1.05" className="fill-none stroke-accent" strokeWidth="0.9" />
        <path
          className="fill-none stroke-accent"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.15"
          d="M24 38.65 L24 39.5 M22.95 39.5 L25.05 39.5 L25.05 41.0 C25.05 42.2 22.95 42.2 22.95 41.0 L22.95 40.2"
        />
      </g>
    </svg>
  )
}

/** 1 px gold line under the header and above the footer; 2 px on hero bands. The one structural use of gold. */
export function GoldRule({ hero = false, className }: { hero?: boolean; className?: string }) {
  return (
    <hr
      aria-hidden="true"
      className={cx('m-0 w-full border-0 border-t border-accent', hero && 'border-t-2', className)}
    />
  )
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
    <a
      href={href}
      aria-label={name}
      className={cx(
        'inline-flex min-h-tap items-center gap-sm rounded-control text-inverse',
        focusRingInverse,
      )}
    >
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
export function TopBar({
  brand,
  nav,
  actions,
  mobileMenu,
  scrolled = false,
  mainId = 'main',
  className,
}: TopBarProps) {
  return (
    <header
      className={cx(
        'sticky top-0 z-40 bg-inverse text-inverse',
        scrolled && 'shadow-float',
        className,
      )}
      data-scrolled={scrolled || undefined}
    >
      <a
        href={`#${mainId}`}
        className={cx(
          'sr-only focus:not-sr-only focus:absolute focus:left-sm focus:top-sm focus:z-50 focus:rounded-control focus:bg-surface focus:p-sm focus:text-primary',
          focusRing,
        )}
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
              className={cx(
                'flex size-tap min-h-tap cursor-pointer list-none items-center justify-center rounded-control text-inverse [&::-webkit-details-marker]:hidden',
                focusRingInverse,
              )}
            >
              <svg
                viewBox="0 0 24 24"
                className="size-icon-bar group-open:hidden"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
              <svg
                viewBox="0 0 24 24"
                className="hidden size-icon-bar group-open:block"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </summary>
            <nav
              aria-label="Menu"
              className="absolute inset-x-0 top-full z-40 flex max-h-[calc(100dvh-4.5rem)] flex-col gap-xs overflow-y-auto border-t border-accent bg-inverse px-md pb-lg pt-sm shadow-float"
            >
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
export function TopBarLink({
  href,
  children,
  current = false,
  className,
}: {
  href: string
  children: ReactNode
  current?: boolean
  className?: string
}) {
  return (
    <a
      href={href}
      aria-current={current ? 'page' : undefined}
      className={cx(
        'inline-flex min-h-tap items-center rounded-control px-sm text-button uppercase text-inverse hover:underline underline-offset-8 decoration-accent',
        current && 'underline',
        focusRingInverse,
        className,
      )}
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
  if (items.length > BOTTOM_NAV_MAX)
    throw new Error(`BottomNav takes at most ${BOTTOM_NAV_MAX} items (G-02)`)
  return (
    <nav
      aria-label={label}
      className={cx(
        'fixed inset-x-0 bottom-0 z-40 border-t border-default bg-surface md:hidden',
        className,
      )}
    >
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
              <span
                className={cx(
                  'inline-flex items-center justify-center rounded-full px-sm',
                  it.current && 'bg-accent-tint',
                )}
              >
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
        {children ? (
          <div className="grid grid-cols-2 gap-x-md gap-y-lg lg:grid-cols-4">{children}</div>
        ) : null}
        {legal ? <div className="text-small text-inverse">{legal}</div> : null}
      </div>
    </footer>
  )
}

/** A column of footer links. */
export function FooterColumn({
  title,
  links,
}: {
  title: string
  links: { href: string; label: string }[]
}) {
  return (
    <div className="flex flex-col gap-xs">
      <h2 className="text-label uppercase text-inverse">{title}</h2>
      <ul className="flex flex-col">
        {links.map((l) => (
          <li key={l.href}>
            <a
              href={l.href}
              className={cx(
                'inline-flex min-h-tap items-center rounded-control text-body text-inverse underline-offset-4 hover:underline',
                focusRingInverse,
              )}
            >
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
export function MapFrame({
  state,
  label,
  updatedText,
  children,
  fit = 'photo',
  className,
}: MapFrameProps) {
  return (
    <section
      aria-label={label}
      aria-busy={state === 'loading' || undefined}
      data-state={state}
      className={cx(
        'relative w-full overflow-hidden rounded-card border border-default bg-page',
        fit === 'photo' ? 'aspect-photo' : 'h-full',
        className,
      )}
    >
      {state === 'loading' ? (
        <>
          <Skeleton className="absolute inset-0 rounded-none" />
          <span className="sr-only">Loading map</span>
        </>
      ) : (
        (children ?? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-sm text-secondary">
            <Icon icon={MapIcon} size="bar" />
            <span className="text-small">Map</span>
          </div>
        ))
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
          {state === 'offline' && updatedText ? (
            <span className="rounded-full bg-surface px-sm py-xs text-caption text-primary">
              {updatedText}
            </span>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
