import 'server-only'
import { tmpdir } from 'node:os'
import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk'
import { formatCents } from '@opc/core'
import { z } from 'zod'
import type { Session } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadOwnerHome } from '@/lib/owner'
import { faqs } from '@/content/faq'
import { HELP_ARTICLES } from '@/app/app/help/articles'
import { listWalks } from './ownerWalks'
import { cancelPreviews, cancelWalk } from './walkChanges'
import { createTicket } from './support'
import { loadHomeAccess } from './homeAccess'

/**
 * The AI help agent on the owner Help page. It runs through the Claude Agent SDK, which signs in with
 * ANTHROPIC_API_KEY or, like our other platforms, a Claude Code CLI token (CLAUDE_CODE_OAUTH_TOKEN, made
 * with `claude setup-token`). Every built-in Claude Code tool is off: the agent can only use the tools
 * below, and each one acts as the signed-in owner, so it can never see or change another household.
 */

export const SUPPORT_SERVER = 'oakwood'
const TOOL_NAMES = ['list_visits', 'account_summary', 'cancel_quote', 'cancel_visit', 'hand_off_to_person'] as const
export const MAX_TURNS_KEPT = 20
export const MAX_CHARS = 2000

export function supportAgentReady(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.ANTHROPIC_API_KEY || env.CLAUDE_CODE_OAUTH_TOKEN)
}

export type ChatTurn = { role: 'customer' | 'agent'; text: string }
export type AgentReply = { ok: true; text: string; changed: boolean; ticketId: string | null } | { ok: false; message: string }

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] })
const when = (iso: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))

/** The tools, bound to this owner. `state` records what happened so the page can refresh. */
function ownerTools(s: Session, state: { changed: boolean; ticketId: string | null }) {
  return createSdkMcpServer({
    name: SUPPORT_SERVER,
    version: '1.0.0',
    tools: [
      tool(
        'list_visits',
        "List the customer's walks and pet sitting visits. Each line starts with the visit id, which cancel_quote and cancel_visit take.",
        { tab: z.enum(['upcoming', 'past']).describe('Upcoming visits, or past ones (newest first).') },
        async ({ tab }) => {
          const r = await listWalks(s, { tab, limit: 25 })
          const rows = (r?.weeks ?? []).flatMap((w) => w.walks)
          if (!rows.length) return text(`No ${tab} visits.`)
          return text(
            rows
              .map((w) =>
                [
                  `id ${w.id}`,
                  when(w.start),
                  w.serviceName,
                  `dogs: ${w.dogNames.join(', ') || 'none'}`,
                  `status: ${w.onHold ? 'on weather hold' : w.state}`,
                  `price ${formatCents(w.priceCents)}`,
                  w.canChange ? 'can be cancelled or changed' : 'can no longer be changed online',
                ].join(' | '),
              )
              .join('\n'),
          )
        },
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        'account_summary',
        "The customer's account: profile progress, dogs, credit balance, weekly plan, next visit, and whether home access is set up (never the codes themselves).",
        {},
        async () => {
          const [h, access] = await Promise.all([loadOwnerHome(s), loadHomeAccess(s.userId)])
          if (!h) return text('No household on this account yet. The customer should finish sign-up at /welcome.')
          return text(
            [
              `Profile: ${h.intake.completedAt ? 'complete' : 'not finished (finish at /welcome)'}`,
              `Dogs: ${h.dogCount}`,
              `Credit balance: ${formatCents(h.creditCents)}`,
              `Weekly plan: ${h.plan ? `${h.plan.status}, ${h.plan.visitsPerWeek} walks a week, next charge ${h.plan.nextChargeOn ?? 'not scheduled'}` : 'none'}`,
              `Next visit: ${h.nextWalk ? `${when(h.nextWalk.start)}, ${h.nextWalk.serviceName}, ${h.nextWalk.state}` : 'none booked'}`,
              `Home access: ${access?.setAt ? 'set up (they can change it at /app/household)' : 'not set up yet (asked on the first booking)'}`,
              `In the service area: ${h.inServiceArea ? 'yes' : 'no'}`,
            ].join('\n'),
          )
        },
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        'cancel_quote',
        'What cancelling one visit would cost right now under the cancellation policy, and what comes back. Always call this and tell the customer before cancel_visit.',
        { visitId: z.string().uuid() },
        async ({ visitId }) => {
          const p = (await cancelPreviews(s, [visitId]))[visitId]
          if (!p) return text('That visit cannot be cancelled online (it may have started, be finished, or not be theirs). Offer to hand off to a person.')
          return text(
            `Price ${formatCents(p.priceCents)}. Cancellation fee now: ${formatCents(p.feeCents)} (${p.tierWords}). Comes back: ${formatCents(p.remainderCents)}, as account credit by default, or up to ${formatCents(p.cardAvailableCents)} to their card if they ask. expectedFeeCents=${p.feeCents}`,
          )
        },
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        'cancel_visit',
        'Cancel one visit. Only call this after cancel_quote, after telling the customer the fee, and after they clearly said yes in their latest message. Pass the expectedFeeCents from cancel_quote.',
        {
          visitId: z.string().uuid(),
          expectedFeeCents: z.number().int().min(0),
          refundTo: z.enum(['credit', 'card']).describe('Credit unless the customer asked for their card.'),
        },
        async ({ visitId, expectedFeeCents, refundTo }) => {
          const r = await cancelWalk(s, { shiftId: visitId, choice: refundTo, expectedFeeCents })
          if (!r.ok) return { ...text(`Not cancelled: ${r.message}`), isError: true }
          state.changed = true
          return text(
            `Cancelled. Fee ${formatCents(r.feeCents)}. ${formatCents(r.toCreditCents)} added as credit, ${formatCents(r.toCardCents)} back to the card${r.refundFailed ? ' (the card refund failed, so it went to credit instead)' : ''}.`,
          )
        },
        { annotations: { destructiveHint: true } },
      ),
      tool(
        'hand_off_to_person',
        'Open a support ticket so the owner of the business follows up by message. Use it for anything you cannot do with your tools, any complaint, injury, lost key or safety worry, billing disputes, and whenever the customer asks for a person.',
        {
          topic: z.enum(['booking', 'billing', 'walker', 'account', 'other']),
          subject: z.string().max(120),
          summary: z.string().max(4000).describe('What the customer needs, in their words where it matters, with dates and visit ids.'),
        },
        async ({ topic, subject, summary }) => {
          if (state.ticketId) return text('A ticket is already open for this chat. Tell the customer we will reply there.')
          if (!s.email) return { ...text('No email on the account, so a ticket cannot be opened. Point them to /app/help/contact.'), isError: true }
          const r = await createTicket({ userId: s.userId, name: s.firstName, email: s.email, topic, subject, message: `[From the AI help chat]\n\n${summary}` })
          if (!r.ok) return { ...text(`Could not open a ticket: ${r.message}`), isError: true }
          state.ticketId = r.ticketId
          return text('Ticket opened. Tell the customer a person will reply by message and email, usually the same day, and that they can follow it at /app/help/contact.')
        },
      ),
    ],
  })
}

/** What the agent knows: the help articles, the FAQ with today's prices and policies, and how to behave. */
async function systemPrompt(s: Session): Promise<string> {
  const cfg = await getConfig()
  const p = cfg.prices
  const prices = (['walk30', 'walk60', 'checkin15', 'dropin30', 'overnight'] as const)
    .map((k) => `- ${k}: ${formatCents(p[k].oneOff)} one time, ${formatCents(p[k].recurring)} on a weekly plan, +${formatCents(p[k].extraDogOneOff)} for a second dog`)
    .join('\n')
  const faq = faqs(cfg)
    .map((f) => `Q: ${f.q}\nA: ${f.a}`)
    .join('\n\n')
  const articles = HELP_ARTICLES.map((a) => `## ${a.title}\n${a.body.join('\n')}`).join('\n\n')
  return `You are the help assistant for Oakwood Pet Care, a small local dog walking and pet sitting business in Oakwood, Ohio. You are chatting with ${s.firstName ?? 'a customer'}, who is signed in to their account.

How to help:
- Answer from the help articles, FAQ and prices below, and from your tools. If something is not covered, say you are not sure and offer to hand it to a person. Never make up a policy, price, time or promise.
- Use your tools to look things up instead of asking the customer for details you can find.
- Cancelling: call cancel_quote first, tell them the fee and what comes back, and only call cancel_visit after they clearly say yes.
- You cannot book, reschedule, change a plan, refund outside the policy, or edit dog or home details. Tell them exactly where to do it in the app (Book is /app/book, walks are /app/walks, plans /app/plans, billing /app/billing, dogs /app/dogs, home and access /app/household), or hand off to a person.
- Hand off to a person for complaints, an injured or lost dog, a lost key, any safety worry, billing disputes, or when they ask. For an emergency happening right now, tell them to call the business right away and, if a person or animal is in danger, 911.
- Never ask for or repeat lockbox codes, door codes, passwords or card numbers. If they paste one, tell them to keep it in /app/household instead.
- Write short, warm, plain replies: a few sentences, no headings, no markdown tables. Times are Eastern.

Prices:
${prices}

${articles}

FAQ:
${faq}`
}

function transcript(history: ChatTurn[], message: string): string {
  const past = history
    .slice(-MAX_TURNS_KEPT)
    .map((t) => `${t.role === 'customer' ? 'Customer' : 'You'}: ${t.text.slice(0, MAX_CHARS)}`)
    .join('\n\n')
  return `${past ? `The conversation so far:\n\n${past}\n\n` : ''}The customer's new message:\n\n${message.slice(0, MAX_CHARS)}`
}

/** One reply from the agent. The client keeps the conversation and sends it back each time. */
export async function askSupportAgent(s: Session, history: ChatTurn[], message: string): Promise<AgentReply> {
  if (!supportAgentReady()) return { ok: false, message: 'The help assistant is not set up yet. Send us a message instead.' }
  const state = { changed: false, ticketId: null as string | null }
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), 90_000)
  try {
    let out: string | null = null
    for await (const m of query({
      prompt: transcript(history, message),
      options: {
        model: process.env.SUPPORT_AGENT_MODEL || 'claude-opus-5-5',
        effort: 'low',
        systemPrompt: await systemPrompt(s),
        tools: [],
        mcpServers: { [SUPPORT_SERVER]: ownerTools(s, state) },
        allowedTools: TOOL_NAMES.map((t) => `mcp__${SUPPORT_SERVER}__${t}`),
        strictMcpConfig: true,
        settingSources: [],
        persistSession: false,
        maxTurns: 8,
        cwd: tmpdir(),
        abortController: abort,
        env: { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: 'oakwood-pet-care-help/1.0' },
      },
    })) {
      if (m.type === 'result') {
        if (m.subtype === 'success' && !m.is_error) out = m.result
        else return { ok: false, message: 'Sorry, I could not finish that. Try again, or send us a message.' }
      }
    }
    if (!out?.trim()) return { ok: false, message: 'Sorry, I could not answer that. Try again, or send us a message.' }
    return { ok: true, text: out.trim(), changed: state.changed, ticketId: state.ticketId }
  } catch (e) {
    console.error('[support-agent]', (e as Error).message)
    return { ok: false, message: abort.signal.aborted ? 'That took too long. Try again, or send us a message.' : 'The help assistant is having trouble. Try again, or send us a message.' }
  } finally {
    clearTimeout(timer)
  }
}
