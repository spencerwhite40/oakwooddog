import { Badge, Banner, Card } from '@opc/ui'
import { formatCents } from '@opc/core'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { loadStanding } from '@/lib/walker'
import { when } from '@/lib/walkerFormat'
import { PageHead, StatTile } from '@/components/walker/WalkerParts'

export const metadata = { title: 'Standing' }

const KIND_WORDS = { late_cancel: 'Late release', no_show: 'Missed walk' } as const
const REASON_WORDS: Record<string, string> = { late_cancel: 'Late release', no_show: 'Missed walk' }

/** W-18 standing: strikes in the window, the rules, and every penalty with its walk. */
export default async function StandingPage() {
  const s = await requireRole('walker')
  const cfg = await getConfig()
  const now = new Date()
  const v = await loadStanding(s.userId, cfg, now)
  const p = cfg.penalties
  const sum = v.summary
  return (
    <>
      <PageHead title="Standing" lead={`${p.strikesToDeactivate} strikes in ${p.strikeWindowDays} days pauses your account.`} />
      {sum.level === 'deactivated' ? (
        <Banner tone="error" title="Your account is paused">
          You reached {sum.threshold} strikes. Your claimed walks went back to the board. The Oakwood team will contact you about next steps.
        </Banner>
      ) : sum.level === 'final' ? (
        <Banner tone="warning" title="One more strike pauses your account">
          {sum.nextExpiry ? `Your oldest strike stops counting ${when(sum.nextExpiry, now)}.` : ''}
        </Banner>
      ) : sum.level === 'warning' ? (
        <Banner tone="info">
          You have {sum.active} {sum.active === 1 ? 'strike' : 'strikes'}. {sum.nextExpiry ? `The oldest stops counting ${when(sum.nextExpiry, now)}.` : ''}
        </Banner>
      ) : (
        <Banner tone="success">You are in good standing. Thank you for being reliable.</Banner>
      )}
      <section aria-label="Strike count" className="grid grid-cols-2 gap-sm">
        <StatTile label={`Strikes in the last ${sum.windowDays} days`} value={`${sum.active} of ${sum.threshold}`} />
        <StatTile label="Before a pause" value={sum.level === 'deactivated' ? 'Paused' : sum.remaining} note={sum.level === 'deactivated' ? undefined : sum.remaining === 1 ? 'strike left' : 'strikes left'} />
      </section>

      <Card as="section" aria-labelledby="rules-h" className="flex flex-col gap-sm">
        <h2 id="rules-h" className="text-heading">
          The rules
        </h2>
        <ul className="flex list-disc flex-col gap-xs pl-lg text-body">
          <li>Releasing a walk {p.lateCancelHours} hours or more before it starts is free.</li>
          <li>
            Releasing later costs {formatCents(p.lateCancelCents)} and 1 strike. If another walker claims it at least {p.waiverHoursBeforeStart} hours before the start, we take both
            off.
          </li>
          <li>Missing a walk without releasing it costs {formatCents(p.noShowCents)} and 1 strike.</li>
          <li>
            A strike counts for {p.strikeWindowDays} days. {p.strikesToDeactivate} strikes inside {p.strikeWindowDays} days pauses your account and returns your walks to the board.
          </li>
          <li>During a weather hold, releasing is always free.</li>
        </ul>
        <p className="text-small text-secondary">Think a strike is wrong? Contact the Oakwood team and tell us which walk. We review every appeal.</p>
      </Card>

      <section aria-labelledby="strikes-h" className="flex flex-col gap-sm">
        <h2 id="strikes-h" className="text-heading">
          Your strikes
        </h2>
        {v.strikes.length ? (
          <ul className="flex flex-col gap-sm">
            {v.strikes.map((st) => {
              const counts = !st.voidedAt && st.expiresAt > now
              return (
                <Card as="li" key={st.id} className="flex flex-wrap items-center justify-between gap-sm">
                  <div className="flex flex-col">
                    <span className="text-body font-bold">{KIND_WORDS[st.kind]}</span>
                    <span className="text-small text-secondary">{st.shiftStart ? `Walk on ${when(st.shiftStart, now)}` : `Given ${when(st.createdAt, now)}`}</span>
                    {st.voidedAt ? <span className="text-small text-secondary">Removed: {st.voidReason}</span> : null}
                  </div>
                  <Badge tone={counts ? 'warning' : 'neutral'}>{st.voidedAt ? 'Removed' : counts ? `Counts until ${when(st.expiresAt, now)}` : 'No longer counts'}</Badge>
                </Card>
              )
            })}
          </ul>
        ) : (
          <p className="text-body text-secondary">No strikes. Keep it up.</p>
        )}
      </section>

      <section aria-labelledby="deductions-h" className="flex flex-col gap-sm">
        <h2 id="deductions-h" className="text-heading">
          Deductions
        </h2>
        {v.deductions.length ? (
          <ul className="flex flex-col gap-sm">
            {v.deductions.map((d) => (
              <Card as="li" key={d.id} className="flex flex-wrap items-center justify-between gap-sm">
                <div className="flex flex-col">
                  <span className="text-body font-bold">{REASON_WORDS[d.reason] ?? 'Deduction'}</span>
                  <span className="text-small text-secondary">{d.shiftStart ? `Walk on ${when(d.shiftStart, now)}` : when(d.createdAt, now)}</span>
                </div>
                <span className="flex flex-col items-end">
                  <span className={d.waivedAt ? 'text-body text-secondary line-through' : 'text-body text-danger'}>{formatCents(-d.amountCents)}</span>
                  {d.waivedAt ? <span className="text-small text-secondary">Waived</span> : null}
                </span>
              </Card>
            ))}
          </ul>
        ) : (
          <p className="text-body text-secondary">No deductions.</p>
        )}
      </section>
    </>
  )
}
