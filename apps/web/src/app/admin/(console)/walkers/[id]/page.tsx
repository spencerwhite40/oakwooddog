import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { formatCents } from '@opc/core'
import { Badge, Card } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { trainingModules } from '@/content/training'
import { loadWalker, type WalkerDetail } from '@/server/adminWalkersData'
import { loadScorecard } from '@/lib/walkerMetrics'
import { Scorecard } from '@/components/admin/Scorecard'
import { TICKET_STATUS_LABEL } from '@/server/adminSupportTopics'
import {
  BACKGROUND_LABEL,
  CLAIM_BLOCK_LABEL,
  DEACTIVATION_LABEL,
  STRIKE_KIND_LABEL,
} from '@/server/adminRecordsTypes'
import { DataTable, nyDate, nyDateTime } from '@/components/admin/DataTable'
import { TabLinks } from '@/components/admin/TabLinks'
import {
  ApproveAccountButton,
  BackgroundCheckForm,
  VoidStrikeForm,
  WalkerNotes,
  WalkerStatusControl,
} from '@/components/admin/WalkerActions'
import { formatPhone } from '@/lib/format'

export const metadata: Metadata = { title: 'Walker', robots: { index: false } }

const TABS = [
  { key: 'profile', label: 'Profile' },
  { key: 'documents', label: 'Documents' },
  { key: 'training', label: 'Training' },
  { key: 'shifts', label: 'Shifts' },
  { key: 'pay', label: 'Pay' },
  { key: 'scorecard', label: 'Scorecard' },
  { key: 'standing', label: 'Strikes and appeals' },
  { key: 'notes', label: 'Notes' },
] as const
type Tab = (typeof TABS)[number]['key']

const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const SIZE: Record<string, string> = {
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
  xl: 'Extra large',
}
const STATUS_TONE = { active: 'success', pending: 'warning', deactivated: 'danger' } as const
const STATUS_WORD = {
  active: 'Active',
  pending: 'Waiting for approval',
  deactivated: 'Inactive',
} as const

/** D-06 walker detail: profile, documents, training, shifts, pay, strikes and appeals, notes. */
export default async function WalkerDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ tab?: string }>
}) {
  const s = await requireAdmin()
  const { id } = await params
  const sp = await searchParams
  const tab: Tab = TABS.some((t) => t.key === sp.tab) ? (sp.tab as Tab) : 'profile'
  const cfg = await getConfig()
  const w = await loadWalker(s.userId, id, cfg)
  if (!w) notFound()
  const now = Date.now()
  const claimedWalks = w.shifts.filter(
    (x) => x.state === 'claimed' && Date.parse(x.start) > now,
  ).length

  return (
    <>
      <div className="flex flex-col gap-xs">
        <a href="/admin/walkers?tab=active" className="text-small underline underline-offset-4">
          Back to walkers
        </a>
        <h1 className="font-serif text-title">{w.name}</h1>
        <p className="flex flex-wrap items-center gap-sm text-body text-secondary">
          <Badge tone={STATUS_TONE[w.status]}>{STATUS_WORD[w.status]}</Badge>
          {w.email ? (
            <a href={`mailto:${w.email}`} className="underline underline-offset-4">
              {w.email}
            </a>
          ) : null}
          {w.phone ? (
            <a href={`tel:${w.phone}`} className="underline underline-offset-4">
              {formatPhone(w.phone)}
            </a>
          ) : null}
          <span>Joined {nyDate(w.joinedAt)}</span>
        </p>
        {w.status === 'deactivated' ? (
          <p className="text-small">
            Inactive since {nyDate(w.deactivatedAt)}:{' '}
            {DEACTIVATION_LABEL[w.deactivationReason ?? ''] ??
              w.deactivationReason ??
              'no reason on file'}
            .
          </p>
        ) : w.claimBlock ? (
          <p className="text-small">
            Cannot claim walks: {CLAIM_BLOCK_LABEL[w.claimBlock] ?? w.claimBlock}.
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-start gap-md">
        {w.status === 'pending' ? <ApproveAccountButton walkerId={w.id} /> : null}
        <WalkerStatusControl
          walkerId={w.id}
          name={w.name}
          status={w.status}
          claimedWalks={claimedWalks}
        />
      </div>

      <TabLinks
        label="Walker record"
        current={tab}
        tabs={TABS.map((t) => ({ ...t, href: `/admin/walkers/${w.id}?tab=${t.key}` }))}
      />

      {tab === 'profile' ? <Profile w={w} /> : null}
      {tab === 'documents' ? <Documents w={w} /> : null}
      {tab === 'training' ? (
        <Training
          w={w}
          modules={trainingModules(cfg).map((m) => ({ key: m.key, title: m.title }))}
        />
      ) : null}
      {tab === 'shifts' ? <Shifts w={w} /> : null}
      {tab === 'pay' ? <Pay w={w} /> : null}
      {tab === 'scorecard' ? await ScorecardTab({ adminId: s.userId, walkerId: w.id, cfg }) : null}
      {tab === 'standing' ? <Standing w={w} /> : null}
      {tab === 'notes' ? <WalkerNotes walkerId={w.id} notes={w.notes} /> : null}
    </>
  )
}

function Profile({ w }: { w: WalkerDetail }) {
  const acceptPct = w.offers.sent ? Math.round((w.offers.accepted / w.offers.sent) * 100) : null
  return (
    <div className="grid grid-cols-1 gap-md lg:grid-cols-2">
      <Card className="flex flex-col gap-xs">
        <h2 className="text-heading">About</h2>
        <p className="text-body">{w.bio || 'No bio yet.'}</p>
        <p className="text-small text-secondary">
          {w.oakwoodResident ? 'Lives in Oakwood.' : 'Lives outside Oakwood.'}{' '}
          {w.homeSet ? 'Home location set.' : 'No home location yet.'}
        </p>
        <p className="text-small">
          Takes up to {w.maxDogs} dog{w.maxDogs === 1 ? '' : 's'}, up to{' '}
          {SIZE[w.maxSizeClass] ?? w.maxSizeClass}. {w.paused ? 'Offers are paused.' : ''}
        </p>
        {w.approvedAt ? (
          <p className="text-small text-secondary">Approved {nyDate(w.approvedAt)}</p>
        ) : null}
      </Card>
      <Card className="flex flex-col gap-xs">
        <h2 className="text-heading">Numbers</h2>
        <p className="text-body">
          Rating:{' '}
          {w.ratings.avg != null
            ? `${w.ratings.avg} out of 5, from ${w.ratings.count} ${w.ratings.count === 1 ? 'rating' : 'ratings'}`
            : 'No ratings yet'}
        </p>
        <p className="text-body">
          Offers:{' '}
          {w.offers.sent
            ? `${w.offers.accepted} of ${w.offers.sent} accepted (${acceptPct}%)`
            : 'None sent yet'}
        </p>
        <p className="text-body">Earned in the last 30 days: {formatCents(w.pay.earned30Cents)}</p>
      </Card>
      <Card className="flex flex-col gap-xs lg:col-span-2">
        <h2 className="text-heading">Availability</h2>
        {w.availability.length ? (
          <ul className="flex flex-col gap-xs text-body">
            {w.availability.map((a) => (
              <li key={`${a.weekday}-${a.start}`}>
                {WEEKDAY[a.weekday]} {a.start} to {a.end}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body text-secondary">No availability set.</p>
        )}
      </Card>
      {w.application ? (
        <Card className="flex flex-col gap-xs lg:col-span-2">
          <h2 className="text-heading">Application</h2>
          <p className="text-small text-secondary">Applied {nyDate(w.application.createdAt)}</p>
          {w.application.notes ? (
            <p className="whitespace-pre-line text-body">{w.application.notes}</p>
          ) : null}
        </Card>
      ) : null}
    </div>
  )
}

function Documents({ w }: { w: WalkerDetail }) {
  const d = w.documents
  const agreementCurrent = d.agreementVersion != null && d.agreementVersion >= d.agreementRequired
  return (
    <div className="flex flex-col gap-md">
      <DataTable
        caption="Documents"
        headers={['Item', 'Status', 'Detail']}
        rows={[
          {
            key: 'agreement',
            cells: [
              'Walker agreement',
              agreementCurrent ? (
                <Badge key="a" tone="success">
                  Signed
                </Badge>
              ) : (
                <Badge key="a" tone="warning">
                  {d.agreementVersion ? 'Old version' : 'Not signed'}
                </Badge>
              ),
              d.agreementSignedAt
                ? `Version ${d.agreementVersion}, signed by ${d.agreementSignedName ?? 'the walker'} on ${nyDate(d.agreementSignedAt)}`
                : `Version ${d.agreementRequired} is required`,
            ],
          },
          {
            key: 'background',
            cells: [
              'ID and background check',
              d.backgroundCheckResult ? (
                <Badge key="b" tone={d.backgroundCheckResult === 'clear' ? 'success' : 'warning'}>
                  {BACKGROUND_LABEL[d.backgroundCheckResult] ?? d.backgroundCheckResult}
                </Badge>
              ) : (
                <Badge key="b" tone="neutral">
                  Not recorded
                </Badge>
              ),
              d.backgroundCheckDate
                ? `Checked ${d.backgroundCheckDate}`
                : 'Record it below once done',
            ],
          },
          {
            key: 'payouts',
            cells: [
              'Payout account',
              d.payoutsEnabled ? (
                <Badge key="p" tone="success">
                  Ready
                </Badge>
              ) : (
                <Badge key="p" tone="warning">
                  {d.stripeConnected ? 'Setup not finished' : 'Not set up'}
                </Badge>
              ),
              'Set up by the walker in their pay settings',
            ],
          },
        ]}
      />
      <Card as="section" aria-labelledby="bg-heading" className="flex flex-col gap-md">
        <h2 id="bg-heading" className="text-heading">
          Record the background check
        </h2>
        <BackgroundCheckForm
          walkerId={w.id}
          date={d.backgroundCheckDate}
          result={d.backgroundCheckResult}
        />
      </Card>
    </div>
  )
}

function Training({ w, modules }: { w: WalkerDetail; modules: { key: string; title: string }[] }) {
  const t = w.training
  return (
    <div className="flex flex-col gap-md">
      <Card className="flex flex-col gap-xs">
        <h2 className="text-heading">Training status</h2>
        <p className="text-body">
          {t.current ? (
            <>
              <Badge tone="success">Passed</Badge> version {t.version} on {nyDate(t.completedAt)}
            </>
          ) : t.completedAt ? (
            <>
              <Badge tone="warning">Retake needed</Badge> passed version {t.version}, version{' '}
              {t.requiredVersion} is required
            </>
          ) : (
            <>
              <Badge tone="neutral">Not passed</Badge> version {t.requiredVersion} is required
            </>
          )}
        </p>
      </Card>
      <DataTable
        caption="Modules read for the current version"
        headers={['Module', 'Read']}
        rows={modules.map((m) => ({
          key: m.key,
          cells: [m.title, t.modulesRead.includes(m.key) ? 'Yes' : 'Not yet'],
        }))}
      />
      <DataTable
        caption="Quiz attempts"
        headers={['When', 'Version', 'Score', 'Result']}
        empty="No attempts yet."
        rows={t.attempts.map((a) => ({
          key: a.at,
          cells: [
            nyDateTime(a.at),
            String(a.version),
            `${a.scorePct}%`,
            a.passed ? (
              <Badge key="r" tone="success">
                Passed
              </Badge>
            ) : (
              <Badge key="r" tone="neutral">
                Not passed
              </Badge>
            ),
          ],
        }))}
      />
    </div>
  )
}

function Shifts({ w }: { w: WalkerDetail }) {
  return (
    <DataTable
      caption="Shifts, newest first"
      headers={['When', 'Service', 'State', 'Pay']}
      align={['left', 'left', 'left', 'right']}
      empty="No shifts yet."
      rows={w.shifts.map((x) => ({
        key: x.id,
        cells: [
          nyDateTime(x.start),
          x.service,
          x.state,
          x.payCents != null ? formatCents(x.payCents) : '',
        ],
      }))}
    />
  )
}

function Pay({ w }: { w: WalkerDetail }) {
  return (
    <div className="flex flex-col gap-md">
      <DataTable
        caption="Pay lines"
        headers={['Earned on', 'Kind', 'Pay', 'Deducted']}
        align={['left', 'left', 'right', 'right']}
        empty="No pay yet."
        rows={w.pay.lines.map((l) => ({
          key: l.id,
          cells: [
            l.earnedOn,
            l.kind,
            formatCents(l.payCents),
            l.deductionCents ? formatCents(l.deductionCents) : '',
          ],
        }))}
      />
      <DataTable
        caption="Deductions"
        headers={['When', 'Reason', 'Amount', 'Status']}
        align={['left', 'left', 'right', 'left']}
        empty="No deductions."
        rows={w.pay.deductions.map((d) => ({
          key: d.id,
          cells: [
            nyDate(d.at),
            d.reason,
            formatCents(d.amountCents),
            d.waived ? 'Waived' : 'Applied',
          ],
        }))}
      />
    </div>
  )
}

function Standing({ w }: { w: WalkerDetail }) {
  const now = Date.now()
  return (
    <div className="flex flex-col gap-md">
      <DataTable
        caption="Strikes"
        headers={['Given', 'Kind', 'Walk', 'Status', 'Action']}
        empty="No strikes."
        rows={w.strikes.map((st) => {
          const live = !st.voidedAt && Date.parse(st.expiresAt) > now
          return {
            key: st.id,
            cells: [
              nyDate(st.createdAt),
              STRIKE_KIND_LABEL[st.kind] ?? st.kind,
              st.shiftStart ? nyDateTime(st.shiftStart) : '',
              st.voidedAt
                ? `Voided ${nyDate(st.voidedAt)}${st.voidReason ? `: ${st.voidReason}` : ''}`
                : live
                  ? `Counts until ${nyDate(st.expiresAt)}`
                  : 'Expired',
              live ? (
                <VoidStrikeForm key="v" walkerId={w.id} strikeId={st.id} label="strike" />
              ) : (
                ''
              ),
            ],
          }
        })}
      />
      <DataTable
        caption="Appeals and support requests"
        headers={['Sent', 'Subject', 'Status']}
        empty="No appeals or support requests."
        rows={w.tickets.map((t) => ({
          key: t.id,
          cells: [
            nyDate(t.createdAt),
            <a key="s" href={`/admin/support/${t.id}`} className="underline underline-offset-4">
              {t.subject}
            </a>,
            TICKET_STATUS_LABEL[t.status as keyof typeof TICKET_STATUS_LABEL] ?? t.status,
          ],
        }))}
      />
      <p className="text-small text-secondary">
        An upheld appeal: void the strike here, then close the support request with your answer.
      </p>
    </div>
  )
}

/** WP-6.5 on the walker record: the same scorecard as Reports, so the office sees it where it decides. */
async function ScorecardTab({
  adminId,
  walkerId,
  cfg,
}: {
  adminId: string
  walkerId: string
  cfg: Awaited<ReturnType<typeof getConfig>>
}) {
  const card = await loadScorecard(adminId, walkerId, cfg)
  return card ? (
    <Scorecard card={card} />
  ) : (
    <p className="text-body text-secondary">
      No scorecard yet. It fills in after this walker's first walks.
    </p>
  )
}
