'use client'

import { useState, useTransition } from 'react'
import { Button, Card, Select, TextField, useToast } from '@opc/ui'
import { inviteAdmin, removeAdmin, revokeInvite, setAdminRole } from '@/server/adminTeam'
import { ADMIN_ROLE_OPTIONS, CONFIRM_WORD, type AdminRole } from '@/server/adminRecordsTypes'
import { TypedConfirmButton } from './TypedConfirm'

/** D-17 invite: a pending invite and an email with a one-time link (dev outbox locally). */
export function InviteAdminForm() {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<AdminRole>('operations')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, start] = useTransition()
  const toast = useToast()
  return (
    <Card as="section" aria-labelledby="invite-admin" className="flex flex-col gap-md">
      <h2 id="invite-admin" className="text-heading">
        Invite an admin
      </h2>
      <form
        className="flex flex-col gap-md md:flex-row md:items-end"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          start(async () => {
            const r = await inviteAdmin({ email, role })
            if (!r.ok) return setErrors(r.fields ?? { email: r.message })
            setErrors({})
            toast.show(`Invite sent to ${email.trim()}`, 'success')
            setEmail('')
          })
        }}
      >
        <TextField id="invite-email" type="email" label="Email" required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} error={errors.email} />
        <Select id="invite-role" label="Role" required value={role} onChange={(e) => setRole(e.target.value as AdminRole)} options={ADMIN_ROLE_OPTIONS} error={errors.role} />
        <div>
          <Button type="submit" variant="primary" loading={pending}>
            Send invite
          </Button>
        </div>
      </form>
    </Card>
  )
}

export function RoleSelect({ userId, name, role }: { userId: string; name: string; role: AdminRole }) {
  const [value, setValue] = useState(role)
  const [pending, start] = useTransition()
  const toast = useToast()
  return (
    <form
      className="flex flex-col gap-xs md:flex-row md:items-end"
      onSubmit={(e) => {
        e.preventDefault()
        start(async () => {
          const r = await setAdminRole({ userId, role: value })
          toast.show(r.ok ? `${name}'s role saved` : r.message, r.ok ? 'success' : 'error')
          if (!r.ok) setValue(role)
        })
      }}
    >
      <Select id={`role-${userId}`} label={`Role for ${name}`} value={value} onChange={(e) => setValue(e.target.value as AdminRole)} options={ADMIN_ROLE_OPTIONS} />
      <div>
        <Button type="submit" variant="ghost" loading={pending} disabled={value === role}>
          Save role
        </Button>
      </div>
    </form>
  )
}

/** P-25 removal. The server refuses self removal, the last admin and the last business owner. */
export function RemoveAdminButton({ userId, name }: { userId: string; name: string }) {
  const toast = useToast()
  return (
    <TypedConfirmButton
      id={`remove-${userId}`}
      buttonLabel={`Remove ${name}`}
      title={`Remove ${name} from the team?`}
      word={CONFIRM_WORD.remove}
      confirmLabel="Remove admin"
      consequences={[`${name} can no longer sign in to the admin console.`, 'Their past changes stay in the audit log.', 'You can invite them again later.']}
      onConfirm={async (reason, confirm) => {
        const r = await removeAdmin({ userId, reason, confirm })
        if (r.ok) toast.show(`${name} was removed`, 'success')
        return r
      }}
    />
  )
}

export function RevokeInviteButton({ inviteId, email }: { inviteId: string; email: string }) {
  const [pending, start] = useTransition()
  const toast = useToast()
  return (
    <Button
      variant="ghost"
      loading={pending}
      onClick={() =>
        start(async () => {
          const r = await revokeInvite({ inviteId })
          toast.show(r.ok ? `Invite for ${email} cancelled` : r.message, r.ok ? 'success' : 'error')
        })
      }
    >
      Cancel invite for {email}
    </Button>
  )
}
