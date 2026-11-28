import { formatCents } from '@opc/core'

/**
 * Transactional email copy (WP-2.12). Each template returns one content model; Email.tsx draws it as branded
 * HTML and `toText` writes the plain-text fallback from the same words, so the two never drift apart.
 * Copy rules: plain, warm, short sentences, no dashes as punctuation, money through formatCents.
 */

export type Block =
  | { kind: 'p'; text: string }
  | { kind: 'muted'; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'lines'; rows: { label: string; cents: number }[]; total?: { label: string; cents: number } }
  | { kind: 'button'; label: string; href: string }

export type Content = { subject: string; preview: string; heading: string; blocks: Block[] }

const hi = (first?: string | null) => (first ? `Hi ${first},` : 'Hi there,')

export type ReceiptLine = { label: string; cents: number }

/** Data each template needs. `site` is the app's base URL. */
export type EmailData = {
  welcome: { firstName?: string | null; site: string }
  verify_email: { firstName?: string | null; link: string }
  intake_reminder: { firstName?: string | null; step: number; steps: number; site: string }
  receipt: {
    firstName?: string | null
    date: string
    lines: ReceiptLine[]
    promotionCents?: number
    creditCents: number
    cardCents: number
    totalCents: number
    receiptUrl?: string | null
    site: string
  }
  payment_failed: { firstName?: string | null; amountCents: number; site: string }
  plan_paused: { firstName?: string | null; site: string }
  plan_cancelling: { firstName?: string | null; endsOn: string; site: string }
  meet_greet_confirmed: { firstName?: string | null; when: string; site: string }
  walker_approved: { firstName?: string | null; site: string }
  support_reply: { firstName?: string | null; subject: string; ref: string; reply: string; link?: string | null }
  notice: { firstName?: string | null; title: string; body: string; link?: string | null; linkLabel?: string }
}
export type EmailKind = keyof EmailData

export const templates: { [K in EmailKind]: (d: EmailData[K]) => Content } = {
  welcome: (d) => ({
    subject: 'Welcome to Oakwood Pet Care',
    preview: 'Three steps to your first walk.',
    heading: 'Welcome to Oakwood Pet Care',
    blocks: [
      { kind: 'p', text: `${hi(d.firstName)} thanks for joining us. Here is how you get to your first walk.` },
      {
        kind: 'list',
        items: [
          "Tell us about your dog. Your answers save as you go, so you can stop and come back.",
          'We meet you and your dog at home, free.',
          'Book a walk or start a weekly plan.',
        ],
      },
      { kind: 'button', label: 'Start your dog profile', href: `${d.site}/app/intake` },
      { kind: 'muted', text: 'Questions? Reply to this email and a real person will answer.' },
    ],
  }),

  verify_email: (d) => ({
    subject: 'Confirm your email',
    preview: 'One tap to confirm your email.',
    heading: 'Confirm your email',
    blocks: [
      { kind: 'p', text: `${hi(d.firstName)} tap the button to confirm this is your email address.` },
      { kind: 'button', label: 'Confirm my email', href: d.link },
      { kind: 'muted', text: 'If you did not sign up with Oakwood Pet Care, you can ignore this email.' },
    ],
  }),

  intake_reminder: (d) => ({
    subject: "Your dog's profile is waiting",
    preview: `You are on step ${d.step} of ${d.steps}.`,
    heading: 'Pick up where you left off',
    blocks: [
      { kind: 'p', text: `${hi(d.firstName)} you are on step ${d.step} of ${d.steps} of your dog's profile. Everything you entered is saved.` },
      { kind: 'p', text: 'We need the full profile before your meet and greet and your first walk.' },
      { kind: 'button', label: 'Finish the profile', href: `${d.site}/app/intake` },
    ],
  }),

  receipt: (d) => {
    const rows = [...d.lines]
    if (d.promotionCents) rows.push({ label: 'Promotion', cents: -d.promotionCents })
    if (d.creditCents) rows.push({ label: 'Credit applied', cents: -d.creditCents })
    return {
      subject: `Your receipt for ${d.date}`,
      preview: `${formatCents(d.cardCents)} charged to your card.`,
      heading: 'Thanks for your order',
      blocks: [
        { kind: 'p', text: `${hi(d.firstName)} here is your receipt for ${d.date}.` },
        { kind: 'lines', rows, total: { label: 'Charged to your card', cents: d.cardCents } },
        ...(d.receiptUrl ? [{ kind: 'button' as const, label: 'View the card receipt', href: d.receiptUrl }] : []),
        { kind: 'muted', text: `Order total ${formatCents(d.totalCents)}. See every charge on your billing page: ${d.site}/app/billing` },
        { kind: 'muted', text: 'Questions about a charge? Reply to this email.' },
      ],
    }
  },

  payment_failed: (d) => ({
    subject: 'Your payment did not go through',
    preview: 'Update your card to keep your walks on schedule.',
    heading: 'Your payment did not go through',
    blocks: [
      { kind: 'p', text: `${hi(d.firstName)} we tried to charge ${formatCents(d.amountCents)} and your card did not go through.` },
      { kind: 'p', text: 'Walks for that charge are not booked until it is paid. We will try again in 24 hours. Updating your card now keeps your walks on schedule.' },
      { kind: 'button', label: 'Update your card', href: `${d.site}/app/billing` },
    ],
  }),

  plan_paused: (d) => ({
    subject: 'Your plan is paused',
    preview: 'We could not charge your card.',
    heading: 'Your plan is paused',
    blocks: [
      { kind: 'p', text: `${hi(d.firstName)} we tried your card a few times and could not charge it, so your plan is paused. No walks are booked while it is paused.` },
      { kind: 'p', text: 'Update your card and you can pick your plan back up.' },
      { kind: 'button', label: 'Update your card', href: `${d.site}/app/billing` },
    ],
  }),

  plan_cancelling: (d) => ({
    subject: `Your plan ends on ${d.endsOn}`,
    preview: 'Your walks continue until then.',
    heading: 'We got your cancellation',
    blocks: [
      { kind: 'p', text: `${hi(d.firstName)} your plan ends on ${d.endsOn}. Walks until then go ahead as planned and are billed each week as usual.` },
      { kind: 'p', text: 'You can still book one-time walks any time. We would love to see you again.' },
      { kind: 'button', label: 'See your billing', href: `${d.site}/app/billing` },
    ],
  }),

  meet_greet_confirmed: (d) => ({
    subject: `Your meet and greet is on ${d.when}`,
    preview: 'We will come to your home to meet your dog.',
    heading: 'Your meet and greet is set',
    blocks: [
      { kind: 'p', text: `${hi(d.firstName)} we will see you on ${d.when}.` },
      { kind: 'p', text: 'We will meet your dog, go over your notes, and try your home access the way a walker would. There is no charge.' },
      { kind: 'muted', text: 'Need a different time? Reply to this email.' },
      { kind: 'button', label: 'Open your account', href: `${d.site}/app` },
    ],
  }),

  walker_approved: (d) => ({
    subject: 'You are approved to walk with us',
    preview: 'Your next steps before your first walk.',
    heading: 'Welcome to the team',
    blocks: [
      { kind: 'p', text: `${hi(d.firstName)} you are approved to walk with Oakwood Pet Care.` },
      { kind: 'list', items: ['Sign the walker agreement.', 'Finish training.', 'Set up payouts.'] },
      { kind: 'p', text: 'Then you can start taking walks.' },
      { kind: 'button', label: 'Open the walker app', href: `${d.site}/walker` },
    ],
  }),

  support_reply: (d) => ({
    subject: `Re: ${d.subject} [${d.ref}]`,
    preview: 'We replied to your message.',
    heading: 'We replied to your message',
    blocks: [
      { kind: 'p', text: `${hi(d.firstName)} here is our reply.` },
      { kind: 'quote', text: d.reply },
      ...(d.link ? [{ kind: 'button' as const, label: 'See the conversation', href: d.link }] : []),
      { kind: 'muted', text: `Reply to this email to answer. Keep ${d.ref} in the subject so it reaches the same conversation.` },
    ],
  }),

  notice: (d) => ({
    subject: d.title,
    preview: d.body.slice(0, 90),
    heading: d.title,
    blocks: [
      { kind: 'p', text: `${hi(d.firstName)} ${d.body}` },
      ...(d.link ? [{ kind: 'button' as const, label: d.linkLabel ?? 'Open your account', href: d.link }] : []),
    ],
  }),
}

export const FOOTER = 'Oakwood Pet Care, Oakwood, Ohio. You get this email because you have an account with us or wrote to us.'

/** The plain-text fallback, from the same content. */
export function toText(c: Content): string {
  const out: string[] = [c.heading, '']
  for (const b of c.blocks) {
    if (b.kind === 'p' || b.kind === 'muted') out.push(b.text, '')
    else if (b.kind === 'quote') out.push(...b.text.split('\n').map((l) => `> ${l}`), '')
    else if (b.kind === 'list') out.push(...b.items.map((t, i) => `${i + 1}. ${t}`), '')
    else if (b.kind === 'button') out.push(`${b.label}: ${b.href}`, '')
    else if (b.kind === 'lines') {
      for (const r of b.rows) out.push(`${r.label}: ${formatCents(r.cents)}`)
      if (b.total) out.push(`${b.total.label}: ${formatCents(b.total.cents)}`)
      out.push('')
    }
  }
  out.push('Oakwood Pet Care', FOOTER)
  return out.join('\n')
}
