import type { Metadata } from 'next'
import { Banner } from '@opc/ui'
import { has } from '@/lib/env'
import { loadInvite } from '@/server/acceptInvite'
import { ADMIN_ROLE_LABEL } from '@/server/adminRecordsTypes'
import { InviteForm } from '@/components/auth/InviteForm'

export const metadata: Metadata = { title: 'Accept your invite', robots: { index: false } }
export const dynamic = 'force-dynamic'

const nyDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium' })

/** A-13 accept invite: an admin or an approved walker joins from the emailed link. */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const v = await loadInvite(token)
  if (v.state !== 'open') {
    return (
      <>
        <h1 className="font-serif text-title">{v.state === 'used' ? 'This invite was already used' : v.state === 'expired' ? 'This invite has expired' : 'This invite link is not valid'}</h1>
        <p className="text-body">
          {v.state === 'used' ? (
            <>
              Your account is ready.{' '}
              <a href="/signin" className="underline underline-offset-4">
                Sign in
              </a>
              .
            </>
          ) : (
            'Ask the person who invited you to send a new one.'
          )}
        </p>
      </>
    )
  }
  const what = v.role === 'admin' ? `the Oakwood Pet Care team as ${ADMIN_ROLE_LABEL[v.adminRole ?? 'support']}` : 'Oakwood Pet Care as a walker'
  const mismatch = v.signedInAs && v.signedInAs.toLowerCase() !== v.email.toLowerCase()
  return (
    <>
      <div className="flex flex-col gap-xs">
        <h1 className="font-serif text-title">Join {v.role === 'admin' ? 'the team' : 'as a walker'}</h1>
        <p className="text-body">
          {v.inviter ? `${v.inviter} invited you` : 'You are invited'} to join {what}. The link works until {nyDate(v.expiresAt)}.
        </p>
      </div>
      {mismatch ? (
        <Banner tone="warning">
          You are signed in as {v.signedInAs}, but this invite is for {v.email}. Sign out first, then open the link again.
        </Banner>
      ) : (
        <InviteForm
          token={token}
          email={v.email}
          signedIn={Boolean(v.signedInAs)}
          needsPassword={has.supabaseAuth()}
          cta={v.signedInAs ? 'Accept invite' : 'Create account and join'}
        />
      )}
    </>
  )
}
