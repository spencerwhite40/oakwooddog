/**
 * Support topics and ticket references, shared by the owner Help pages, the public contact form and the admin inbox.
 * Pure, so client components can use it. Topics match the contact form schema in @opc/core/schemas.
 */
export const SUPPORT_TOPICS = ['booking', 'billing', 'walker', 'account', 'other'] as const
export type SupportTopic = (typeof SUPPORT_TOPICS)[number]

const LABELS: Record<SupportTopic, string> = {
  booking: 'Booking and walks',
  billing: 'Billing and credit',
  walker: 'My walker',
  account: 'My account',
  other: 'Something else',
}
export const topicLabel = (t: string) => LABELS[t as SupportTopic] ?? 'Something else'
export const TOPIC_OPTIONS = SUPPORT_TOPICS.map((t) => ({ value: t, label: LABELS[t] }))

/** A short reference people can quote: the first 6 characters of the ticket id, upper case. */
export const ticketRef = (id: string) => `#${id.replace(/-/g, '').slice(0, 6).toUpperCase()}`

export const TICKET_STATUS_LABEL: Record<string, string> = { open: 'Open', waiting: 'Waiting on customer', resolved: 'Resolved' }
/** What the sender sees: "waiting" means we replied and the next word is theirs. */
export const OWNER_STATUS_LABEL: Record<string, string> = { open: 'We are on it', waiting: 'We replied', resolved: 'Resolved' }
