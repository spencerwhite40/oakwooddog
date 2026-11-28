import 'server-only'
import { withUser } from '@/lib/db'
import type { AdminRole } from './adminRecordsTypes'

/** D-17 reads: the admin team and its open invites, as the signed-in admin under row-level security. */

export type TeamMember = { id: string; name: string; email: string | null; role: AdminRole; status: string; joinedAt: string; deactivatedAt: string | null }
export type PendingInvite = { id: string; email: string; role: AdminRole; invitedBy: string | null; expiresAt: string; expired: boolean; createdAt: string }

export async function loadTeam(adminId: string): Promise<{ me: { id: string; role: AdminRole }; members: TeamMember[]; invites: PendingInvite[] }> {
  return withUser(adminId, async (c) => {
    const members = (
      await c.query(
        `select id, first_name, last_name, email, coalesce(admin_role, 'owner')::text as admin_role, status::text, created_at, deactivated_at
           from public.profiles where role = 'admin' and deleted_at is null order by status = 'active' desc, first_name nulls last, email`,
      )
    ).rows
    const invites = (
      await c.query(
        `select i.id, i.email, i.admin_role::text, i.expires_at, i.created_at, i.expires_at <= now() as expired,
                nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') as invited_by
           from public.invites i left join public.profiles p on p.id = i.invited_by
          where i.role = 'admin' and i.accepted_at is null and i.revoked_at is null order by i.created_at desc`,
      )
    ).rows
    const mine = members.find((m) => m.id === adminId)
    return {
      me: { id: adminId, role: (mine?.admin_role ?? 'support') as AdminRole },
      members: members.map((m) => ({
        id: m.id,
        name: [m.first_name, m.last_name].filter(Boolean).join(' ') || m.email || 'No name',
        email: m.email,
        role: m.admin_role,
        status: m.status,
        joinedAt: new Date(m.created_at).toISOString(),
        deactivatedAt: m.deactivated_at ? new Date(m.deactivated_at).toISOString() : null,
      })),
      invites: invites.map((i) => ({
        id: i.id,
        email: i.email,
        role: i.admin_role,
        invitedBy: i.invited_by,
        expiresAt: new Date(i.expires_at).toISOString(),
        expired: i.expired,
        createdAt: new Date(i.created_at).toISOString(),
      })),
    }
  })
}
