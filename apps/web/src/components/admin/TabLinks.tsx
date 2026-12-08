import { cx } from '@opc/ui'

/** Server-rendered tabs as links (?tab=...), so each tab has its own address and works without script. */
export function TabLinks({ label, tabs, current }: { label: string; tabs: { key: string; href: string; label: string }[]; current: string }) {
  return (
    <nav aria-label={label}>
      <ul className="flex gap-xs overflow-x-auto border-b border-default">
        {tabs.map((t) => (
          <li key={t.key}>
            <a
              href={t.href}
              aria-current={t.key === current ? 'page' : undefined}
              className={cx('flex min-h-tap items-center whitespace-nowrap px-md text-body', t.key === current ? 'border-b-2 border-primary font-bold' : 'text-secondary hover:text-primary')}
            >
              {t.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
