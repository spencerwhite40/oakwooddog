import type { HTMLAttributes, ReactNode } from 'react'
import { cx, focusRing, stateTransition } from '../lib/styles'
import { Skeleton, SkeletonText } from './Skeleton'

export type CardVariant = 'flat' | 'floating'

export interface CardProps extends HTMLAttributes<HTMLElement> {
  /** flat has a 1 px border; floating has the one shadow and sits over content. */
  variant?: CardVariant
  as?: 'div' | 'article' | 'section' | 'li'
  /** Padding from the spacing scale. */
  padding?: 'none' | 'md' | 'lg'
  children?: ReactNode
}

export const cardClasses = (variant: CardVariant = 'flat') =>
  cx('rounded-card bg-surface text-primary', variant === 'floating' ? 'shadow-float' : 'border border-default')

export function Card({ variant = 'flat', as: As = 'div', padding = 'md', className, children, ...rest }: CardProps) {
  return (
    <As className={cx(cardClasses(variant), padding === 'md' ? 'p-md' : padding === 'lg' ? 'p-lg' : undefined, className)} {...rest}>
      {children}
    </As>
  )
}

export interface PhotoCardProps {
  /** Photo URL. Real dogs and walkers only (design system, Photography). */
  src?: string
  /** Required: names the dog or walker in the photo. */
  alt: string
  title: ReactNode
  /** One line under the title: time, neighborhood, pay. */
  meta?: ReactNode
  /** Status badge or chips shown over the body. */
  badge?: ReactNode
  children?: ReactNode
  /** Makes the whole card a link. */
  href?: string
  /** Makes the whole card a button. */
  onPress?: () => void
  loading?: boolean
  /** The walker, shift or time is no longer free. Says why in words. */
  unavailable?: boolean
  unavailableText?: string
  variant?: CardVariant
  className?: string
}

/** Walker, dog or walk summary led by a 4:3 photo. */
export function PhotoCard({
  src,
  alt,
  title,
  meta,
  badge,
  children,
  href,
  onPress,
  loading = false,
  unavailable = false,
  unavailableText = 'No longer available',
  variant = 'flat',
  className,
}: PhotoCardProps) {
  if (loading) {
    return (
      <div aria-busy="true" className={cx(cardClasses(variant), 'overflow-hidden', className)}>
        <Skeleton className="aspect-photo w-full rounded-none" />
        <div className="flex flex-col gap-sm p-md">
          <Skeleton shape="text" className="w-2/3" />
          <SkeletonText lines={2} />
        </div>
        <span className="sr-only">Loading</span>
      </div>
    )
  }
  const interactive = !unavailable && (href !== undefined || onPress !== undefined)
  const body = (
    <>
      <div className="relative">
        {src ? (
          <img src={src} alt={alt} loading="lazy" className={cx('aspect-photo w-full bg-accent-tint object-cover text-transparent', unavailable && 'opacity-50')} />
        ) : (
          <div role="img" aria-label={alt} className="aspect-photo w-full bg-accent-tint" />
        )}
        {badge ? <div className="absolute left-sm top-sm">{badge}</div> : null}
      </div>
      <div className="flex flex-col gap-xs p-md text-left">
        <span className="text-heading text-primary">{title}</span>
        {meta ? <span className="text-small text-secondary">{meta}</span> : null}
        {unavailable ? <span className="text-small font-bold text-secondary">{unavailableText}</span> : null}
        {children}
      </div>
    </>
  )
  const shell = cx(
    cardClasses(variant),
    'flex w-full flex-col overflow-hidden',
    interactive && cx('cursor-pointer hover:shadow-float active:bg-page data-pressed:bg-page', stateTransition, focusRing),
    unavailable && 'bg-page',
    className,
  )
  if (interactive && href !== undefined) {
    return (
      <a href={href} className={shell}>
        {body}
      </a>
    )
  }
  if (interactive && onPress) {
    return (
      <button type="button" onClick={onPress} className={shell}>
        {body}
      </button>
    )
  }
  return (
    <article className={shell} aria-disabled={unavailable || undefined}>
      {body}
    </article>
  )
}
