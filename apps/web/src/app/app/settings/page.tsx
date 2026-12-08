import { ChevronRight } from 'lucide-react'
import { Card, Icon } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { OWNER_MUTABLE, loadPrefs } from '@/server/notifications'
import { PrefsForm } from '@/components/notifications/PrefsForm'

const LINKS = [
  { href: '/app/household', label: 'Household and home access', body: 'Address, emergency contact, vet, and how your walker gets in.' },
  { href: '/app/dogs', label: 'Dogs', body: 'Profiles, photos, care notes and vaccine records.' },
  { href: '/app/walkers', label: 'My walkers', body: 'Walkers who have walked your dogs, and anyone you blocked.' },
  { href: '/app/notifications', label: 'Notifications', body: 'Every update we sent you, newest first.' },
  { href: '/app/billing', label: 'Billing', body: 'Cards, plan charges and receipts.' },
  { href: '/app/credit', label: 'Credit', body: 'Your balance and how it was earned and used.' },
  { href: '/app/settings/privacy', label: 'Privacy', body: 'Download your data or delete your account.' },
  { href: '/app/help', label: 'Help', body: 'Answers, and a way to reach us.' },
] as const

/** O-15 Account hub: profile, password, links, and notification preferences (WP-5.2). */
export default async function AccountPage() {
  const s = await requireRole('owner')
  const [prefs, cfg] = await Promise.all([loadPrefs(s), getConfig()])
  // With one walker there is nobody to choose between or block, so the walkers page stays out of the way.
  const links = cfg.solo.enabled ? LINKS.filter((l) => l.href !== '/app/walkers') : LINKS
  return (
    <>
      <h1 className="font-serif text-title">Account</h1>
      <Card className="flex flex-col gap-xs">
        <p className="text-body font-bold">{s.firstName ?? 'Your profile'}</p>
        {s.email ? <p className="text-small text-secondary">{s.email}</p> : null}
        <a href="/forgot" className="inline-flex min-h-tap items-center self-start text-body underline underline-offset-4">
          Change your password
        </a>
      </Card>
      <ul className="flex flex-col divide-y divide-default overflow-hidden rounded-card border border-default bg-surface">
        {links.map((l) => (
          <li key={l.href}>
            <a href={l.href} className="flex min-h-tap items-center gap-md px-md py-sm hover:bg-accent-tint">
              <span className="flex flex-1 flex-col">
                <span className="text-body font-bold">{l.label}</span>
                <span className="text-small text-secondary">{l.body}</span>
              </span>
              <Icon icon={ChevronRight} className="shrink-0 text-secondary" />
            </a>
          </li>
        ))}
      </ul>
      <PrefsForm initial={prefs} kinds={OWNER_MUTABLE} showPush={false} />
      <form action="/signout" method="post">
        <button type="submit" className="min-h-tap text-body text-secondary underline underline-offset-4">
          Sign out
        </button>
      </form>
    </>
  )
}
