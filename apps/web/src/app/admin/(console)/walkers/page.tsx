import type { Metadata } from 'next'
import { Badge, Button, Card, TextField } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { listApplications, listWalkers, type WalkersTab } from '@/server/adminWalkersData'
import { APPLICATION_STATUS_LABEL, DEACTIVATION_LABEL } from '@/server/adminRecordsTypes'
import { DataTable, nyDate, nyDateTime } from '@/components/admin/DataTable'
import { TabLinks } from '@/components/admin/TabLinks'
import { ApplicationDecision, ApproveAccountButton } from '@/components/admin/WalkerActions'
import { formatPhone } from '@/lib/format'

export const metadata: Metadata = { title: 'Walkers', robots: { index: false } }

const TABS: { key: WalkersTab; label: string }[] = [
  { key: 'applications', label: 'Applications' },
  { key: 'active', label: 'Active' },
  { key: 'inactive', label: 'Inactive' },
]

/** D-06 walkers: applications to review, active walkers and inactive (suspended or struck out) walkers. */
export default async function WalkersAdmin({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; q?: string }>
}) {
  const s = await requireAdmin()
  const sp = await searchParams
  const tab: WalkersTab = TABS.some((t) => t.key === sp.tab)
    ? (sp.tab as WalkersTab)
    : 'applications'
  const q = (sp.q ?? '').slice(0, 100)

  return (
    <>
      <h1 className="font-serif text-title">Walkers</h1>
      <TabLinks
        label="Walker lists"
        current={tab}
        tabs={TABS.map((t) => ({ ...t, href: `/admin/walkers?tab=${t.key}` }))}
      />
      {tab === 'applications' ? (
        <Applications adminId={s.userId} />
      ) : (
        <WalkerList adminId={s.userId} tab={tab} q={q} />
      )}
    </>
  )
}

async function Applications({ adminId }: { adminId: string }) {
  const { open, decided } = await listApplications(adminId)
  const pendingAccounts = await listWalkers(adminId, 'applications')
  return (
    <>
      <section aria-labelledby="open-apps" className="flex flex-col gap-md">
        <h2 id="open-apps" className="text-heading">
          To review ({open.length})
        </h2>
        {open.length === 0 ? (
          <p className="text-body text-secondary">
            No applications waiting. New ones come from the Work with us page.
          </p>
        ) : null}
        {open.map((a) => (
          <Card
            key={a.id}
            as="article"
            aria-labelledby={`app-${a.id}`}
            className="flex flex-col gap-md"
          >
            <div className="flex flex-col gap-xs">
              <h3 id={`app-${a.id}`} className="flex flex-wrap items-center gap-sm text-heading">
                {a.name}
                <Badge tone={a.status === 'interview' ? 'accent' : 'neutral'}>
                  {APPLICATION_STATUS_LABEL[a.status]}
                </Badge>
                {a.userId ? <Badge tone="success">Has an account</Badge> : null}
              </h3>
              <p className="flex flex-wrap gap-sm text-small text-secondary">
                <a href={`mailto:${a.email}`} className="underline underline-offset-4">
                  {a.email}
                </a>
                <a href={`tel:${a.phone}`} className="underline underline-offset-4">
                  {formatPhone(a.phone)}
                </a>
                <span>Applied {nyDate(a.createdAt)}</span>
                {a.interviewAt ? <span>Interview {nyDateTime(a.interviewAt)}</span> : null}
              </p>
              <p className="text-small">
                {a.oakwoodResident ? 'Lives in Oakwood.' : 'Lives outside Oakwood.'}
                {a.address ? ` ${a.address}.` : ''}
                {a.distanceMiles != null ? ` ${a.distanceMiles.toFixed(1)} miles away.` : ''}
              </p>
              {a.notes ? <p className="whitespace-pre-line text-body">{a.notes}</p> : null}
            </div>
            <details className="flex flex-col gap-md">
              <summary className="min-h-tap cursor-pointer text-label">Decide</summary>
              <div className="pt-md">
                <ApplicationDecision
                  applicationId={a.id}
                  name={a.name}
                  hasAccount={Boolean(a.userId)}
                />
              </div>
            </details>
          </Card>
        ))}
      </section>

      {pendingAccounts.length ? (
        <DataTable
          caption={`Walker accounts waiting for approval (${pendingAccounts.length})`}
          headers={['Walker', 'Joined', 'Action']}
          rows={pendingAccounts.map((w) => ({
            key: w.id,
            cells: [
              <a
                key="n"
                href={`/admin/walkers/${w.id}`}
                className="font-bold underline underline-offset-4"
              >
                {w.name}
              </a>,
              nyDate(w.joinedAt),
              <ApproveAccountButton key="a" walkerId={w.id} />,
            ],
          }))}
        />
      ) : null}

      <DataTable
        caption="Recent decisions"
        headers={['Applicant', 'Decision', 'Reason', 'When']}
        empty="No decisions yet."
        rows={decided.map((a) => ({
          key: a.id,
          cells: [
            <span key="n" className="flex flex-col">
              {a.userId ? (
                <a
                  href={`/admin/walkers/${a.userId}`}
                  className="font-bold underline underline-offset-4"
                >
                  {a.name}
                </a>
              ) : (
                <span className="font-bold">{a.name}</span>
              )}
              <span className="text-secondary">{a.email}</span>
            </span>,
            <Badge key="s" tone={a.status === 'approved' ? 'success' : 'neutral'}>
              {APPLICATION_STATUS_LABEL[a.status]}
            </Badge>,
            a.decisionReason ?? '',
            nyDateTime(a.decidedAt),
          ],
        }))}
      />
    </>
  )
}

async function WalkerList({ adminId, tab, q }: { adminId: string; tab: WalkersTab; q: string }) {
  const rows = await listWalkers(adminId, tab, q)
  return (
    <>
      <form method="get" role="search" className="flex flex-col gap-sm md:flex-row md:items-end">
        <input type="hidden" name="tab" value={tab} />
        <TextField
          id="walker-q"
          name="q"
          type="search"
          label="Search"
          help="Name, email or phone."
          defaultValue={q}
        />
        <div>
          <Button type="submit" variant="secondary">
            Search
          </Button>
        </div>
      </form>
      <DataTable
        caption={`${tab === 'active' ? 'Active' : 'Inactive'} walkers (${rows.length})`}
        headers={
          tab === 'active'
            ? ['Walker', 'Walks done', 'Strikes', 'Can claim', 'Joined']
            : ['Walker', 'Walks done', 'Why inactive', 'Joined']
        }
        empty={
          q
            ? 'No walker matches that search.'
            : tab === 'active'
              ? 'No active walkers yet.'
              : 'No inactive walkers.'
        }
        rows={rows.map((w) => ({
          key: w.id,
          cells: [
            <span key="n" className="flex flex-col">
              <a href={`/admin/walkers/${w.id}`} className="font-bold underline underline-offset-4">
                {w.name}
              </a>
              {w.email ? <span className="text-secondary">{w.email}</span> : null}
              {w.phone ? <span className="text-secondary">{formatPhone(w.phone)}</span> : null}
            </span>,
            String(w.walks),
            ...(tab === 'active'
              ? [
                  w.activeStrikes ? (
                    <Badge key="st" tone={w.activeStrikes >= 2 ? 'warning' : 'neutral'}>
                      {w.activeStrikes}
                    </Badge>
                  ) : (
                    '0'
                  ),
                  w.claimBlock ? (
                    <Badge key="cb" tone="warning">
                      Blocked
                    </Badge>
                  ) : (
                    <Badge key="cb" tone="success">
                      Yes
                    </Badge>
                  ),
                ]
              : [
                  DEACTIVATION_LABEL[w.deactivationReason ?? ''] ??
                    w.deactivationReason ??
                    'Not given',
                ]),
            nyDate(w.joinedAt),
          ],
        }))}
      />
    </>
  )
}
