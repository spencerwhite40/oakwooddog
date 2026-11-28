/**
 * O-16 account articles: short how-tos for the owner app, alongside the public FAQ. Plain words, no numbers that
 * live in config (those stay in the FAQ, which reads them from config).
 */
export type HelpArticle = { id: string; topic: 'booking' | 'billing' | 'account'; title: string; body: string[] }

export const HELP_TOPICS: { id: HelpArticle['topic']; label: string; blurb: string }[] = [
  { id: 'booking', label: 'Walks and booking', blurb: 'Booking, moving and cancelling walks, and what happens on the day.' },
  { id: 'billing', label: 'Billing and credit', blurb: 'Charges, receipts, credit and plans.' },
  { id: 'account', label: 'Your account', blurb: 'Your profile, your dog, home access and notifications.' },
]

export const HELP_ARTICLES: HelpArticle[] = [
  {
    id: 'book-a-walk',
    topic: 'booking',
    title: 'Book a walk',
    body: [
      'Open Book, pick the service, the day and a start time, and choose which dogs are going. You see the full price before you confirm.',
      'Booking opens once your profile is finished and your meet and greet is done.',
    ],
  },
  {
    id: 'move-or-cancel',
    topic: 'booking',
    title: 'Move or cancel a walk',
    body: [
      'Open Walks, pick the walk, and choose Move or Cancel. The screen shows any fee before you confirm.',
      'The cancellation rules, with the exact fees, are in the questions below.',
    ],
  },
  {
    id: 'walk-updates',
    topic: 'booking',
    title: 'Walk updates and photos',
    body: [
      'Your walker checks in when they arrive, can send a photo partway through, and checks out with a short note. You get each update as it happens.',
      'Updates about a missed or held walk always reach you, even if you turn other notifications off.',
    ],
  },
  {
    id: 'receipts',
    topic: 'billing',
    title: 'Receipts and charges',
    body: [
      'We email a receipt for every charge. Billing lists every charge with what it was for, any promotion, and any credit used.',
      'If a charge looks wrong, send us a message from Contact us and pick Billing and credit.',
    ],
  },
  {
    id: 'credit',
    topic: 'billing',
    title: 'How credit works',
    body: [
      'Credit is money we owe you, for example after a walk we could not cover. It applies to your next charge on its own, before your card.',
      'You can see your balance and every change to it on the Billing page.',
    ],
  },
  {
    id: 'plans',
    topic: 'billing',
    title: 'Plans, pausing and ending',
    body: [
      'A plan books the same walks each week and bills weekly. If a payment fails we email you and try again; after repeated failures the plan pauses until the card is updated.',
      'You can end a plan from Billing. Walks already booked before the end date still happen.',
    ],
  },
  {
    id: 'home-access',
    topic: 'account',
    title: 'Keys and home access',
    body: [
      'Add how to get in, such as a lockbox or door code, in your profile. Only the walker booked for a walk can see it, and only around that walk.',
      'We test the access instructions at the meet and greet before the first walk.',
    ],
  },
  {
    id: 'notifications',
    topic: 'account',
    title: 'Choose your notifications',
    body: [
      'In Account you can turn email off or mute kinds of messages you do not need.',
      'Receipts, sign-in emails and urgent walk updates always come through.',
    ],
  },
  {
    id: 'your-dog',
    topic: 'account',
    title: "Update your dog's profile",
    body: ["Open Dogs to change your dog's details, care notes, photos and vaccine records. Walkers see the latest version for each walk."],
  },
]
