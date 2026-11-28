import type { Metadata } from 'next'
import { formatCents } from '@opc/core'
import { Badge, Banner, Button, Card, TextField, focusRing, cx } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { DataTable, nyDate, nyDateTime } from '@/components/admin/DataTable'
import { eraseNowAction, holdDeletionAction, processExportAction, releaseHoldAction } from '@/server/adminDataRequests'
import { loadDataRequests } from '@/server/adminDataRequestsData'

export const metadata: Metadata = { title: 'Data requests', robots: { index: false } }

const MSG: Record<string, { tone: 'success' | 'error' | 'info' | 'warning'; text: string }> = {
  processed: { tone: 'success', text: 'Request processed. We emailed them a link to download their data.' },
  done_already: { tone: 'info', text: 'That request was already processed.' },
  check: { tone: 'error', text: 'Tick the box to confirm you checked who asked.' },
  held: { tone: 'success', text: 'Erasure paused. The reason is in the audit log.' },
  released: { tone: 'success', text: 'Hold released. The account is erased on the next nightly run.' },
  erased: { tone: 'success', text: 'Personal details erased. We emailed them to say it is done.' },
  is_held: { tone: 'warning', text: 'That request has a hold on it. Release the hold first.' },
  too_early: { tone: 'warning', text: 'The waiting period has not ended yet.' },
  reason: { tone: 'error', text: 'Say why the records are kept, in a few words.' },
  busy: { tone: 'error', text: 'That was a lot of presses. Wait a minute and try again.' },
  bad: { tone: 'error', text: 'That request was not valid.' },
  error: { tone: 'error', text: 'That did not work. Reload and try again.' },
}

const EXPORT_STATUS: Record<string, { label: string; tone: 'success' | 'warning' | 'neutral' }> = {
  requested: { label: 'Waiting for you', tone: 'warning' },
  ready: { label: 'Ready to download', tone: 'success' },
  downloaded: { label: 'Downloaded', tone: 'neutral' },
  expired: { label: 'Link expired', tone: 'neutral' },
}

/**
 * D-12 data requests (WP-6.11, G6). Exports wait for an admin to check that the request came from the person's own
 * signed-in account, then "Process request" readies the download. Deletions close at once; personal fields are
 * erased after the waiting period unless an admin puts a hold on them, for example for an open dispute.
 */
export default async function DataRequestsAdmin({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const s = await requireAdmin()
  const q = await searchParams
  const d = await loadDataRequests(s.userId)
  const msg = q.msg ? MSG[q.msg] : undefined
  const waiting = d.exports.filter((e) => e.status === 'requested').length
  const open = d.deletions.filter((x) => !x.completedAt)
  return (
    <>
      <h1 className="font-serif text-title">Data requests</h1>
      {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
      <Card as="section" className="flex flex-col gap-xs" aria-label="Summary">
        <p className="text-body">
          {waiting} export {waiting === 1 ? 'request is' : 'requests are'} waiting. {open.length} closed {open.length === 1 ? 'account is' : 'accounts are'} in the waiting period,{' '}
          {open.filter((x) => x.holdReason).length} on hold.
        </p>
        <p className="text-small text-secondary">Requests come only from signed-in accounts. Check the account is active and the request is recent before you process it.</p>
      </Card>

      <DataTable
        caption="Data exports"
        headers={['Person', 'Asked', 'Status', 'Action']}
        empty="No export requests in the last 30 days."
        rows={d.exports.map((e) => ({
          key: e.id,
          cells: [
            <span key="p" className="flex flex-col">
              <span>{e.name}</span>
              <span className="text-caption text-secondary">
                {e.role === 'walker' ? 'Walker' : 'Owner'}
                {e.email ? `, ${e.email}` : ''}
                {e.accountStatus !== 'active' ? `, account ${e.accountStatus}` : ''}
              </span>
            </span>,
            nyDateTime(e.requestedAt),
            <span key="s" className="flex flex-col gap-xs">
              <Badge tone={EXPORT_STATUS[e.status]?.tone ?? 'neutral'}>{EXPORT_STATUS[e.status]?.label ?? e.status}</Badge>
              {e.expiresAt && e.status === 'ready' ? <span className="text-caption text-secondary">Link works until {nyDate(e.expiresAt)}</span> : null}
              {e.downloadedAt ? <span className="text-caption text-secondary">Downloaded {nyDateTime(e.downloadedAt)}</span> : null}
            </span>,
            e.status === 'requested' ? (
              <form key="a" action={processExportAction} className="flex flex-col gap-xs">
                <input type="hidden" name="requestId" value={e.id} />
                <label className="flex min-h-tap items-center gap-xs text-small">
                  <input type="checkbox" name="checked" required className={cx('size-md', focusRing)} />
                  I checked this came from their own account
                </label>
                <Button type="submit" size="md">
                  Process request
                </Button>
              </form>
            ) : (
              ''
            ),
          ],
        }))}
      />

      <DataTable
        caption="Closed accounts"
        headers={['Account', 'Closed', 'Erase after', 'Refund', 'Status', 'Actions']}
        align={['left', 'left', 'left', 'right', 'left', 'left']}
        empty="No accounts closed in the last 90 days."
        rows={d.deletions.map((x) => ({
          key: x.id,
          cells: [
            <span key="p" className="flex flex-col">
              <span>{x.label}</span>
              <span className="text-caption text-secondary">{x.role === 'walker' ? 'Walker' : 'Owner'}</span>
              {x.reason ? <span className="text-caption text-secondary">Said: {x.reason}</span> : null}
            </span>,
            nyDateTime(x.confirmedAt),
            nyDate(x.eraseAfter),
            <span key="r" className="flex flex-col">
              <span>{formatCents(x.refundCents)}</span>
              {x.openTasks ? <span className="text-caption text-warning">Refund by hand: see tasks</span> : null}
            </span>,
            <span key="s" className="flex flex-col gap-xs">
              {x.completedAt ? (
                <Badge tone="neutral">Erased {nyDate(x.completedAt)}</Badge>
              ) : x.holdReason ? (
                <>
                  <Badge tone="warning">On hold</Badge>
                  <span className="text-caption text-secondary">{x.holdReason}</span>
                </>
              ) : x.due ? (
                <Badge tone="danger">Due now</Badge>
              ) : (
                <Badge tone="neutral">Waiting period</Badge>
              )}
            </span>,
            x.completedAt ? (
              ''
            ) : (
              <span key="a" className="flex flex-col gap-xs">
                {x.holdReason ? (
                  <form action={releaseHoldAction}>
                    <input type="hidden" name="requestId" value={x.id} />
                    <Button type="submit" variant="secondary" size="md">
                      Release hold
                    </Button>
                  </form>
                ) : (
                  <>
                    {x.due ? (
                      <form action={eraseNowAction}>
                        <input type="hidden" name="requestId" value={x.id} />
                        <Button type="submit" variant="danger" size="md">
                          Erase now
                        </Button>
                      </form>
                    ) : null}
                    <details>
                      <summary className="min-h-tap cursor-pointer text-small underline underline-offset-4">Keep records for now</summary>
                      <form action={holdDeletionAction} className="flex flex-col gap-xs pt-xs">
                        <input type="hidden" name="requestId" value={x.id} />
                        <TextField label="Why the records are kept" name="reason" required minLength={3} maxLength={500} help="For example, an open card dispute" />
                        <Button type="submit" variant="secondary" size="md">
                          Put on hold
                        </Button>
                      </form>
                    </details>
                  </>
                )}
              </span>
            ),
          ],
        }))}
      />
    </>
  )
}
