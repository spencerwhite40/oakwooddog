'use client'

import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cx } from '../lib/styles'
import { IconButton } from './IconButton'
import { SkeletonText } from './Skeleton'

const FOCUSABLE = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

export function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.hasAttribute('inert') && el.getAttribute('aria-hidden') !== 'true')
}

export interface DialogProps {
  open: boolean
  /** Called on Escape, the close button, and (when dismissible) a tap outside. */
  onClose: () => void
  /** Visible heading; also the dialog's accessible name. */
  title: ReactNode
  /** One line under the title; also the accessible description. */
  description?: ReactNode
  children?: ReactNode
  /** Buttons at the bottom: put the one primary action last. */
  footer?: ReactNode
  /** Body shows a skeleton and is marked busy. */
  loading?: boolean
  /** Tap on the backdrop closes. Default true; turn off for decisions that must be answered. */
  dismissible?: boolean
  /** Element to focus when opened; defaults to the first focusable element. */
  initialFocus?: RefObject<HTMLElement | null>
  /** Text of the close button for screen readers. */
  closeLabel?: string
  className?: string
}

type Placement = 'center' | 'bottom'

function DialogBase({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  loading = false,
  dismissible = true,
  initialFocus,
  closeLabel = 'Close',
  className,
  placement,
}: DialogProps & { placement: Placement }) {
  const panel = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const descId = useId()
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return
    const previous = document.activeElement as HTMLElement | null
    const root = panel.current
    const target = initialFocus?.current ?? (root ? focusableIn(root)[0] : undefined) ?? root
    target?.focus()
    const { overflow } = document.body.style
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = overflow
      if (previous && typeof previous.focus === 'function') previous.focus()
    }
  }, [open, initialFocus])

  if (!open || typeof document === 'undefined') return null

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onCloseRef.current()
      return
    }
    if (e.key !== 'Tab' || !panel.current) return
    const items = focusableIn(panel.current)
    const first = items[0]
    const last = items[items.length - 1]
    if (!first || !last) {
      e.preventDefault()
      panel.current.focus()
      return
    }
    const active = document.activeElement
    if (e.shiftKey && (active === first || active === panel.current)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && active === last) {
      e.preventDefault()
      first.focus()
    }
  }

  return createPortal(
    <div className={cx('fixed inset-0 z-50 flex', placement === 'bottom' ? 'items-end justify-center md:items-center' : 'items-center justify-center p-md')}>
      <div
        aria-hidden="true"
        data-testid="dialog-backdrop"
        className="absolute inset-0 bg-inverse-deep/60"
        onClick={() => {
          if (dismissible) onCloseRef.current()
        }}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        aria-busy={loading || undefined}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className={cx(
          'relative flex max-h-full w-full max-w-prose flex-col bg-surface text-primary shadow-float outline-none',
          placement === 'bottom' ? 'rounded-t-card md:rounded-card' : 'rounded-card',
          className,
        )}
      >
        {placement === 'bottom' ? <span aria-hidden="true" className="mx-auto mt-sm h-xs w-xl rounded-full bg-border-default md:hidden" /> : null}
        <div className="flex items-start gap-sm p-lg pb-sm">
          <div className="flex min-w-0 flex-1 flex-col gap-xs">
            <h2 id={titleId} className="font-serif text-title text-primary">
              {title}
            </h2>
            {description ? (
              <p id={descId} className="text-body text-secondary">
                {description}
              </p>
            ) : null}
          </div>
          <IconButton icon={X} label={closeLabel} onClick={() => onCloseRef.current()} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-lg pb-lg">{loading ? <SkeletonText lines={4} /> : children}</div>
        {footer ? <div className="flex flex-col-reverse gap-sm border-t border-default p-lg sm:flex-row sm:justify-end">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  )
}

/** Focused decision in the middle of the screen. Traps focus, closes on Escape, returns focus. */
export function Modal(props: DialogProps) {
  return <DialogBase {...props} placement="center" />
}

/** Same behavior as Modal, anchored to the bottom on phones (thumb first) and centered from 768 px. */
export function BottomSheet(props: DialogProps) {
  return <DialogBase {...props} placement="bottom" />
}

/** Aliases used in the work package: Dialog is the Modal, Sheet is the BottomSheet. */
export const Dialog = Modal
export const Sheet = BottomSheet
