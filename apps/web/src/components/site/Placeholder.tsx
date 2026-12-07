import type { ReactNode } from 'react'
import { cx } from '@opc/ui'

/** A 4:3 photo block until real photos are supplied (I2, design system Photography). No stock photos. */
export function PhotoPlaceholder({ label, className }: { label: string; className?: string }) {
  // In production a block with no photo in it is only a blank box; show nothing until a real photo replaces it.
  if (process.env.NODE_ENV === 'production') return null
  return (
    <div
      role="img"
      aria-label={`${label} (placeholder until real photos are supplied)`}
      className={cx('aspect-photo w-full rounded-card bg-accent-tint', className)}
    />
  )
}

/**
 * A slot for content only the owner can supply (docs/funnel.md). Outside production it shows a dashed,
 * clearly labeled box so nobody mistakes it for real proof; in production an empty slot renders nothing.
 */
export function ContentSlot({ id, title, children, inverse = false }: { id: string; title: string; children: ReactNode; inverse?: boolean }) {
  if (process.env.NODE_ENV === 'production') return null
  return (
    <div
      data-placeholder={id}
      className={cx('flex flex-col gap-xs rounded-card border border-dashed p-lg', inverse ? 'border-accent text-inverse' : 'border-control bg-surface text-secondary')}
    >
      <p className="text-label">
        Placeholder {id}: {title}
      </p>
      <div className="text-small">{children}</div>
    </div>
  )
}
