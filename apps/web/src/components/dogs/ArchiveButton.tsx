'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Banner, Button, Modal } from '@opc/ui'
import { archiveDogAction } from '@/server/intakeActions'

/** Archive (with a confirm) or restore a dog. Archived dogs keep their history and can come back. */
export function ArchiveButton({ dogId, dogName, archived }: { dogId: string; dogName: string; archived: boolean }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run(next: boolean) {
    setPending(true)
    setError(null)
    const r = await archiveDogAction(dogId, next)
    setPending(false)
    if (!r.ok) return setError(r.message)
    setOpen(false)
    if (next) router.push('/app/dogs')
    else router.refresh()
  }

  if (archived) {
    return (
      <div className="flex flex-col gap-xs">
        {error ? <Banner tone="error">{error}</Banner> : null}
        <div>
          <Button variant="secondary" loading={pending} onClick={() => run(false)}>
            Restore {dogName}
          </Button>
        </div>
      </div>
    )
  }
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        Archive {dogName}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={`Archive ${dogName}?`}
        description={`${dogName} will no longer show for booking. Walk history stays, and you can restore the profile from the Dogs page.`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Keep {dogName}
            </Button>
            <Button variant="danger" loading={pending} onClick={() => run(true)}>
              Archive {dogName}
            </Button>
          </>
        }
      >
        {error ? <Banner tone="error">{error}</Banner> : null}
      </Modal>
    </>
  )
}
