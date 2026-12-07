import type { ReactNode } from 'react'
import { Badge, Brand, GoldRule, ToastProvider, buttonClasses, cx } from '@opc/ui'
import { requireAdmin } from '@/lib/auth'
import { withService } from '@/lib/db'
import { ADMIN_NAV } from '@/components/admin/nav'

export const dynamic = 'force-dynamic'

/** Admin console shell: left rail and a top bar with the open-incident counter (wireframe skeleton, Admin console). */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const s = await requireAdmin()
  const openIncidents = await withService(
    async (c) => Number((await c.query(`select count(*)::int as n from public.incidents where status <> 'resolved'`)).rows[0]?.n ?? 0),
  ).catch(() => 0)
  return (
    <ToastProvider>
      <header className="bg-inverse text-inverse">
        <div className="flex items-center gap-md px-md py-sm">
          <Brand href="/admin" name="Oakwood Pet Care admin" />
          <span className="flex-1" />
          <a href="/admin" className="inline-flex min-h-tap items-center gap-sm text-button underline-offset-4 hover:underline">
            Open incidents <Badge tone={openIncidents > 0 ? 'danger' : 'neutral'}>{openIncidents}</Badge>
          </a>
          <span className="hidden text-small md:inline">{s.firstName ?? s.email}</span>
          <form action="/signout" method="post">
            <button type="submit" className={`${buttonClasses('ghost')} px-sm md:px-lg`}>
              <span className="whitespace-nowrap text-inverse">Sign out</span>
            </button>
          </form>
        </div>
        <GoldRule />
      </header>
      <div className="flex min-h-screen bg-page">
        <nav aria-label="Admin" className="hidden w-1/5 shrink-0 border-r border-default bg-surface p-md md:block">
          <ul className="flex flex-col gap-md">
            {ADMIN_NAV.map((g) => (
              <li key={g.label}>
                <p className="text-label uppercase text-secondary">{g.label}</p>
                <ul className="flex flex-col">
                  {g.items.map((i) => (
                    <li key={i.href}>
                      <a href={i.href} className={cx('flex min-h-tap items-center rounded-control px-sm text-body hover:bg-accent-tint')}>
                        {i.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </nav>
        <main id="main" className="flex min-w-0 flex-1 flex-col gap-lg p-lg">
          {children}
        </main>
      </div>
    </ToastProvider>
  )
}
