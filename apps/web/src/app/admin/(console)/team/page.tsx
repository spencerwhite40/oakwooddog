import type { Metadata } from 'next'
import { Badge, Banner, Button, Card, TextField } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { loadTeam } from '@/server/adminTeamData'
import { ADMIN_ROLE_LABEL } from '@/server/adminRecordsTypes'
import { DataTable, nyDate } from '@/components/admin/DataTable'
import { demoDataSummary, purgeDemoDataAction } from '@/server/adminDemoData'
import {
  InviteAdminForm,
  RemoveAdminButton,
  RevokeInviteButton,
  RoleSelect,
} from '@/components/admin/TeamActions'

export const metadata: Metadata = { title: 'Team and roles', robots: { index: false } }

/**
 * D-17 team and roles. Every admin can see the team; only a business owner can invite, change roles or remove.
 * Nobody can remove themselves, the last admin or the last business owner (checked in SQL).
 */
const TABLE_WORDS: Record<string, [string, string]> = {
  profiles: ['account', 'accounts'],
  households: ['household', 'households'],
  dogs: ['dog', 'dogs'],
  dog_files: ['dog photo or record', 'dog photos and records'],
  shifts: ['walk', 'walks'],
  walk_updates: ['walk update', 'walk updates'],
  chat_threads: ['chat', 'chats'],
  dog_ratings: ['dog note', 'dog notes'],
  walker_ratings: ['rating', 'ratings'],
  strikes: ['strike', 'strikes'],
  incidents: ['incident', 'incidents'],
  admin_tasks: ['task', 'tasks'],
  access_reveals: ['access log entry', 'access log entries'],
}
const tableWords = (k: string, n: number) =>
  `${n} ${TABLE_WORDS[k]?.[n === 1 ? 0 : 1] ?? k.replace(/_/g, ' ')}`

export default async function TeamAdmin({
  searchParams,
}: {
  searchParams: Promise<{ demo?: string; why?: string; n?: string }>
}) {
  const s = await requireAdmin()
  const q = await searchParams
  const { me, members, invites } = await loadTeam(s.userId)
  const canManage = me.role === 'owner'
  const demo = await demoDataSummary()
  return (
    <>
      <div className="flex flex-col gap-xs">
        <h1 className="font-serif text-title">Team and roles</h1>
        <p className="text-body text-secondary">
          {canManage
            ? 'Business owners can invite admins, change roles and remove people.'
            : 'Only a business owner can change the team. Ask one if something here needs to change.'}
        </p>
      </div>
      <section id="demo" aria-label="Demo data" className="flex flex-col gap-sm">
        {q.demo === 'removed' ? (
          <Banner tone="success" title="Demo data removed">
            {q.n ?? 'The'} demo accounts and everything tied to them are gone. Your schedule,
            customers and reports now show real activity only.
          </Banner>
        ) : null}
        {q.demo === 'error' ? (
          <Banner tone="error" title="Nothing was removed">
            {q.why ?? 'Something went wrong. Try again.'}
          </Banner>
        ) : null}
        {q.demo === 'confirm' ? (
          <Banner tone="warning" title="Type REMOVE to confirm">
            Nothing was removed.
          </Banner>
        ) : null}
        {q.demo === 'owner' ? (
          <Banner tone="warning" title="Only a business owner can do this">
            Nothing was removed.
          </Banner>
        ) : null}
        {demo ? (
          <Card className="flex flex-col gap-sm">
            <h2 className="text-heading">Demo data before launch</h2>
            <p className="text-body">
              The test setup left {demo.people} demo account{demo.people === 1 ? '' : 's'} and{' '}
              {demo.households} demo household{demo.households === 1 ? '' : 's'}. Remove them before
              your first real customer so the schedule, customers and reports start clean.
            </p>
            <p className="text-small text-secondary">
              This removes{' '}
              {Object.entries(demo.rows)
                .sort((a, b) => b[1] - a[1])
                .map(([k, n]) => tableWords(k, n))
                .join(', ')}
              . Only accounts made by the test setup are touched: admins and every real customer
              stay as they are. It cannot be undone.
            </p>
            {canManage ? (
              <form
                action={purgeDemoDataAction}
                className="flex flex-col gap-sm md:flex-row md:items-end"
              >
                <TextField
                  id="demo-confirm"
                  name="confirm"
                  label="Type REMOVE to confirm"
                  autoComplete="off"
                />
                <div>
                  <Button type="submit" variant="danger">
                    Remove demo data
                  </Button>
                </div>
              </form>
            ) : (
              <p className="text-small">A business owner can remove it from this page.</p>
            )}
          </Card>
        ) : null}
      </section>
      {canManage ? <InviteAdminForm /> : null}
      <DataTable
        caption={`Admins (${members.filter((m) => m.status === 'active').length} active)`}
        headers={canManage ? ['Name', 'Role', 'Joined', 'Actions'] : ['Name', 'Role', 'Joined']}
        rows={members.map((m) => {
          const active = m.status === 'active'
          const self = m.id === me.id
          const cells = [
            <span key="n" className="flex flex-col">
              <span className="font-bold">
                {m.name}
                {self ? ' (you)' : ''}
              </span>
              {m.email ? <span className="text-secondary">{m.email}</span> : null}
              {!active ? (
                <Badge tone="neutral">
                  {m.deactivatedAt ? `Removed ${nyDate(m.deactivatedAt)}` : m.status}
                </Badge>
              ) : null}
            </span>,
            canManage && active ? (
              <RoleSelect key="r" userId={m.id} name={m.name} role={m.role} />
            ) : (
              ADMIN_ROLE_LABEL[m.role]
            ),
            nyDate(m.joinedAt),
          ]
          if (canManage)
            cells.push(
              active && !self ? <RemoveAdminButton key="x" userId={m.id} name={m.name} /> : '',
            )
          return { key: m.id, cells }
        })}
      />
      <DataTable
        caption="Open invites"
        headers={
          canManage
            ? ['Email', 'Role', 'Sent', 'Expires', 'Action']
            : ['Email', 'Role', 'Sent', 'Expires']
        }
        empty="No open invites."
        rows={invites.map((i) => {
          const cells = [
            i.email,
            ADMIN_ROLE_LABEL[i.role],
            `${nyDate(i.createdAt)}${i.invitedBy ? ` by ${i.invitedBy}` : ''}`,
            i.expired ? (
              <Badge key="e" tone="warning">
                Expired
              </Badge>
            ) : (
              nyDate(i.expiresAt)
            ),
          ]
          if (canManage) cells.push(<RevokeInviteButton key="x" inviteId={i.id} email={i.email} />)
          return { key: i.id, cells }
        })}
      />
    </>
  )
}
