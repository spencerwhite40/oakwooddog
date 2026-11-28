import { Banner, Card, buttonClasses } from '@opc/ui'
import { formatCents, formatShortDate } from '@opc/core'
import { BLOCKER_WORDS, DELETE_WORD, RECENT_SIGN_IN_MINUTES, type PrivacyState } from '@/lib/privacy'
import { requestExportAction } from '@/server/privacyActions'
import { DeleteAccountForm } from './DeleteAccountForm'

const MSG: Record<string, { tone: 'success' | 'info' | 'error'; text: string }> = {
  export_requested: { tone: 'success', text: 'We have your request. We will email you when your download is ready, usually within a day.' },
  export_open: { tone: 'info', text: 'You already asked for a copy. We will email you when it is ready.' },
  busy: { tone: 'error', text: 'That was a lot of requests. Try again in a little while.' },
  error: { tone: 'error', text: 'Something went wrong. Try again, or contact us.' },
}

const CONSEQUENCES: Record<'owner' | 'walker', string[]> = {
  owner: [
    'You are signed out and cannot sign in again.',
    'Your home access details and dog photos are removed right away.',
    'Unused credit goes back to your card.',
    'Your name, contact details and dog profiles are erased after the waiting period.',
    'Receipts and payment records are kept for tax law, without your name.',
  ],
  walker: [
    'You are signed out, taken off the board and cannot sign in again.',
    'Your photo is removed right away.',
    'Your name, contact details and profile are erased after the waiting period.',
    'Pay records and payouts are kept for tax law, without your name. Stripe keeps your tax form.',
  ],
}

/**
 * O-20 (owners) and W-16 (walkers) privacy settings, with P-18 delete account inside. Server rendered; the only
 * client part is the confirm form, which imports its own action.
 */
export function PrivacyView({ st, msg, eraseDays, settingsPath }: { st: PrivacyState; msg?: string; eraseDays: number; settingsPath: string }) {
  const m = msg ? MSG[msg] : undefined
  const ready = st.export?.status === 'ready' ? st.export : null
  return (
    <>
      {m ? <Banner tone={m.tone}>{m.text}</Banner> : null}

      <Card as="section" className="flex flex-col gap-sm" aria-labelledby="export-head">
        <h2 id="export-head" className="text-heading font-bold">
          Download your data
        </h2>
        <p className="text-body">
          Get a file with everything we hold about you: your profile, {st.role === 'owner' ? 'dogs, walks, orders and messages' : 'walks, ratings, pay and payouts'}. Home
          access codes are never in it.
        </p>
        {ready ? (
          <>
            <p className="text-body">
              Your file is ready{ready.expiresAt ? `. The link works until ${formatShortDate(ready.expiresAt)}` : ''}.
            </p>
            <a href={`/account/data-export/${ready.id}`} className={buttonClasses('primary')}>
              Download your data
            </a>
          </>
        ) : st.export ? (
          <p className="text-body text-secondary">You asked on {formatShortDate(st.export.requestedAt)}. We will email you when it is ready.</p>
        ) : (
          <form action={requestExportAction}>
            <button type="submit" className={buttonClasses('secondary')}>
              Ask for a copy
            </button>
          </form>
        )}
      </Card>

      <Card as="section" className="flex flex-col gap-sm" aria-labelledby="delete-head">
        <h2 id="delete-head" className="text-heading font-bold">
          Delete your account
        </h2>
        <p className="text-body">This cannot be undone. Here is what happens:</p>
        <ul className="flex list-disc flex-col gap-xs pl-lg text-body">
          {CONSEQUENCES[st.role].map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <p className="text-body">
          The waiting period is {eraseDays} days. Contact us within that time if you change your mind.
          {st.role === 'owner' && st.creditCents > 0 ? ` Your unused credit of ${formatCents(st.creditCents)} goes back to your card.` : ''}
        </p>
        {st.blockers.length ? (
          <Banner tone="warning" title="First, a few things to finish">
            <ul className="flex flex-col gap-xs">
              {st.blockers.map((b) => (
                <li key={b}>{BLOCKER_WORDS[b] ?? b}</li>
              ))}
            </ul>
          </Banner>
        ) : !st.recentSignIn ? (
          <div className="flex flex-col gap-sm">
            <p className="text-body">For your safety, sign in again first. Then you have {RECENT_SIGN_IN_MINUTES} minutes to close your account.</p>
            <form action="/signout" method="post">
              <input type="hidden" name="next" value={settingsPath} />
              <button type="submit" className={buttonClasses('secondary')}>
                Sign in again
              </button>
            </form>
          </div>
        ) : (
          <DeleteAccountForm word={DELETE_WORD} />
        )}
      </Card>
    </>
  )
}
