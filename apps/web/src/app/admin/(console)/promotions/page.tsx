import type { Metadata } from 'next'
import { formatCents, promotionStatus } from '@opc/core'
import { Badge, buttonClasses, type BadgeTone } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { withUser } from '@/lib/db'
import { PROMOTION_SELECT, toRule, type PromotionRow } from '@/server/adminQuote'
import { rowToForm, type PromotionFormValues } from '@/server/adminPromotionForm'
import { DataTable, nyDateTime } from '@/components/admin/DataTable'
import { EndPromotionButton, PromotionForm } from '@/components/admin/PromotionForm'

export const metadata: Metadata = { title: 'Promotions', robots: { index: false } }

const STATUS: Record<ReturnType<typeof promotionStatus>, { label: string; tone: BadgeTone }> = {
  running: { label: 'Running', tone: 'success' },
  scheduled: { label: 'Scheduled', tone: 'accent' },
  ended: { label: 'Ended', tone: 'neutral' },
  used_up: { label: 'Fully used', tone: 'warning' },
}
const SERVICES = [
  { value: 'walk30' as const, label: '30-minute walk' },
  { value: 'walk60' as const, label: '60-minute walk' },
  { value: 'checkin15' as const, label: '15-minute check-in' },
]
const TIERS = [
  { value: 'one_off' as const, label: 'One-off visits' },
  { value: 'recurring' as const, label: 'Plan visits' },
]
const BLANK: PromotionFormValues = { code: '', name: '', kind: 'percent', value: '', services: [], tiers: [], startsAt: '', endsAt: '', maxRedemptions: '', newCustomersOnly: false }

/** D-19 promotions (WP-2.10): codes owners enter at booking. Create, edit and end; every change is audited. */
export default async function PromotionsAdmin({ searchParams }: { searchParams: Promise<{ edit?: string; new?: string }> }) {
  const s = await requireAdmin()
  const q = await searchParams
  const rows = await withUser(s.userId, async (c) => (await c.query(`${PROMOTION_SELECT} order by p.created_at desc limit 300`)).rows as PromotionRow[])
  const now = new Date()
  const editing = q.edit ? rows.find((r) => r.id === q.edit) : undefined
  const showForm = Boolean(editing) || q.new === '1'
  const serviceLabel = (codes: string[]) => (codes.length ? codes.map((c) => SERVICES.find((x) => x.value === c)?.label ?? c).join(', ') : 'All services')
  const tierLabel = (t: string[]) => (t.length === 1 ? (t[0] === 'recurring' ? 'Plans only' : 'One-off only') : 'One-off and plans')

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-md">
        <h1 className="font-serif text-title">Promotions</h1>
        {showForm ? null : (
          <a href="/admin/promotions?new=1" className={buttonClasses('primary')}>
            New promotion
          </a>
        )}
      </div>
      {showForm ? <PromotionForm key={editing?.id ?? 'new'} initial={editing ? rowToForm(editing) : BLANK} serviceOptions={SERVICES} tierOptions={TIERS} /> : null}
      <DataTable
        caption="All promotions"
        headers={['Code', 'Discount', 'Covers', 'Dates', 'Redeemed', 'Status', '']}
        empty="No promotions yet. Create one to give owners a code at booking."
        rows={rows.map((r) => {
          const st = STATUS[promotionStatus(toRule(r), now)]
          return {
            key: r.id,
            cells: [
              <span key="c" className="flex flex-col">
                <span className="font-bold">{r.code}</span>
                <span className="text-secondary">{r.name}</span>
              </span>,
              r.kind === 'percent' ? `${r.value}% off` : `${formatCents(r.value)} off`,
              <span key="v" className="flex flex-col">
                <span>{serviceLabel(r.service_codes)}</span>
                <span className="text-secondary">
                  {tierLabel(r.tiers)}
                  {r.new_customers_only ? ', new customers' : ''}
                </span>
              </span>,
              <span key="d" className="flex flex-col">
                <span>From {r.starts_at ? nyDateTime(new Date(r.starts_at).toISOString()) : 'creation'}</span>
                <span>{r.ends_at ? `Until ${nyDateTime(new Date(r.ends_at).toISOString())}` : 'No end date'}</span>
              </span>,
              `${r.redeemed_count}${r.max_redemptions != null ? ` of ${r.max_redemptions}` : ''}`,
              <Badge key="s" tone={st.tone}>
                {st.label}
              </Badge>,
              <span key="a" className="flex flex-wrap gap-xs">
                <a href={`/admin/promotions?edit=${r.id}`} className={buttonClasses('ghost')}>
                  Edit {r.code}
                </a>
                {st.label === 'Running' || st.label === 'Scheduled' ? <EndPromotionButton id={r.id} code={r.code} /> : null}
              </span>,
            ],
          }
        })}
      />
    </>
  )
}
