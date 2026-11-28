import { createElement } from 'react'
import { render } from '@react-email/render'
import { Email } from './Email'
import { templates, toText, type EmailData, type EmailKind } from './templates'

export type { EmailData, EmailKind } from './templates'
export const EMAIL_KINDS = Object.keys(templates) as EmailKind[]

export type RenderedEmail = { subject: string; html: string; text: string }

/** Render a template to its subject, branded HTML and plain-text fallback. */
export async function renderEmail<K extends EmailKind>(kind: K, data: EmailData[K]): Promise<RenderedEmail> {
  const content = templates[kind](data)
  const html = await render(createElement(Email, { content }))
  return { subject: content.subject, html, text: toText(content) }
}

const site = 'https://oakwoodpetcare.example'

/** Sample data for every template: used by the template test and the /dev/mail preview. */
export const SAMPLE_DATA: { [K in EmailKind]: EmailData[K] } = {
  welcome: { firstName: 'Jordan', site },
  verify_email: { firstName: 'Jordan', link: `${site}/auth/callback?token=sample` },
  intake_reminder: { firstName: 'Jordan', step: 3, steps: 8, site },
  receipt: {
    firstName: 'Jordan',
    date: 'Tue, Dec 1',
    lines: [
      { label: '30-minute walk, Biscuit', cents: 2800 },
      { label: 'Same-day surcharge', cents: 1000 },
    ],
    promotionCents: 560,
    creditCents: 500,
    cardCents: 2740,
    totalCents: 3240,
    receiptUrl: `${site}/receipt/sample`,
    site,
  },
  payment_failed: { firstName: 'Jordan', amountCents: 5000, site },
  plan_paused: { firstName: 'Jordan', site },
  plan_cancelling: { firstName: 'Jordan', endsOn: 'Sunday, Jan 4', site },
  meet_greet_confirmed: { firstName: 'Jordan', when: 'Saturday, Dec 5 at 10 a.m.', site },
  walker_approved: { firstName: 'Riley', site },
  support_reply: { firstName: 'Jordan', subject: 'Question about my plan', ref: '#K7Q2M9', reply: 'Yes, you can move Tuesday to Wednesday.\nJust reply here and we will do it.', link: `${site}/app/help/contact/sample` },
  notice: { firstName: 'Jordan', title: 'Credit added', body: 'You have a $25 credit. It applies to your next charge, or you can refund it to your card.', link: `${site}/app/billing` },
}
