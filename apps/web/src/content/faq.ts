import type { Config } from '@opc/config'
import { formatCents } from '@opc/core'

export type FaqGroup = 'booking' | 'pricing' | 'cancellations' | 'walkers' | 'safety' | 'accounts'
export type Faq = { id: string; group: FaqGroup; q: string; a: string }

export const FAQ_GROUPS: { id: FaqGroup; label: string }[] = [
  { id: 'booking', label: 'Booking' },
  { id: 'pricing', label: 'Pricing' },
  { id: 'cancellations', label: 'Cancellations and credit' },
  { id: 'walkers', label: 'Walkers' },
  { id: 'safety', label: 'Safety' },
  { id: 'accounts', label: 'Accounts' },
]

/**
 * The FAQ from the copy deck (section I3). Answers use only facts from the rate card and policies,
 * and every number comes from config (WP-1.9).
 */
export function faqs(cfg: Config): Faq[] {
  const c = cfg.cancellation
  return [
    {
      id: 'who-are-the-walkers',
      group: 'walkers',
      q: 'Who are the walkers?',
      a: 'Oakwood residents who work with us as independent contractors. Each one is approved by us before they can take walks.',
    },
    {
      id: 'where-do-you-work',
      group: 'booking',
      q: 'Where do you work?',
      a: `Oakwood and up to ${cfg.surcharges.serviceAreaMiles} miles beyond. Addresses farther out add ${formatCents(cfg.surcharges.outOfAreaCents)} per visit.`,
    },
    { id: 'cats-or-overnights', group: 'booking', q: 'Do you do cats or overnights?', a: 'Not right now.' },
    {
      id: 'choose-my-walker',
      group: 'walkers',
      q: 'Can I choose my walker?',
      a: "Walkers pick up walks from our board, so you cannot choose one. You see your walker's first name and photo, you can message them, and you can ask us to change walkers.",
    },
    {
      id: 'meet-and-greet',
      group: 'booking',
      q: 'What is a meet and greet?',
      a: 'A free visit before your first booking, so we can meet your dog and check your home access.',
    },
    {
      id: 'recurring-plan',
      group: 'pricing',
      q: 'How does a recurring plan work?',
      a: `Book ${cfg.recurring.minVisitsPerWeek} or more visits a week for a ${cfg.recurring.minWeeks}-week minimum. You are billed every week in advance and pay less per visit.`,
    },
    {
      id: 'cancel',
      group: 'cancellations',
      q: 'What if I need to cancel?',
      a: `Cancel at least ${c.freeHours} hours ahead for free. Under ${c.freeHours} hours is charged at ${c.lateFeePct}%, under ${c.veryLateHours} hours at ${c.veryLateFeePct}%, and a no-show at the door at ${c.ownerNoShowFeePct}%. The part you are not charged comes back to you as credit, or as a refund to your card if you prefer.`,
    },
    {
      id: 'missed-or-weather',
      group: 'cancellations',
      q: 'What if you miss a walk or the weather cancels it?',
      a: 'You are never charged. You are credited in full automatically, and you can choose a refund to your card instead.',
    },
    { id: 'credit-expire', group: 'cancellations', q: 'Does my credit expire?', a: 'No. It is applied to your next charge automatically.' },
    {
      id: 'home-access',
      group: 'safety',
      q: 'How do you protect my home access details?',
      a: `They are encrypted, shown only to the walker on your walk from when they take it until ${cfg.access.revealWindowHoursAfterWalk} hours after, and never sent in chat.`,
    },
    {
      id: 'how-many-dogs',
      group: 'pricing',
      q: 'How many dogs can you walk at once?',
      a: 'Up to 2 dogs from your household on one visit. The second dog is charged at the extra-dog price shown on the pricing page.',
    },
    {
      id: 'delete-account',
      group: 'accounts',
      q: 'Can I download or delete my data?',
      a: `Yes. You can download a copy or delete your account from account settings. We erase your information ${cfg.deletion.eraseAfterDays} days after you confirm, except payment records the law requires us to keep.`,
    },
  ]
}

/** The 8 questions the landing page shows (WP-1.2). */
export const LANDING_FAQ_IDS = [
  'who-are-the-walkers',
  'where-do-you-work',
  'choose-my-walker',
  'meet-and-greet',
  'recurring-plan',
  'cancel',
  'missed-or-weather',
  'home-access',
]
