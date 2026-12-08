'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireRole } from '@/lib/auth'
import { underLimit } from '@/lib/rateLimit'
import { MAX_CHARS, MAX_TURNS_KEPT, askSupportAgent, type AgentReply } from '@/server/supportAgent'

const input = z.object({
  history: z.array(z.object({ role: z.enum(['customer', 'agent']), text: z.string().max(MAX_CHARS * 4) })).max(MAX_TURNS_KEPT * 2),
  message: z.string().trim().min(1).max(MAX_CHARS),
})

/** One turn with the AI help assistant, as the signed-in owner. */
export async function askHelpAction(raw: unknown): Promise<AgentReply> {
  const s = await requireRole('owner')
  const i = input.safeParse(raw)
  if (!i.success) return { ok: false, message: `Keep your message under ${MAX_CHARS} characters.` }
  if (!(await underLimit('help_agent', s.userId, 40, 3600))) return { ok: false, message: 'That is a lot of questions for one hour. Send us a message and we will help.' }
  const r = await askSupportAgent(s, i.data.history, i.data.message)
  if (r.ok && r.changed) {
    revalidatePath('/app')
    revalidatePath('/app/walks')
    revalidatePath('/app/billing')
  }
  return r
}
