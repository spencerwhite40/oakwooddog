'use client'

import { ALLOWED_TYPES, MAX_UPLOAD_BYTES, RESIZE_LONG_SIDE_PX, type DogFileKind } from '@opc/core/schemas'
import { confirmUploadAction, requestUploadAction } from '@/server/intakeActions'

/**
 * Browser side of an upload (WP-2.4): HEIC is converted to JPEG with heic2any when the browser can
 * (otherwise it is uploaded as HEIC and kept as is), photos are scaled to 1600 px on the long side and
 * re-encoded (which also drops the location data phones put in photos), then the file goes straight
 * to the signed upload URL and the server confirms it.
 */

export type UploadOutcome = { ok: true } | { ok: false; message: string }

function typeOf(file: File): string {
  if (file.type) return file.type === 'image/jpg' ? 'image/jpeg' : file.type
  const ext = file.name.toLowerCase().split('.').pop()
  return ext === 'heic' ? 'image/heic' : ext === 'heif' ? 'image/heif' : ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : 'image/jpeg'
}

async function toJpegFromHeic(file: Blob): Promise<Blob | null> {
  try {
    const heic2any = (await import('heic2any')).default
    const out = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.9 })
    return Array.isArray(out) ? (out[0] ?? null) : out
  } catch {
    return null
  }
}

async function resize(blob: Blob, type: 'image/jpeg' | 'image/png'): Promise<Blob> {
  const img = await createImageBitmap(blob)
  const scale = Math.min(1, RESIZE_LONG_SIDE_PX / Math.max(img.width, img.height))
  const w = Math.max(1, Math.round(img.width * scale))
  const h = Math.max(1, Math.round(img.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return blob
  ctx.drawImage(img, 0, 0, w, h)
  img.close()
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b ?? blob), type, 0.85))
}

export async function prepareFile(file: File, kind: DogFileKind): Promise<{ blob: Blob; type: string } | { error: string }> {
  let type = typeOf(file)
  if (!ALLOWED_TYPES[kind].includes(type)) {
    return { error: kind === 'photo' ? 'Photos can be JPEG, PNG or HEIC.' : 'Records can be a PDF or a photo (JPEG, PNG or HEIC).' }
  }
  let blob: Blob = file
  if (type === 'image/heic' || type === 'image/heif') {
    const jpeg = await toJpegFromHeic(file)
    if (jpeg) {
      blob = jpeg
      type = 'image/jpeg'
    }
  }
  if (type === 'image/jpeg' || type === 'image/png') {
    try {
      blob = await resize(blob, type)
    } catch {
      // Keep the original if this browser cannot decode it.
    }
  }
  if (blob.size > MAX_UPLOAD_BYTES) return { error: 'Files can be up to 10 MB. Try a smaller file.' }
  return { blob, type }
}

export async function uploadDogFile(dogId: string, kind: DogFileKind, file: File, replaceId?: string): Promise<UploadOutcome> {
  const prepared = await prepareFile(file, kind)
  if ('error' in prepared) return { ok: false, message: prepared.error }
  const req = await requestUploadAction({ dogId, kind, contentType: prepared.type, size: prepared.blob.size, replaceId })
  if (!req.ok) return { ok: false, message: req.message }
  const res = await fetch(req.data.upload.url, { method: req.data.upload.method, headers: req.data.upload.headers, body: prepared.blob })
  if (!res.ok) return { ok: false, message: res.status === 413 ? 'Files can be up to 10 MB.' : 'The upload did not finish. Try again.' }
  const done = await confirmUploadAction({ dogId, kind, path: req.data.path, replaceId })
  return done.ok ? { ok: true } : { ok: false, message: done.message }
}
