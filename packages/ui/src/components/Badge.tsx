import type { ButtonHTMLAttributes, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import {
  Ban,
  CalendarCheck,
  Car,
  CircleCheck,
  CirclePause,
  Footprints,
  Info,
  OctagonExclamationPoint,
  RefreshCw,
  TriangleExclamationPoint,
  UserCheck,
} from 'lucide-react'
import { cx, focusRing, stateTransition } from '../lib/styles'
import { Icon } from './Icon'

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'inverse'

const tones: Record<BadgeTone, { box: string; icon: string }> = {
  neutral: { box: 'bg-page border border-default text-primary', icon: 'text-primary' },
  accent: { box: 'bg-accent-tint text-primary', icon: 'text-primary' },
  success: { box: 'bg-success-tint text-primary', icon: 'text-success' },
  warning: { box: 'bg-warning-tint text-primary', icon: 'text-warning' },
  danger: { box: 'bg-danger-tint text-primary', icon: 'text-danger' },
  inverse: { box: 'bg-inverse text-inverse', icon: 'text-accent' },
}

export interface BadgeProps {
  tone?: BadgeTone
  icon?: LucideIcon
  children: ReactNode
  className?: string
}

/** Small engraved-style tag. Text stays ink; color lives in the background and the icon. */
export function Badge({ tone = 'neutral', icon, children, className }: BadgeProps) {
  const t = tones[tone]
  return (
    <span className={cx('inline-flex items-center gap-xs rounded-control px-sm py-xs text-caption uppercase tracking-wider whitespace-nowrap', t.box, className)}>
      {icon ? (
        <span className={t.icon}>
          <Icon icon={icon} />
        </span>
      ) : null}
      {children}
    </span>
  )
}

export type WalkStatus = 'booked' | 'assigned' | 'on-the-way' | 'walking' | 'done' | 'canceled' | 'hold' | 'problem' | 'syncing'

/** Default words for each status; screens may pass copy-deck text as `label`. */
export const statusMeta: Record<WalkStatus, { label: string; tone: BadgeTone; icon: LucideIcon }> = {
  booked: { label: 'Booked', tone: 'neutral', icon: CalendarCheck },
  assigned: { label: 'Walker assigned', tone: 'accent', icon: UserCheck },
  'on-the-way': { label: 'On the way', tone: 'accent', icon: Car },
  walking: { label: 'Walking', tone: 'success', icon: Footprints },
  done: { label: 'Done', tone: 'success', icon: CircleCheck },
  canceled: { label: 'Canceled', tone: 'neutral', icon: Ban },
  hold: { label: 'On hold', tone: 'warning', icon: CirclePause },
  problem: { label: 'Problem', tone: 'danger', icon: OctagonExclamationPoint },
  syncing: { label: 'Syncing', tone: 'neutral', icon: RefreshCw },
}

export interface StatusBadgeProps {
  status: WalkStatus
  /** Override the word, keeping the icon and color. */
  label?: string
  className?: string
}

/** Walk and shift state with an icon and a word, never color alone. */
export function StatusBadge({ status, label, className }: StatusBadgeProps) {
  const m = statusMeta[status]
  return (
    <Badge tone={m.tone} icon={m.icon} className={className}>
      <span>{label ?? m.label}</span>
    </Badge>
  )
}

export const toneIcon: Record<'info' | 'success' | 'warning' | 'error', LucideIcon> = {
  info: Info,
  success: CircleCheck,
  warning: TriangleExclamationPoint,
  error: OctagonExclamationPoint,
}

export interface ChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'type' | 'children' | 'onToggle'> {
  children: ReactNode
  /** Selected (on). Exposed as aria-pressed. */
  selected?: boolean
  onToggle?: (selected: boolean) => void
  disabled?: boolean
  icon?: LucideIcon
  className?: string
}

/** Filter or selected option. A toggle button: the check mark shows on, not color alone. */
export function Chip({ children, selected = false, onToggle, disabled, icon, className, ...rest }: ChipProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={() => onToggle?.(!selected)}
      className={cx(
        'inline-flex min-h-tap items-center gap-xs rounded-control border px-md text-small font-bold',
        stateTransition,
        focusRing,
        selected ? 'border-primary border-2 bg-accent-tint text-primary' : 'border-control bg-surface text-primary hover:bg-page',
        'disabled:cursor-not-allowed disabled:border-default disabled:bg-page disabled:text-secondary',
        className,
      )}
      {...rest}
    >
      {selected ? <Icon icon={CircleCheck} /> : icon ? <Icon icon={icon} /> : null}
      {children}
    </button>
  )
}
