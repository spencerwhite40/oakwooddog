import { formatCents, formatClock, formatDayTime, formatRate, formatShortDate } from '@opc/core'

/** Money with formatCents and times in Oakwood's time zone (America/New_York), everywhere. */
export const money = (c: number | null | undefined) => (c == null ? 'Not set' : formatCents(c))
export const rate = (c: number | null | undefined) => (c == null ? '' : formatRate(c))
export const when = (iso: string | null | undefined) => (iso ? formatDayTime(new Date(iso)) : '')
export const clock = (iso: string | null | undefined) => (iso ? formatClock(new Date(iso)) : '')
export const day = (iso: string | null | undefined) => (iso ? formatShortDate(new Date(iso)) : '')
export const miles = (m: number | null | undefined) => (m == null ? '' : `${m.toFixed(1)} mi away`)

const STATE: Record<string, string> = {
  claimed: 'Booked',
  arrived: 'At the house',
  walking: 'Walking',
  dropping_off: 'Dropping off',
  complete: 'Done',
  cancelled: 'Cancelled',
  open: 'Open',
}
export const stateLabel = (s: string) => STATE[s] ?? s

export const sizeLabel = (s: string) => ({ small: 'Small', medium: 'Medium', large: 'Large', xl: 'Extra large' })[s] ?? s
