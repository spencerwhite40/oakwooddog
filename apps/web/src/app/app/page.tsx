import { Card } from '@opc/ui'
import { requireRole } from '@/lib/auth'

/** O-01 owner home. Phase 2 builds it out (next walk, plan, latest update, intake progress). */
export default async function OwnerHome() {
  const s = await requireRole('owner')
  return (
    <main id="main" className="mx-auto flex max-w-content flex-col gap-lg px-md py-xl">
      <h1 className="font-serif text-title">Hi{s.firstName ? `, ${s.firstName}` : ''}</h1>
      <Card className="flex flex-col gap-sm">
        <p className="text-body">Your account is ready. Next, tell us about your dog so we can set up your meet and greet.</p>
      </Card>
      <form action="/signout" method="post">
        <button type="submit" className="min-h-tap text-body underline underline-offset-4">
          Sign out
        </button>
      </form>
    </main>
  )
}
