import 'server-only'
import { withUser } from '@/lib/db'

export type LedgerRow = {
  id: number
  householdId: string
  ownerName: string
  deltaCents: number
  reason: string
  note: string | null
  by: string | null
  createdAt: string
}
export type HouseholdOption = { id: string; label: string; balanceCents: number }

/** D-08 reads: the newest ledger rows, and every household with its balance for the grant form. */
export async function loadCreditScreen(adminId: string, householdId?: string): Promise<{ ledger: LedgerRow[]; households: HouseholdOption[] }> {
  return withUser(adminId, async (c) => {
    const ledger = (
      await c.query(
        `select l.id, l.household_id, l.delta_cents, l.reason::text, l.note, l.created_at,
           coalesce(nullif(trim(concat_ws(' ', o.first_name, o.last_name)), ''), o.email) as owner_name,
           coalesce(nullif(trim(concat_ws(' ', a.first_name, a.last_name)), ''), a.email) as by_name
         from public.credit_ledger l
         join public.households h on h.id = l.household_id
         join public.profiles o on o.id = h.owner_id
         left join public.profiles a on a.id = l.created_by
         where $1::uuid is null or l.household_id = $1::uuid
         order by l.id desc limit 200`,
        [householdId ?? null],
      )
    ).rows
    const households = (
      await c.query(
        `select h.id, coalesce(nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''), p.email, 'No name') || coalesce(' (' || p.email || ')', '') as label,
           public.credit_balance(h.id) as balance
         from public.households h join public.profiles p on p.id = h.owner_id and p.role = 'owner'
         order by label limit 1000`,
      )
    ).rows
    return {
      ledger: ledger.map((r) => ({
        id: Number(r.id),
        householdId: r.household_id,
        ownerName: r.owner_name,
        deltaCents: r.delta_cents,
        reason: r.reason,
        note: r.note,
        by: r.by_name,
        createdAt: new Date(r.created_at).toISOString(),
      })),
      households: households.map((h) => ({ id: h.id, label: h.label, balanceCents: h.balance })),
    }
  })
}
