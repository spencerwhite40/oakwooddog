import type { Metadata } from 'next'
import { Badge } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { loadTeam } from '@/server/adminTeamData'
import { ADMIN_ROLE_LABEL } from '@/server/adminRecordsTypes'
import { DataTable, nyDate } from '@/components/admin/DataTable'
import { InviteAdminForm, RemoveAdminButton, RevokeInviteButton, RoleSelect } from '@/components/admin/TeamActions'

export const metadata: Metadata = { title: 'Team and roles', robots: { index: false } }

/**
 * D-17 team and roles. Every admin can see the team; only a business owner can invite, change roles or remove.
 * Nobody can remove themselves, the last admin or the last business owner (checked in SQL).
 */
export default async function TeamAdmin() {
  const s = await requireAdmin()
  const { me, members, invites } = await loadTeam(s.userId)
  const canManage = me.role === 'owner'
  return (
    <>
      <div className="flex flex-col gap-xs">
        <h1 className="font-serif text-title">Team and roles</h1>
        <p className="text-body text-secondary">
          {canManage ? 'Business owners can invite admins, change roles and remove people.' : 'Only a business owner can change the team. Ask one if something here needs to change.'}
        </p>
      </div>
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
              {!active ? <Badge tone="neutral">{m.deactivatedAt ? `Removed ${nyDate(m.deactivatedAt)}` : m.status}</Badge> : null}
            </span>,
            canManage && active ? <RoleSelect key="r" userId={m.id} name={m.name} role={m.role} /> : ADMIN_ROLE_LABEL[m.role],
            nyDate(m.joinedAt),
          ]
          if (canManage) cells.push(active && !self ? <RemoveAdminButton key="x" userId={m.id} name={m.name} /> : '')
          return { key: m.id, cells }
        })}
      />
      <DataTable
        caption="Open invites"
        headers={canManage ? ['Email', 'Role', 'Sent', 'Expires', 'Action'] : ['Email', 'Role', 'Sent', 'Expires']}
        empty="No open invites."
        rows={invites.map((i) => {
          const cells = [
            i.email,
            ADMIN_ROLE_LABEL[i.role],
            `${nyDate(i.createdAt)}${i.invitedBy ? ` by ${i.invitedBy}` : ''}`,
            i.expired ? <Badge key="e" tone="warning">Expired</Badge> : nyDate(i.expiresAt),
          ]
          if (canManage) cells.push(<RevokeInviteButton key="x" inviteId={i.id} email={i.email} />)
          return { key: i.id, cells }
        })}
      />
    </>
  )
}
