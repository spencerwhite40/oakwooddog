import { cx } from '@opc/ui'

/** A 4:3 photo block until real photos are supplied (I2, design system Photography). No stock photos. */
export function PhotoPlaceholder({ label, className }: { label: string; className?: string }) {
  return (
    <div
      role="img"
      aria-label={`${label} (placeholder until real photos are supplied)`}
      className={cx('aspect-photo w-full rounded-card bg-accent-tint', className)}
    />
  )
}
