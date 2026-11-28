'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { FileText, ImagePlus } from 'lucide-react'
import { Banner, Button, Icon } from '@opc/ui'
import { MAX_PHOTOS_PER_DOG, MAX_RECORDS_PER_DOG, MIN_PHOTOS_PER_DOG, type DogFileKind } from '@opc/core/schemas'
import { deleteFileAction } from '@/server/intakeActions'
import type { FileView } from './forms'
import { uploadDogFile } from './upload'

type Props = {
  dogId: string
  dogName: string
  kind: DogFileKind
  files: FileView[]
  /** Called after any change, before the page refreshes. */
  onChange?: () => void
}

const ACCEPT: Record<DogFileKind, string> = {
  photo: 'image/jpeg,image/png,image/heic,image/heif,.heic,.heif',
  vaccine_record: 'application/pdf,image/jpeg,image/png,image/heic,image/heif,.heic,.heif,.pdf',
}

/** Thumbnails with replace and delete, and an add button (WP-2.4). Shown through short-lived signed URLs. */
export function DogFiles({ dogId, dogName, kind, files, onChange }: Props) {
  const router = useRouter()
  const addRef = useRef<HTMLInputElement>(null)
  const replaceRef = useRef<HTMLInputElement>(null)
  const [replacing, setReplacing] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const mine = files.filter((f) => f.kind === kind && f.dogId === dogId)
  const max = kind === 'photo' ? MAX_PHOTOS_PER_DOG : MAX_RECORDS_PER_DOG
  const photo = kind === 'photo'

  const done = () => {
    onChange?.()
    router.refresh()
  }

  async function add(list: FileList | null) {
    if (!list?.length) return
    setError(null)
    const picked = Array.from(list).slice(0, Math.max(0, max - mine.length))
    for (const [i, f] of picked.entries()) {
      setBusy(`Uploading ${i + 1} of ${picked.length}`)
      const r = await uploadDogFile(dogId, kind, f)
      if (!r.ok) {
        setError(r.message)
        break
      }
    }
    setBusy(null)
    if (addRef.current) addRef.current.value = ''
    done()
  }

  async function replace(list: FileList | null) {
    const f = list?.[0]
    if (!f || !replacing) return
    setError(null)
    setBusy('Replacing')
    const r = await uploadDogFile(dogId, kind, f, replacing)
    if (!r.ok) setError(r.message)
    setBusy(null)
    setReplacing(null)
    if (replaceRef.current) replaceRef.current.value = ''
    done()
  }

  async function remove(id: string) {
    setError(null)
    setBusy('Deleting')
    const r = await deleteFileAction(id)
    if (!r.ok) setError(r.message)
    setBusy(null)
    done()
  }

  return (
    <div className="flex flex-col gap-sm">
      {photo ? (
        <p className="text-small text-secondary">
          {mine.length >= MIN_PHOTOS_PER_DOG
            ? `${mine.length} photos. Clear, recent photos help your walker know ${dogName} at a glance.`
            : `${mine.length} of ${MIN_PHOTOS_PER_DOG} photos. Add at least ${MIN_PHOTOS_PER_DOG}: the face, the whole body, and one with the collar or harness.`}
        </p>
      ) : (
        <p className="text-small text-secondary">A PDF or a photo of the record from your vet. We need one before the first walk.</p>
      )}
      {error ? <Banner tone="error">{error}</Banner> : null}
      {mine.length ? (
        <ul className="grid grid-cols-2 gap-sm sm:grid-cols-3">
          {mine.map((f, i) => (
            <li key={f.id} className="flex flex-col gap-xs rounded-card border border-default bg-surface p-xs">
              {f.isPdf ? (
                <a
                  href={f.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex aspect-photo w-full flex-col items-center justify-center gap-xs rounded-control bg-accent-tint text-small underline underline-offset-4"
                >
                  <Icon icon={FileText} size="bar" />
                  Open record {i + 1}
                </a>
              ) : (
                <img src={f.url} alt={`${dogName}, ${photo ? 'photo' : 'record'} ${i + 1}`} className="aspect-photo w-full rounded-control object-cover" />
              )}
              <div className="flex flex-wrap gap-xs">
                <Button
                  variant="ghost"
                  disabled={busy != null}
                  onClick={() => {
                    setReplacing(f.id)
                    replaceRef.current?.click()
                  }}
                >
                  Replace<span className="sr-only"> {photo ? 'photo' : 'record'} {i + 1}</span>
                </Button>
                <Button variant="ghost" disabled={busy != null} onClick={() => remove(f.id)}>
                  Delete<span className="sr-only"> {photo ? 'photo' : 'record'} {i + 1}</span>
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <input
        ref={addRef}
        type="file"
        accept={ACCEPT[kind]}
        multiple={photo}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => add(e.target.files)}
      />
      <input ref={replaceRef} type="file" accept={ACCEPT[kind]} className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => replace(e.target.files)} />
      <div className="flex flex-wrap items-center gap-sm">
        <Button variant="secondary" leadingIcon={ImagePlus} disabled={busy != null || mine.length >= max} loading={busy != null} loadingLabel={busy ?? undefined} onClick={() => addRef.current?.click()}>
          {photo ? `Add photos of ${dogName}` : `Add a vaccine record for ${dogName}`}
        </Button>
        {busy ? (
          <span className="text-small text-secondary" role="status">
            {busy}
          </span>
        ) : null}
      </div>
    </div>
  )
}
