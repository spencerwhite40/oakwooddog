import type { ReactNode } from 'react'
import { Badge, Brand, GoldRule, ToastProvider, buttonClasses, cx } from '@opc/ui'
import { requireAdmin, takesWalks } from '@/lib/auth'
import { withService } from '@/lib/db'
import { adminNav } from '@/components/admin/nav'
import { getConfig } from '@/lib/config'

export const dynamic = 'force-dynamic'

/** Admin console shell: left rail and a top bar with the open-incident counter (wireframe skeleton, Admin console). */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const s = await requireAdmin()
  const openIncidents = await withService(async (c) =>
    Number(
      (await c.query(`select count(*)::int as n from public.incidents where status <> 'resolved'`))
        .rows[0]?.n ?? 0,
    ),
  ).catch(() => 0)
  const nav = adminNav((await getConfig()).solo.enabled)
  return (
    <ToastProvider>
      <header className="bg-inverse text-inverse">
        <div className="relative flex items-center gap-sm px-md py-sm md:gap-md">
          <Brand href="/admin" />
          <span className="hidden text-label uppercase text-accent md:inline">Admin</span>
          <span className="flex-1" />
          <a
            href="/admin/incidents"
            aria-label={`Open incidents: ${openIncidents}`}
            // On a phone the counter only shows when something is open; the menu has Incidents either way.
            className={cx(
              'min-h-tap items-center gap-sm text-button underline-offset-4 hover:underline',
              openIncidents > 0 ? 'inline-flex' : 'hidden md:inline-flex',
            )}
          >
            <span className="hidden md:inline">Open incidents</span>{' '}
            <Badge tone={openIncidents > 0 ? 'danger' : 'neutral'}>{openIncidents}</Badge>
          </a>
          {takesWalks(s) ? (
            <a
              href="/walker"
              className="inline-flex min-h-tap items-center whitespace-nowrap text-button uppercase underline-offset-4 hover:underline"
            >
              My walks
            </a>
          ) : null}
          <span className="hidden text-small md:inline">{s.firstName ?? s.email}</span>
          <form action="/signout" method="post" className="hidden md:block">
            <button type="submit" className={buttonClasses('ghost')}>
              <span className="whitespace-nowrap text-inverse">Sign out</span>
            </button>
          </form>
          <details className="group md:hidden">
            <summary
              aria-label="Menu"
              className="flex size-tap min-h-tap cursor-pointer list-none items-center justify-center rounded-control [&::-webkit-details-marker]:hidden"
            >
              <svg
                viewBox="0 0 24 24"
                className="size-icon-bar group-open:hidden"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
              <svg
                viewBox="0 0 24 24"
                className="hidden size-icon-bar group-open:block"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </summary>
            <nav
              aria-label="Admin menu"
              className="absolute inset-x-0 top-full z-40 flex max-h-[calc(100dvh-4.5rem)] flex-col gap-md overflow-y-auto border-t border-accent bg-inverse px-md pb-lg pt-sm shadow-float"
            >
              {nav.map((g) => (
                <div key={g.label}>
                  <p className="text-label uppercase text-accent">{g.label}</p>
                  <ul className="grid grid-cols-2">
                    {g.items.map((i) => (
                      <li key={i.href}>
                        <a
                          href={i.href}
                          className="flex min-h-tap items-center text-body text-inverse underline-offset-4 hover:underline"
                        >
                          {i.label}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              <form action="/signout" method="post">
                <button
                  type="submit"
                  className={cx(buttonClasses('ghost', 'md', true), 'text-inverse')}
                >
                  Sign out{s.firstName ? ` (${s.firstName})` : ''}
                </button>
              </form>
            </nav>
          </details>
        </div>
        <GoldRule />
      </header>
      <div className="flex min-h-screen bg-page">
        <nav
          aria-label="Admin"
          className="hidden w-1/5 shrink-0 border-r border-default bg-surface p-md md:block"
        >
          <ul className="flex flex-col gap-md">
            {nav.map((g) => (
              <li key={g.label}>
                <p className="text-label uppercase text-secondary">{g.label}</p>
                <ul className="flex flex-col">
                  {g.items.map((i) => (
                    <li key={i.href}>
                      <a
                        href={i.href}
                        className={cx(
                          'flex min-h-tap items-center rounded-control px-sm text-body hover:bg-accent-tint',
                        )}
                      >
                        {i.label}
                      </a>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </nav>
        <main id="main" className="flex min-w-0 flex-1 flex-col gap-lg px-md py-lg md:p-lg">
          {children}
        </main>
      </div>
    </ToastProvider>
  )
}
