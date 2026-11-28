/** Shapes the walker forms and server actions share. No server code here, so client components can import it. */

export type FieldErrors = Record<string, string>

export type FormState = { ok?: boolean; message?: string; errors?: FieldErrors }

/** P-30: the next best open walks after a lost claim. Already formatted for the page. */
export type NextBestShift = { id: string; when: string; service: string; pay: string; area: string }

export type ClaimState = FormState & {
  code?: string
  shiftId?: string
  lockedPay?: string
  nextBest?: NextBestShift[]
}

export type ReleaseState = FormState & { penalized?: boolean; deactivated?: boolean }

export type QuizState = FormState & { scorePct?: number; passed?: boolean; wrong?: string[]; retakeAt?: string }

export type StrandedItem = { id: string; when: string; service: string }

export type AvailabilityState = FormState & {
  /** G1: walks nobody could take after this change; saving again with confirm set opens admin tasks. */
  stranded?: StrandedItem[]
  /** Their own claimed walks outside the new hours (still theirs). */
  uncovered?: { id: string; when: string }[]
  needsConfirm?: boolean
}
