/** Section J notification catalog. All user-facing notification copy lives here. */
import { formatCents } from './money'

export type Channel = 'push' | 'sms' | 'email' | 'local'
export type Audience = 'owner' | 'walker' | 'admin' | 'oncall'

type Vars = {
  firstName?: string
  dog?: string
  day?: string
  time?: string
  service?: string
  hourlyCents?: number
  amountCents?: number
  strikes?: number
  start?: string
  end?: string
  type?: string
  body?: string
}

type Entry = { to: Audience[]; channels: Channel[]; title: string; text: (v: Vars) => string }

const cap = (s = '') => s.charAt(0).toUpperCase() + s.slice(1)
const money = (c?: number) => formatCents(c ?? 0)
/** Join a sentence end without doubling a period, as in "4:30 p.m." */
const end = (s = '') => (s.endsWith('.') ? s : `${s}.`)
const hourly = (c?: number) => formatCents(c ?? 0).replace(/^\$/, '')

export const notifications = {
  walker_confirmed: { to: ['owner'], channels: ['push', 'sms', 'email'], title: 'Walk confirmed', text: (v) => `${v.firstName} will walk ${v.dog} on ${v.day} at ${end(v.time)}` },
  walker_arrived: { to: ['owner'], channels: ['push', 'sms'], title: 'Walker arrived', text: (v) => `Your walker has arrived for ${v.dog}.` },
  walk_started: { to: ['owner'], channels: ['push'], title: 'Walk started', text: (v) => `${cap(v.dog)}'s walk has started. Follow along.` },
  halfway_update: { to: ['owner'], channels: ['push'], title: 'Halfway update', text: (v) => `Halfway update for ${v.dog}: see the photo.` },
  walk_complete: { to: ['owner'], channels: ['push', 'email'], title: 'Walk done', text: (v) => `${cap(v.dog)}'s walk is done. See the route and photos.` },
  rate_walker: { to: ['owner'], channels: ['push'], title: 'Rate your walk', text: () => 'How did the walk go?' },
  waitlist_open: {
    to: ['owner'],
    channels: ['push', 'sms', 'email'],
    title: 'Your time just opened',
    text: (v) => `Good news: ${v.day} at ${v.time} is now open for a ${v.service}. It goes to whoever books first, so book it now if you still want it.`,
  },
  shift_cancelled_by_owner: { to: ['walker'], channels: ['push', 'sms'], title: 'Shift cancelled', text: (v) => `${v.day} ${v.time} was cancelled by the owner.` },
  shift_released: { to: ['owner'], channels: ['push'], title: 'Walker changed', text: () => 'Your walker changed. We are finding a new one.' },
  shift_released_no_penalty: { to: ['walker'], channels: ['push', 'email'], title: 'Shift changed', text: () => 'The owner changed this walk, so it was released from your schedule with no penalty.' },
  walker_no_show: { to: ['owner', 'admin'], channels: ['push', 'sms', 'email'], title: 'Missed walk', text: () => 'We missed your walk. You will not be charged. We are sorry.' },
  payment_failed: { to: ['owner'], channels: ['push', 'email'], title: 'Payment failed', text: () => 'Your payment did not go through. Update your card.' },
  plan_paused: { to: ['owner'], channels: ['email'], title: 'Plan paused', text: () => 'Your plan is paused after failed payments.' },
  new_matching_shift: { to: ['walker'], channels: ['push'], title: 'New shift', text: (v) => `New shift: ${v.time}, ${v.service}, $${hourly(v.hourlyCents)}/hr.` },
  pay_increased: { to: ['walker'], channels: ['push'], title: 'Pay went up', text: (v) => `Pay went up to $${hourly(v.hourlyCents)}/hr on a shift you saved.` },
  shift_reminder_24h: { to: ['walker'], channels: ['push'], title: 'Tomorrow', text: (v) => `Tomorrow: ${v.time} with ${v.dog}.` },
  shift_reminder_2h: { to: ['walker'], channels: ['push', 'sms'], title: 'Starting soon', text: (v) => `Starting in 2 hours: ${v.dog} at ${end(v.time)}` },
  auto_booked: { to: ['walker'], channels: ['push'], title: 'Auto-booked', text: (v) => `Auto-booked: ${v.day} ${end(v.time)}` },
  halfway_due: { to: ['walker'], channels: ['local'], title: 'Halfway point', text: () => 'Halfway point. Send a photo and note.' },
  strike_added: { to: ['walker'], channels: ['push', 'email'], title: 'Strike added', text: (v) => `A strike was added to your account. ${v.strikes} of 3 in the last 60 days.` },
  deactivated: {
    to: ['walker'],
    channels: ['email'],
    title: 'Your account is deactivated',
    text: () =>
      'Your account was deactivated because it reached 3 strikes within 60 days. Strikes come from cancelling a claimed walk less than 24 hours before it starts or from missing a walk. If you think a strike was a mistake, reply to this email and we will review it.',
  },
  walker_suspended: {
    to: ['walker'],
    channels: ['email'],
    title: 'Your account is paused',
    text: () => 'We paused your walker account, so you cannot take walks for now. Any walks you had claimed went back on the board. Reply to this email if you have questions.',
  },
  payout_sent: { to: ['walker'], channels: ['push', 'email'], title: 'Payout sent', text: (v) => `Your payout of ${money(v.amountCents)} is on its way.` },
  chat_message: { to: ['owner', 'walker'], channels: ['push'], title: 'New message', text: (v) => `New message from ${v.firstName}.` },
  walker_approved: {
    to: ['walker'],
    channels: ['email'],
    title: 'You are approved',
    text: () => 'Welcome to Oakwood Pet Care. Next, sign the walker agreement, finish training, and set up payouts. Then you can start taking walks.',
  },
  credit_issued: {
    to: ['owner'],
    channels: ['push', 'email'],
    title: 'Credit added',
    text: (v) => `You have a ${money(v.amountCents)} credit. It applies to your next charge, or you can refund it to your card.`,
  },
  cancel_fee_charged: { to: ['owner'], channels: ['email'], title: 'Cancellation receipt', text: (v) => `A cancellation fee of ${money(v.amountCents)} was charged.` },
  unclaimed_notice: { to: ['owner'], channels: ['push', 'sms'], title: 'Confirming your walk', text: () => 'We are still confirming your walk. If we cannot make it, we will tell you early.' },
  unclaimed_cancelled: {
    to: ['owner'],
    channels: ['push', 'sms', 'email'],
    title: 'Walk cancelled',
    text: (v) => `We could not find a walker for ${v.day} at ${end(v.time)} You are credited in full. Keep the credit or refund it to your card.`,
  },
  weather_hold: {
    to: ['owner', 'walker'],
    channels: ['push', 'sms', 'email'],
    title: 'Weather hold',
    text: (v) => `Walks from ${v.start} to ${v.end} are cancelled for weather. Owners are credited in full.`,
  },
  cancellation_pay: {
    to: ['walker'],
    channels: ['push'],
    title: 'Cancellation bonus',
    text: (v) => `The owner cancelled ${v.day} at ${end(v.time)} You earned a ${money(v.amountCents)} cancellation bonus.`,
  },
  incident_reported: { to: ['admin'], channels: ['push', 'sms'], title: 'Incident reported', text: (v) => `${cap(v.type)} reported on a walk. Open it now.` },
  incident_unacknowledged: { to: ['oncall'], channels: ['sms'], title: 'Incident waiting', text: () => 'Incident not acknowledged for 5 minutes.' },
  incident_owner_update: { to: ['owner'], channels: ['push', 'sms'], title: 'Update about your walk', text: (v) => v.body ?? '' },
  // Admin operations (WP-3.9 offers, WP-4.13 incidents)
  shift_offer: { to: ['walker'], channels: ['push', 'email'], title: 'A walk was offered to you', text: (v) => `We offered you a walk: ${v.day} at ${v.time} with ${v.dog}. Accept or decline it in the app.` },
  incident_walker_update: { to: ['walker'], channels: ['push', 'sms', 'email'], title: 'Update about your report', text: (v) => v.body ?? '' },
  incident_resolved: { to: ['owner', 'walker'], channels: ['push', 'email'], title: 'Incident closed', text: () => 'We have closed the report about this walk. Thank you for your patience.' },
  support_reply: { to: ['owner', 'walker'], channels: ['email'], title: 'We replied', text: () => 'We replied to your message.' },
  training_required: { to: ['walker'], channels: ['push', 'email'], title: 'Training', text: () => 'Finish training to start taking walks.' },
  deletion_confirm: { to: ['owner', 'walker'], channels: ['email'], title: 'Confirm account deletion', text: () => 'Use the link in this email to confirm deleting your account.' },
  // Billing (WP-2.7, WP-2.8, WP-2.11, WP-2.12 subject lines from the copy deck I3)
  receipt: {
    to: ['owner'],
    channels: ['email', 'push'],
    title: 'Your receipt from Oakwood Pet Care',
    text: (v) => `We charged ${money(v.amountCents)}. Thank you. Your receipt is on the billing page.`,
  },
  plan_cancelling: {
    to: ['owner'],
    channels: ['email'],
    title: 'Your plan is ending',
    text: (v) => `Your plan ends on ${v.end}. Visits until then go ahead as booked.`,
  },
  plan_paused_admin: { to: ['admin'], channels: ['email'], title: 'Plan paused', text: () => 'A plan was paused after three failed payments.' },
  payment_failed_admin: { to: ['admin'], channels: ['email'], title: 'Payment failed', text: (v) => `A payment of ${money(v.amountCents)} did not go through.` },
  data_export_ready: { to: ['owner', 'walker'], channels: ['email'], title: 'Your data is ready', text: () => 'Your data download is ready. The link works for 7 days.' },
  // Owner cancels and reschedules (WP-3.15, P-02, P-03)
  walk_cancelled: {
    to: ['owner'],
    channels: ['push', 'email'],
    title: 'Walk cancelled',
    text: (v) => `Your ${v.day} walk at ${v.time} is cancelled.${(v.amountCents ?? 0) > 0 ? ` ${money(v.amountCents)} comes back to you as you chose.` : ''}`,
  },
  walk_rescheduled: { to: ['owner'], channels: ['push', 'email'], title: 'Walk moved', text: (v) => `Your walk for ${v.dog} is now ${v.day} at ${end(v.time)}` },
  owner_no_show: {
    to: ['owner'],
    channels: ['push', 'email'],
    title: 'No one was home',
    text: (v) => `Your walker waited 15 minutes at the door for ${v.dog} and no one answered. The no-show fee of ${money(v.amountCents)} applies.`,
  },
} satisfies Record<string, Entry>

export type NotificationKind = keyof typeof notifications

export function renderNotification(kind: NotificationKind, vars: Vars = {}): { title: string; body: string; channels: Channel[] } {
  const e: Entry = notifications[kind]
  return { title: e.title, body: e.text(vars), channels: e.channels }
}

export function smsAllowed(kind: NotificationKind): boolean {
  return (notifications[kind] as Entry).channels.includes('sms')
}
