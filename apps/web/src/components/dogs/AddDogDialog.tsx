'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus } from 'lucide-react'
import { Banner, BottomSheet, Button, Icon, Modal, TextField, cx } from '@opc/ui'
import { SIZE_WORDS, sizeClassForWeight } from '@opc/core/schemas'
import { addDogAction } from '@/server/intakeActions'
import type { Errors } from './forms'
import { uploadDogFile } from './upload'

function usePhone() {
  const [phone, setPhone] = useState(false)
  useEffect(() => {
    const m = window.matchMedia('(max-width: 767px)')
    const on = () => setPhone(m.matches)
    on()
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return phone
}

const errorsOf = (r: object): Errors => (('errors' in r ? r.errors : undefined) as Errors | undefined) ?? {}

/**
 * P-10 Add a dog: name, weight (the size shows), birth date and one photo. The full profile is
 * finished later on the dog's page. Modal on desktop, bottom sheet on phones.
 */
export function AddDogDialog({ open, onClose, afterAdd = 'profile' }: { open: boolean; onClose: () => void; afterAdd?: 'profile' | 'stay' }) {
  const router = useRouter()
  const phone = usePhone()
  const fileRef = useRef<HTMLInputElement>(null)
  const [v, setV] = useState({ name: '', weightLb: '', birthDate: '' })
  const [file, setFile] = useState<File | null>(null)
  const [errors, setErrors] = useState<Errors>({})
  const [message, setMessage] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const size = sizeClassForWeight(Number(v.weightLb))

  function reset() {
    setV({ name: '', weightLb: '', birthDate: '' })
    setFile(null)
    setErrors({})
    setMessage(null)
  }

  async function submit() {
    setPending(true)
    setMessage(null)
    const r = await addDogAction(v)
    if (!r.ok) {
      setPending(false)
      setErrors(errorsOf(r))
      setMessage(r.message)
      return
    }
    if (file) {
      const up = await uploadDogFile(r.data.id, 'photo', file)
      if (!up.ok) setMessage(`${v.name} was added, but the photo did not upload: ${up.message}`)
    }
    setPending(false)
    reset()
    onClose()
    if (afterAdd === 'profile') router.push(`/app/dogs/${r.data.id}`)
    else router.refresh()
  }

  const Dialog = phone ? BottomSheet : Modal
  return (
    <Dialog
      open={open}
      onClose={() => {
        reset()
        onClose()
      }}
      title="Add a dog"
      description="Start with the basics. You can finish the full profile later."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={pending} loadingLabel="Adding">
            Add dog
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-md"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {message ? <Banner tone="error">{message}</Banner> : null}
        <TextField label="Name" required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} error={errors.name} />
        <div className="flex flex-col gap-xs">
          <TextField
            label="Weight in pounds"
            type="number"
            inputMode="numeric"
            min={1}
            max={250}
            required
            value={v.weightLb}
            onChange={(e) => setV({ ...v, weightLb: e.target.value })}
            error={errors.weightLb}
          />
          <p className="text-small text-secondary" aria-live="polite">
            Size: <span className="font-bold text-primary">{size ? SIZE_WORDS[size] : 'shows once you enter a weight'}</span>
          </p>
        </div>
        <TextField
          label="Birth date"
          type="date"
          help="A good guess is fine."
          required
          max={new Date().toISOString().slice(0, 10)}
          value={v.birthDate}
          onChange={(e) => setV({ ...v, birthDate: e.target.value })}
          error={errors.birthDate}
        />
        <div className="flex flex-col gap-xs">
          <span className="text-body font-bold text-primary">Photo</span>
          <span className="text-small text-secondary">Optional. A clear photo helps your walker know them at a glance.</span>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/heic,image/heif,.heic,.heif"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          <div className="flex flex-wrap items-center gap-sm">
            <Button variant="secondary" onClick={() => fileRef.current?.click()}>
              {file ? 'Choose another photo' : 'Choose a photo'}
            </Button>
            {file ? <span className="text-small">{file.name}</span> : null}
          </div>
        </div>
        <button type="submit" className="sr-only" tabIndex={-1}>
          Add dog
        </button>
      </form>
    </Dialog>
  )
}

/** The O-08 add tile: opens P-10, or says why not at the household limit. */
export function AddDogTile({ disabled, limit }: { disabled: boolean; limit: number }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen(true)}
        className={cx(
          'flex min-h-tap w-full flex-col items-center justify-center gap-sm rounded-card border border-control bg-surface p-xl text-center text-primary',
          'outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
          disabled ? 'cursor-not-allowed bg-page text-secondary' : 'hover:bg-accent-tint',
        )}
      >
        <span className="flex size-2xl items-center justify-center rounded-full bg-accent-tint">
          <Icon icon={Plus} size="bar" />
        </span>
        <span className="text-heading">Add a dog</span>
        <span className="text-small text-secondary">{disabled ? `You have ${limit} dogs, the most one account can hold. Archive one to add another.` : 'Name, size, age and a photo.'}</span>
      </button>
      <AddDogDialog open={open} onClose={() => setOpen(false)} />
    </>
  )
}
