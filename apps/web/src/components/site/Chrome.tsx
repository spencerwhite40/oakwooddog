import type { ReactNode } from 'react'
import type { Config } from '@opc/config'
import { Footer, FooterColumn, Monogram, TopBar, TopBarLink, buttonClasses, cx } from '@opc/ui'
import type { Session } from '@/lib/auth'
import { homeFor } from '@/lib/auth'
import { areaCopy } from '@/content/area'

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
  { href: '/meet', label: 'Request an introduction' },
  { href: '/terms', label: 'Terms' },
  { href: '/privacy', label: 'Privacy' },
  { href: '/cancellation', label: 'Cancellation policy' },
  { href: '/walker-terms', label: 'Walker terms' },
] as const

/** With one person making every visit, pages about "walkers" are named for what they now say. */
const SOLO_LABELS: Record<string, string> = {
  '/how-we-choose-walkers': 'Who cares for your dog',
  '/work-with-us': 'Careers',
}
export const pageLabel = (href: string, label: string, solo: boolean) => (solo ? (SOLO_LABELS[href] ?? label) : label)

/** G-01: the top bar on every marketing page. */
export function SiteTopBar({ session, current, solo = false }: { session: Session | null; current?: string; solo?: boolean }) {
  const nav = [
    { href: '/how-it-works', label: 'How it works' },
    { href: '/pricing', label: 'Pricing' },
    solo ? { href: '/about', label: 'About' } : { href: '/how-we-choose-walkers', label: 'Walkers' },
  ]
  const menu = [
    { href: '/how-it-works', label: 'How it works' },
    { href: '/pricing', label: 'Pricing' },
    { href: '/how-we-choose-walkers', label: pageLabel('/how-we-choose-walkers', 'How we choose walkers', solo) },
    { href: '/about', label: 'About' },
    { href: '/safety', label: 'Safety' },
    { href: '/faq', label: 'Questions' },
  ]
  return (
    <TopBar
      mobileMenu={
        <>
          {menu.map((n) => (
            <TopBarLink key={n.href} href={n.href} current={current === n.href}>
              {n.label}
            </TopBarLink>
          ))}
          <a
            href={session ? homeFor(session.role) : '/meet'}
            className={cx(buttonClasses('secondary', 'md', true), 'mt-sm')}
            data-cta="menu"
          >
            {session ? (session.role === 'owner' ? 'Book a walk' : 'Open the app') : 'Request your introduction'}
          </a>
        </>
      }
      nav={nav.map((n) => (
        <TopBarLink key={n.href} href={n.href} current={current === n.href}>
          {n.label}
        </TopBarLink>
      ))}
      actions={
        session ? (
          <a href={homeFor(session.role)} className={cx(buttonClasses('secondary'), 'max-sm:hidden whitespace-nowrap')}>
            {session.role === 'owner' ? 'Book a walk' : 'Open the app'}
          </a>
        ) : (
          <>
            <TopBarLink href="/signin" className="whitespace-nowrap px-xs">Sign in</TopBarLink>
            <a href="/meet" className={cx(buttonClasses('secondary'), 'max-sm:hidden whitespace-nowrap')} data-cta="top-bar">
              Request an introduction
            </a>
          </>
        )
      }
    />
  )
}

/** Footer on every marketing page: every M page, contact, the service-area line, Terms, Privacy. */
export function SiteFooter({ cfg }: { cfg: Config }) {
  const col = (from: number, to: number) => PUBLIC_PAGES.slice(from, to).map((p) => ({ href: p.href, label: pageLabel(p.href, p.label, cfg.solo.enabled) }))
  return (
    <Footer
      legal={
        <>
          <p>
            Serving {areaCopy(cfg).where}. Contact us through the{' '}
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

/** A short gold hairline, the house mark above titles. */
export function BrassRule({ className, center = false }: { className?: string; center?: boolean }) {
  return <span aria-hidden="true" className={cx('block h-px w-xl bg-accent', center && 'mx-auto', className)} />
}

/** Small tracked uppercase line over a title. */
export function Eyebrow({ children, inverse = false }: { children: ReactNode; inverse?: boolean }) {
  return <p className={cx('text-label', inverse ? 'text-accent' : 'text-secondary')}>{children}</p>
}

/** A page section with the content width and wide vertical margins; tone sets the ground. */
export function Section({
  children,
  className,
  tone = 'page',
  id,
  label,
}: {
  children: ReactNode
  className?: string
  tone?: 'page' | 'surface' | 'tint' | 'inverse'
  id?: string
  label?: string
}) {
  return (
    <section
      id={id}
      aria-label={label}
      className={cx(
        tone === 'surface' && 'bg-surface',
        tone === 'tint' && 'bg-accent-tint',
        tone === 'inverse' && 'bg-inverse text-inverse',
        'px-md py-2xl md:py-3xl',
        className,
      )}
    >
      <div className="mx-auto flex max-w-content flex-col gap-xl">{children}</div>
    </section>
  )
}

export function PageTitle({ title, lead, eyebrow }: { title: string; lead?: ReactNode; eyebrow?: string }) {
  return (
    <div className="flex max-w-prose flex-col gap-lg">
      {eyebrow ? <Eyebrow>{eyebrow}</Eyebrow> : null}
      <h1 className="font-serif text-title md:text-display">{title}</h1>
      <BrassRule />
      {lead ? <p className="text-body text-secondary">{lead}</p> : null}
    </div>
  )
}

export function SectionTitle({ children, eyebrow, inverse = false, lead }: { children: ReactNode; eyebrow?: string; inverse?: boolean; lead?: ReactNode }) {
  return (
    <div className="flex max-w-prose flex-col gap-md">
      {eyebrow ? <Eyebrow inverse={inverse}>{eyebrow}</Eyebrow> : null}
      <h2 className="font-serif text-title">{children}</h2>
      {lead ? <p className={cx('text-body', inverse ? 'text-inverse' : 'text-secondary')}>{lead}</p> : null}
    </div>
  )
}

/** The one primary call to action, with a short reassurance under it. Ivory on navy, navy on light grounds. */
export function MeetCta({
  inverse = false,
  label = 'Request your introduction',
  note = 'Complimentary. No card needed.',
  cta,
  center = false,
}: {
  inverse?: boolean
  label?: string
  note?: string | null
  cta?: string
  center?: boolean
}) {
  return (
    <div className={cx('flex flex-col gap-sm', center ? 'items-center text-center' : 'items-start')}>
      <a href="/meet" className={buttonClasses(inverse ? 'secondary' : 'primary', 'lg')} data-cta={cta}>
        {label}
      </a>
      {note ? <p className={cx('text-small', inverse ? 'text-inverse' : 'text-secondary')}>{note}</p> : null}
    </div>
  )
}

/** G-18: the closing band. Guests get the meet and greet; signed-in owners get Book a walk. */
export function ClosingBand({
  session,
  title = 'Begin with an introduction.',
  lead = 'We come to your home to meet your dog before anything is booked. Complimentary, with no obligation.',
  action,
}: {
  session: Session | null
  title?: string
  lead?: string | null
  action?: { href: string; label: string }
}) {
  const owner = session?.role === 'owner'
  const a = action ?? (owner ? { href: '/app/book', label: 'Book a walk' } : null)
  return (
    <section className="bg-inverse-deep px-md py-2xl text-inverse md:py-3xl">
      <div className="mx-auto flex max-w-prose flex-col items-center gap-lg text-center">
        <Monogram size="lg" />
        <h2 className="font-serif text-title md:text-display">{title}</h2>
        {lead && !owner ? <p className="text-body">{lead}</p> : null}
        {a ? (
          <a href={a.href} className={buttonClasses('secondary', 'lg')}>
            {a.label}
          </a>
        ) : (
          <MeetCta inverse center cta="closing" />
        )}
      </div>
    </section>
  )
}
