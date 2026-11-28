/** Form state for P-18, shared by the close-account action and its client form (server action files export only functions). */
export type CloseState = { ok: boolean; message?: string; field?: 'confirm' | 'form'; blockers?: string[] }

export const closeInitial: CloseState = { ok: false }
