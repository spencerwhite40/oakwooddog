import type { Metadata } from 'next'
import { requireAdmin } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { withUser } from '@/lib/db'
import { CONFIG_KEYS, TEAM_ONLY, describeSection } from '@/server/adminConfigForm'
import { ConfigSectionForm } from '@/components/admin/ConfigSectionForm'
import { HolidayEditor } from '@/components/admin/HolidayEditor'

export const metadata: Metadata = { title: 'Pricing and settings', robots: { index: false } }

/**
 * D-18 pricing and settings (WP-2.10). Each section saves to the config table, which overlays the defaults in
 * @opc/config; the whole config is validated before anything is written and every change is audited.
 */
export default async function PricingAdmin() {
  const s = await requireAdmin()
  const cfg = await getConfig()
  const holidays = await withUser(
    s.userId,
    async (c) =>
      (
        await c.query(
          `select date::text as date, name from public.holidays where date >= current_date - 30 order by date`,
        )
      ).rows,
  )
  const prices = describeSection(cfg, 'prices')
  // The settings a solo business changes; the rest (walker pay, tracking, retention) sit under Advanced.
  const COMMON = ['surcharges', 'service', 'cancellation', 'recurring', 'credits'] as const
  const common = COMMON.map((k) => describeSection(cfg, k))
  const solo = cfg.solo.enabled
  const rest = CONFIG_KEYS.filter(
    (k) =>
      k !== 'prices' &&
      !(COMMON as readonly string[]).includes(k) &&
      !(solo && TEAM_ONLY.includes(k)),
  ).map((k) => describeSection(cfg, k))
  return (
    <>
      <div className="flex flex-col gap-xs">
        <h1 className="font-serif text-title">Pricing and settings</h1>
        <p className="text-body text-secondary">
          Changes apply to the next quote and to the public pricing page within a minute.
        </p>
      </div>
      <ConfigSectionForm section={prices} />
      <HolidayEditor
        holidays={holidays.map((h: { date: string; name: string }) => ({
          date: h.date,
          name: h.name,
          label: new Date(`${h.date}T12:00:00Z`).toLocaleDateString('en-US', {
            timeZone: 'UTC',
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }),
        }))}
      />
      {common.map((sec) => (
        <ConfigSectionForm key={sec.key} section={sec} collapsible />
      ))}
      <div className="flex flex-col gap-xs pt-md">
        <h2 className="text-heading">Advanced</h2>
        <p className="text-small text-secondary">
          {solo
            ? 'Tracking, alerts and record keeping. These rarely need to change. Walker pay, penalties, training and payouts are hidden while you are the only walker.'
            : 'Walker pay, tracking and record keeping. These rarely need to change.'}
        </p>
      </div>
      {rest.map((sec) => (
        <ConfigSectionForm key={sec.key} section={sec} collapsible />
      ))}
    </>
  )
}
