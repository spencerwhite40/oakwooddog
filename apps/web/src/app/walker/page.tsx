import { Card } from '@opc/ui'
import { requireRole } from '@/lib/auth'

/** Walker home. Phase 3 builds the board, schedule and earnings. */
export default async function WalkerHome() {
  const s = await requireRole('walker')
  return (
    <main id="main" className="mx-auto flex max-w-content flex-col gap-lg px-md py-xl">
      <h1 className="font-serif text-title">Hi{s.firstName ? `, ${s.firstName}` : ''}</h1>
      <Card>
        <p className="text-body">
          {s.status === 'pending' ? 'We are reviewing your application. We will email you when you are approved.' : 'Your walker account is ready.'}
        </p>
      </Card>
      <form action="/signout" method="post">
        <button type="submit" className="min-h-tap text-body underline underline-offset-4">
          Sign out
        </button>
      </form>
    </main>
  )
}
