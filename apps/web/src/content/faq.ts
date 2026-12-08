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
      id: 'meet-and-greet',
      group: 'booking',
      q: 'What happens at the introduction?',
      a: 'We come to your home before your first booking, meet your dog, learn the routine, and test how your walker will get in. It costs nothing, and you need no account or card to ask for one.',
    },
    {
      id: 'who-are-the-walkers',
      group: 'walkers',
      q: 'Who will be walking my dog?',
      a: cfg.solo.enabled
        ? 'Our founder, personally. You meet at your complimentary introduction, and the same familiar face comes to your door every time. As we grow, every new walker will be vetted and trained by us first, and you will always see who is coming before a visit.'
        : `An Oakwood resident who works with us as an independent contractor. We approve every walker ourselves, and each one passes our training quiz (at least ${cfg.training.passPct}%) before their first walk. You see their first name and photo as soon as they take your walk.`,
    },
    {
      id: 'walk-happened',
      group: 'safety',
      q: 'How will I know the walk really happened?',
      a: 'You get a notice when your walker arrives, you can follow the route on a map while they walk, and you get a photo at the halfway point and at drop-off, with a note. Every walk stays in your history.',
    },
    {
      id: 'home-access',
      group: 'safety',
      q: 'Who can see my key or door code?',
      a: `Only the walker on your walk, from when they take it until ${cfg.access.revealWindowHoursAfterWalk} hours after. The details are encrypted and are never sent in chat.`,
    },
    {
      id: 'no-plan-needed',
      group: 'pricing',
      q: 'Do I have to sign up for a plan?',
      a: `No. Book one-time walks whenever you like at the one-time price. A plan is for ${cfg.recurring.minVisitsPerWeek} or more visits a week, has a ${cfg.recurring.minWeeks}-week minimum, and costs less per visit.`,
    },
    {
      id: 'recurring-plan',
      group: 'pricing',
      q: 'How does a recurring plan work?',
      a: `Book ${cfg.recurring.minVisitsPerWeek} or more visits a week for a ${cfg.recurring.minWeeks}-week minimum. You pay the lower plan price, billed every week in advance to your card on file, and you can pause or cancel after the minimum.`,
    },
    {
      id: 'hidden-fees',
      group: 'pricing',
      q: 'Are there any hidden fees?',
      a: `No. The only extras are listed on the pricing page: ${formatCents(cfg.surcharges.sameDayCents)} for a visit booked under ${cfg.surcharges.sameDayHours} hours ahead, ${formatCents(cfg.surcharges.holidayCents)} on holidays, and ${formatCents(cfg.surcharges.outOfAreaCents)} for addresses past our area. You see the full price before you pay.`,
    },
    {
      id: 'cancel',
      group: 'cancellations',
      q: 'What if I need to cancel?',
      a: `Cancel at least ${c.freeHours} hours ahead and it is free. Under ${c.freeHours} hours is charged at ${c.lateFeePct}%, under ${c.veryLateHours} hours at ${c.veryLateFeePct}%, and no one home at the door at ${c.ownerNoShowFeePct}%. The part you are not charged comes back as credit, or as a refund to your card if you prefer.`,
    },
    {
      id: 'missed-or-weather',
      group: 'cancellations',
      q: 'What if you miss a walk or the weather cancels it?',
      a: 'You are never charged. You are credited in full automatically, and you can choose a refund to your card instead.',
    },
    {
      id: 'no-walker-free',
      group: 'booking',
      q: 'What if no walker is free when I need one?',
      a: `You only see times an approved walker can take, so you do not book into a gap. If a walk is still not taken, we cancel it ${cfg.unclaimed.autoCancelMinutes} minutes before it starts and credit you in full.`,
    },
    {
      id: 'dog-hurt',
      group: 'safety',
      q: 'What if my dog is hurt or ill on a walk?',
      a: 'Your walker reports it in the app right away and we call you. If we cannot reach you, we use the emergency vet in your dog\'s profile.',
    },
    {
      id: 'choose-my-walker',
      group: 'walkers',
      q: 'Can I choose my walker?',
      a: "Walkers take walks from our board, so you cannot pick one in advance. You see your walker's first name and photo, you can message them in the app, and you can ask us to change walkers at any time.",
    },
    {
      id: 'where-do-you-work',
      group: 'booking',
      q: 'Where do you work?',
      a: `Oakwood and up to ${cfg.surcharges.serviceAreaMiles} miles beyond, at no extra fee. Farther out, we are still glad to come for ${formatCents(cfg.surcharges.outOfAreaCents)} more per visit.`,
    },
    {
      id: 'how-many-dogs',
      group: 'pricing',
      q: 'How many dogs can you walk at once?',
      a: 'Up to 2 dogs from your household on one visit. The second dog is charged at the extra-dog price shown on the pricing page.',
    },
    { id: 'cats-or-overnights', group: 'booking', q: 'Do you care for cats, or stay overnight?', a: 'We care for dogs only. Alongside walks we offer drop-in visits and overnight stays in your home, so your dog keeps their own bed and routine while you are away.' },
    { id: 'credit-expire', group: 'cancellations', q: 'Does my credit expire?', a: 'Never. It is applied to your next charge automatically.' },
    {
      id: 'delete-account',
      group: 'accounts',
      q: 'Can I download or delete my data?',
      a: `Yes. You can download a copy or delete your account from account settings. We erase your information ${cfg.deletion.eraseAfterDays} days after you confirm, except payment records the law requires us to keep.`,
    },
  ]
}

/** The five questions the landing page shows (WP-1.2), in the order a new owner asks them. */
export const LANDING_FAQ_IDS = ['meet-and-greet', 'who-are-the-walkers', 'home-access', 'cancel', 'where-do-you-work']
