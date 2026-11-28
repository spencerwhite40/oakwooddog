import 'server-only'
import { withUser } from '@/lib/db'

/** D-12 queue reads. Admin session through RLS (both tables let admins read). */

export type ExportRow = {
  id: string
  name: string
  email: string | null
  role: string
  status: string
  requestedAt: string
  processedAt: string | null
  expiresAt: string | null
  downloadedAt: string | null
  accountStatus: string
}

export type DeletionRow = {
  id: string
  label: string
  role: string
  reason: string | null
  confirmedAt: string | null
  eraseAfter: string | null
  completedAt: string | null
  refundCents: number
  holdReason: string | null
  heldAt: string | null
  due: boolean
  openTasks: number
}

export async function loadDataRequests(adminId: string): Promise<{ exports: ExportRow[]; deletions: DeletionRow[] }> {
  return withUser(adminId, async (c) => {
    const exports = (
      await c.query(
        `select e.id, e.status, e.requested_at, e.processed_at, e.expires_at, e.downloaded_at, p.role::text as role, p.status::text as account_status,
                coalesce(nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), ''), 'Erased account') as name, p.email
           from public.data_export_requests e join public.profiles p on p.id = e.user_id
          where e.status in ('requested', 'ready') or e.requested_at > now() - interval '30 days'
          order by (e.status = 'requested') desc, e.requested_at desc limit 100`,
      )
    ).rows.map(
      (r): ExportRow => ({
        id: r.id,
        name: r.name,
        email: r.email,
        role: r.role,
        status: r.status,
        requestedAt: new Date(r.requested_at).toISOString(),
        processedAt: r.processed_at ? new Date(r.processed_at).toISOString() : null,
        expiresAt: r.expires_at ? new Date(r.expires_at).toISOString() : null,
        downloadedAt: r.downloaded_at ? new Date(r.downloaded_at).toISOString() : null,
        accountStatus: r.account_status,
      }),
    )
    const deletions = (
      await c.query(
        `select d.id, coalesce(d.role, p.role)::text as role, d.reason, d.confirmed_at, d.erase_after, d.completed_at, d.refund_cents, d.hold_reason, d.held_at,
                coalesce(nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), ''), case when p.role = 'walker' then 'walker ' else 'account ' end || left(p.id::text, 8)) as label,
                d.completed_at is null and d.hold_reason is null and d.erase_after <= now() as due,
                (select count(*)::int from public.admin_tasks t join public.households h on h.id = t.household_id
                  where h.owner_id = d.user_id and t.kind = 'credit_refund' and t.status = 'open') as open_tasks
           from public.deletion_requests d join public.profiles p on p.id = d.user_id
          where d.completed_at is null or d.completed_at > now() - interval '90 days'
          order by (d.completed_at is null) desc, d.erase_after nulls last limit 100`,
      )
    ).rows.map(
      (r): DeletionRow => ({
        id: r.id,
        label: r.label,
        role: r.role,
        reason: r.reason,
        confirmedAt: r.confirmed_at ? new Date(r.confirmed_at).toISOString() : null,
        eraseAfter: r.erase_after ? new Date(r.erase_after).toISOString() : null,
        completedAt: r.completed_at ? new Date(r.completed_at).toISOString() : null,
        refundCents: Number(r.refund_cents ?? 0),
        holdReason: r.hold_reason,
        heldAt: r.held_at ? new Date(r.held_at).toISOString() : null,
        due: r.due === true,
        openTasks: Number(r.open_tasks ?? 0),
      }),
    )
    return { exports, deletions }
  })
}
