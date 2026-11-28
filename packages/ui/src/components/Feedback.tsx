'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { cx } from '../lib/styles'
import { toneIcon } from './Badge'
import { Icon } from './Icon'
import { IconButton } from './IconButton'

export type MessageTone = 'info' | 'success' | 'warning' | 'error'

const toneBox: Record<MessageTone, string> = {
  info: 'bg-accent-tint',
  success: 'bg-success-tint',
  warning: 'bg-warning-tint',
  error: 'bg-danger-tint',
}
const toneIconColor: Record<MessageTone, string> = {
  info: 'text-primary',
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-danger',
}
/** Spoken before the message so the tone is never color alone. */
export const toneWord: Record<MessageTone, string> = {
  info: 'Note',
  success: 'Done',
  warning: 'Heads up',
  error: 'Problem',
}

export interface BannerProps {
  tone?: MessageTone
  title?: ReactNode
  children?: ReactNode
  /** An action such as a Retry button (every error offers the next step). */
  action?: ReactNode
  /** Only info banners can be dismissed (G-16). Ignored for other tones. */
  onDismiss?: () => void
  className?: string
}

/** Persistent message at the top of a page or section: weather holds, incidents, payment issues, errors. */
export function Banner({ tone = 'info', title, children, action, onDismiss, className }: BannerProps) {
  const urgent = tone === 'error' || tone === 'warning'
  return (
    <div
      role={urgent ? 'alert' : 'status'}
      className={cx('flex items-start gap-sm rounded-card p-md text-primary', toneBox[tone], className)}
    >
      <span className={cx('pt-xs', toneIconColor[tone])}>
        <Icon icon={toneIcon[tone]} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-xs">
        <p className="text-body">
          <span className="font-bold">{title ?? toneWord[tone]}</span>
          {title ? <span className="sr-only"> ({toneWord[tone]})</span> : null}
        </p>
        {children ? <div className="text-body">{children}</div> : null}
        {action ? <div className="pt-xs">{action}</div> : null}
      </div>
      {tone === 'info' && onDismiss ? <IconButton icon={X} label="Dismiss" onClick={onDismiss} /> : null}
    </div>
  )
}

/** The catalog's Toast and Banner share tones; Alert is the common name for a Banner. */
export const Alert = Banner

export interface ToastProps {
  tone?: MessageTone
  children: ReactNode
  action?: ReactNode
  onDismiss?: () => void
  className?: string
}

/** Transient confirmation. Use inside a ToastRegion (or ToastProvider) so it is announced. */
export function Toast({ tone = 'info', children, action, onDismiss, className }: ToastProps) {
  return (
    <div className={cx('pointer-events-auto flex w-full items-center gap-sm rounded-card bg-inverse p-md text-inverse shadow-float', className)}>
      <span className={tone === 'info' ? 'text-inverse' : 'text-accent'}>
        <Icon icon={toneIcon[tone]} />
      </span>
      <p className="min-w-0 flex-1 text-body">
        <span className="sr-only">{toneWord[tone]}: </span>
        {children}
      </p>
      {action}
      {onDismiss ? <IconButton icon={X} label="Dismiss" tone="inverse" onClick={onDismiss} /> : null}
    </div>
  )
}

/** Live region where toasts appear: bottom of the screen, above the thumb zone. */
export function ToastRegion({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <div
      aria-live="polite"
      aria-relevant="additions"
      className={cx('pointer-events-none fixed inset-x-0 bottom-0 z-50 mx-auto flex max-w-prose flex-col gap-sm p-md', className)}
    >
      {children}
    </div>
  )
}

interface ToastItem {
  id: number
  tone: MessageTone
  message: ReactNode
}

interface ToastApi {
  show: (message: ReactNode, tone?: MessageTone) => number
  dismiss: (id: number) => void
}

const ToastContext = createContext<ToastApi | null>(null)

/** Toasts stay 5 seconds (not specified by the design system; WP-0.8 choice). */
export const TOAST_MS = 5000

export function ToastProvider({ children, duration = TOAST_MS }: { children?: ReactNode; duration?: number }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const next = useRef(1)
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  const dismiss = useCallback((id: number) => {
    setItems((xs) => xs.filter((x) => x.id !== id))
    const t = timers.current.get(id)
    if (t) clearTimeout(t)
    timers.current.delete(id)
  }, [])
  const show = useCallback(
    (message: ReactNode, tone: MessageTone = 'info') => {
      const id = next.current++
      setItems((xs) => [...xs, { id, tone, message }])
      if (duration > 0) timers.current.set(id, setTimeout(() => dismiss(id), duration))
      return id
    },
    [dismiss, duration],
  )
  useEffect(() => {
    const t = timers.current
    return () => t.forEach((x) => clearTimeout(x))
  }, [])
  const api = useMemo(() => ({ show, dismiss }), [show, dismiss])
  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastRegion>
        {items.map((t) => (
          <Toast key={t.id} tone={t.tone} onDismiss={() => dismiss(t.id)}>
            {t.message}
          </Toast>
        ))}
      </ToastRegion>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext)
  if (!api) throw new Error('useToast needs a ToastProvider above it')
  return api
}
