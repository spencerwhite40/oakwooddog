import { Card } from '@opc/ui'
import { requireRole } from '@/lib/auth'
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
  const prefs = await loadPrefs(s)
  return (
    <>
      <h1 className="font-serif text-title">Account</h1>
      <Card className="flex flex-col gap-xs">
        <p className="text-body font-bold">{s.firstName ?? 'Your profile'}</p>
        {s.email ? <p className="text-small text-secondary">{s.email}</p> : null}
        <a href="/forgot" className="text-body underline underline-offset-4">
          Change your password
        </a>
      </Card>
      <ul className="flex flex-col gap-sm">
        {LINKS.map((l) => (
          <li key={l.href}>
            <a href={l.href} className="block rounded-card border border-default bg-surface p-md hover:bg-accent-tint">
              <span className="block text-body font-bold">{l.label}</span>
              <span className="block text-small text-secondary">{l.body}</span>
            </a>
          </li>
        ))}
      </ul>
      <PrefsForm initial={prefs} kinds={OWNER_MUTABLE} />
      <form action="/signout" method="post">
        <button type="submit" className="min-h-tap text-body underline underline-offset-4">
          Sign out
        </button>
      </form>
    </>
  )
}
