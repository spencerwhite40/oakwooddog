import type { ReactNode } from 'react'
import type { Config } from '@opc/config'
import { Footer, FooterColumn, TopBar, TopBarLink, buttonClasses, cx } from '@opc/ui'
import type { Session } from '@/lib/auth'
import { homeFor } from '@/lib/auth'

/** Marketing pages, in the order the footer lists them (wireframe skeleton, Marketing site). */
export const PUBLIC_PAGES = [
  { href: '/', label: 'Home' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/how-it-works', label: 'How it works' },
  { href: '/how-we-choose-walkers', label: 'How we choose walkers' },
  { href: '/what-to-expect', label: 'What to expect' },
  { href: '/service-area', label: 'Service area' },
  { href: '/safety', label: 'Safety' },
  { href: '/faq', label: 'FAQ' },
  { href: '/work-with-us', label: 'Become a walker' },
  { href: '/about', label: 'About' },
  { href: '/contact', label: 'Contact' },
  { href: '/rates', label: 'Rate sheet and terms' },
  { href: '/meet', label: 'Free meet and greet' },
  { href: '/terms', label: 'Terms' },
  { href: '/privacy', label: 'Privacy' },
  { href: '/cancellation', label: 'Cancellation policy' },
  { href: '/walker-terms', label: 'Walker terms' },
] as const

/** G-01: the top bar on every marketing page. */
export function SiteTopBar({ session, current }: { session: Session | null; current?: string }) {
  const nav = [
    { href: '/pricing', label: 'Pricing' },
    { href: '/how-we-choose-walkers', label: 'How we choose walkers' },
    { href: '/safety', label: 'Safety' },
  ]
  return (
    <TopBar
      nav={nav.map((n) => (
        <TopBarLink key={n.href} href={n.href} current={current === n.href}>
          {n.label}
        </TopBarLink>
      ))}
      actions={
        session ? (
          <a href={homeFor(session.role)} className={cx(buttonClasses('secondary'), 'whitespace-nowrap')}>
            {session.role === 'owner' ? 'Book a walk' : 'Open the app'}
          </a>
        ) : (
          <>
            <TopBarLink href="/signin">Sign in</TopBarLink>
            <a href="/meet" className={cx(buttonClasses('secondary'), 'whitespace-nowrap')}>
              Free meet and greet
            </a>
          </>
        )
      }
    />
  )
}

/** Footer on every marketing page: every M page, contact, the service-area line, Terms, Privacy. */
export function SiteFooter({ cfg }: { cfg: Config }) {
  const col = (from: number, to: number) => PUBLIC_PAGES.slice(from, to).map((p) => ({ href: p.href, label: p.label }))
  return (
    <Footer
      legal={
        <>
          <p>
            Serving Oakwood, Ohio and up to {cfg.surcharges.serviceAreaMiles} miles beyond. Contact us through the{' '}
            <a className="underline underline-offset-4" href="/contact">
              contact form
            </a>
            .
          </p>
          <p>Oakwood Pet Care is not affiliated with the City of Oakwood.</p>
        </>
      }
    >
      <FooterColumn title="Services" links={col(0, 5)} />
      <FooterColumn title="Trust" links={col(5, 9)} />
      <FooterColumn title="Company" links={col(9, 13)} />
      <FooterColumn title="Policies" links={col(13, 17)} />
    </Footer>
  )
}

/** A page section with the content width. */
export function Section({ children, className, tone = 'page', id, label }: { children: ReactNode; className?: string; tone?: 'page' | 'surface' | 'tint'; id?: string; label?: string }) {
  return (
    <section
      id={id}
      aria-label={label}
      className={cx(tone === 'surface' && 'bg-surface', tone === 'tint' && 'bg-accent-tint', 'px-md py-xl', className)}
    >
      <div className="mx-auto flex max-w-content flex-col gap-lg">{children}</div>
    </section>
  )
}

export function PageTitle({ title, lead }: { title: string; lead?: ReactNode }) {
  return (
    <div className="flex flex-col gap-sm">
      <h1 className="font-serif text-title md:text-display">{title}</h1>
      {lead ? <p className="max-w-prose text-body text-secondary">{lead}</p> : null}
    </div>
  )
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="font-serif text-title">{children}</h2>
}

/** G-18: the closing navy band. Guests get the meet and greet; signed-in owners get Book a walk. */
export function ClosingBand({ session, title = 'Meet us first. It is free.', action }: { session: Session | null; title?: string; action?: { href: string; label: string } }) {
  const a = action ?? (session?.role === 'owner' ? { href: '/app/book', label: 'Book a walk' } : { href: '/meet', label: 'Book a free meet and greet' })
  return (
    <section className="bg-inverse px-md py-2xl text-inverse">
      <div className="mx-auto flex max-w-content flex-col items-start gap-md md:flex-row md:items-center md:justify-between">
        <h2 className="font-serif text-title">{title}</h2>
        <a href={a.href} className={buttonClasses('secondary', 'lg')}>
          {a.label}
        </a>
      </div>
    </section>
  )
}
