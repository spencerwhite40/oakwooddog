export const MEET_GREET_STATUSES = ['new', 'contacted', 'scheduled', 'done', 'declined'] as const
export type MeetGreetStatus = (typeof MEET_GREET_STATUSES)[number]
