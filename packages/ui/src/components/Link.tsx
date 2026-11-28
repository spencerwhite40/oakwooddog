import { forwardRef, type AnchorHTMLAttributes } from 'react'
import { ExternalLink } from 'lucide-react'
import { cx, focusRing, focusRingInverse } from '../lib/styles'
import { Icon } from './Icon'

export type LinkTone = 'default' | 'inverse' | 'subtle'

export interface LinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string
  tone?: LinkTone
  /** Opens in a new tab with rel=noopener and says so to screen readers. */
  external?: boolean
}

/** Class string for framework links (for example next/link) that need the same look. */
export const linkClasses = (tone: LinkTone = 'default') =>
  cx(
    'inline-flex items-center gap-xs rounded-control underline underline-offset-4 decoration-1 hover:decoration-2',
    tone === 'inverse' ? cx('text-inverse', focusRingInverse) : cx(tone === 'subtle' ? 'text-secondary' : 'text-primary', focusRing),
  )

export const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(
  { tone = 'default', external = false, className, children, target, rel, ...rest },
  ref,
) {
  return (
    <a
      ref={ref}
      className={cx(linkClasses(tone), className)}
      target={external ? '_blank' : target}
      rel={external ? 'noopener noreferrer' : rel}
      {...rest}
    >
      {children}
      {external && (
        <>
          <Icon icon={ExternalLink} />
          <span className="sr-only">(opens in a new tab)</span>
        </>
      )}
    </a>
  )
})
