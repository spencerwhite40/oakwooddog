import { cx } from '../lib/styles'

export interface SkeletonProps {
  /** Size and shape classes from the token scale, for example "h-md w-full" or "size-tap rounded-full". */
  className?: string
  shape?: 'rect' | 'text' | 'circle'
}

/** Placeholder in the final layout's shape. Hidden from screen readers; the container says it is loading. */
export function Skeleton({ className, shape = 'rect' }: SkeletonProps) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        'block bg-accent-tint motion-safe:animate-pulse',
        shape === 'circle' ? 'rounded-full' : shape === 'text' ? 'h-md w-full rounded-control' : 'rounded-control',
        className,
      )}
    />
  )
}

/** Lines of text-shaped skeletons; the last line is shorter, like a paragraph. */
export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <span aria-hidden="true" className={cx('flex flex-col gap-sm', className)}>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} shape="text" className={i === lines - 1 && lines > 1 ? 'w-2/3' : undefined} />
      ))}
    </span>
  )
}
