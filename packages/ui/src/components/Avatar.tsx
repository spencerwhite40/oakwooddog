'use client'

import { useState } from 'react'
import { cx } from '../lib/styles'

export type AvatarSize = 'sm' | 'md' | 'lg'

export interface AvatarProps {
  /** Dog's or person's name: used for alt text and the initials fallback. */
  name: string
  src?: string
  size?: AvatarSize
  /** Extra alt text, for example "Biscuit, a golden retriever". Defaults to the name. */
  alt?: string
  className?: string
}

const avatarSize: Record<AvatarSize, string> = { sm: 'size-icon-bar text-caption', md: 'size-tap text-small', lg: 'size-2xl text-heading' }

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const first = parts[0]?.[0] ?? ''
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : ''
  return (first + last).toUpperCase()
}

/** Dog or person photo, 1:1 and round, with an initials fallback when there is no photo or it fails to load. */
export function Avatar({ name, src, size = 'md', alt, className }: AvatarProps) {
  const [failed, setFailed] = useState(false)
  const box = cx('inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full', avatarSize[size], className)
  if (src && !failed) {
    return <img src={src} alt={alt ?? name} onError={() => setFailed(true)} className={cx(box, 'aspect-avatar object-cover')} />
  }
  return (
    <span role="img" aria-label={alt ?? name} className={cx(box, 'bg-accent-tint font-bold text-primary')}>
      <span aria-hidden="true">{initials(name)}</span>
    </span>
  )
}
