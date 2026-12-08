'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { underLimit } from '@/lib/rateLimit'
import { setHomeBase } from './homeBase'
import { addExternalCalendar, removeExternalCalendar, rotateFeedToken } from './calendar'

/** Route, home base and calendar sync actions. Each checks the session, validates and rate-limits. */

export type SimpleState = { ok: boolean; message: string } | null
const TOO_FAST = 'That was a lot of tries at once. Wait a minute and try again.'

const homeInput = z.union([
  z.object({ address: z.string().trim().min(5, 'Enter your street address').max(200) }),
  z.object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180) }),
])

export async function setHomeBaseAction(_prev: SimpleState, fd: FormData): Promise<SimpleState> {
  const s = await requireRole('walker')
  if (!(await underLimit('home-base', s.userId, 10, 3600))) return { ok: false, message: TOO_FAST }
  const raw = fd.get('lat') ? { lat: fd.get('lat'), lng: fd.get('lng') } : { address: fd.get('address') }
  const p = homeInput.safeParse(raw)
  if (!p.success) return { ok: false, message: p.error.issues[0]?.message ?? 'Check the address.' }
  const r = await setHomeBase(s.userId, p.data, await getConfig())
  if (!r.ok) return r
  revalidatePath('/walker', 'layout')
  revalidatePath('/admin', 'layout')
  return { ok: true, message: `Home base saved: ${r.label}` }
}

export async function rotateFeedAction(): Promise<SimpleState> {
  const s = await requireRole('owner', 'walker', 'admin')
  if (!(await underLimit('cal-rotate', s.userId, 5, 3600))) return { ok: false, message: TOO_FAST }
  await rotateFeedToken(s.userId)
  revalidatePath('/app/walks/calendar')
  revalidatePath('/walker/calendar')
  return { ok: true, message: 'New link made. The old one has stopped working, so subscribe again with the new link.' }
}

const calInput = z.object({ url: z.string().trim().min(10, 'Paste the calendar address').max(2000), label: z.string().trim().max(60).optional() })

export async function addCalendarAction(_prev: SimpleState, fd: FormData): Promise<SimpleState> {
  const s = await requireRole('walker')
  if (!(await underLimit('cal-add', s.userId, 10, 3600))) return { ok: false, message: TOO_FAST }
  const p = calInput.safeParse({ url: fd.get('url'), label: fd.get('label') || undefined })
  if (!p.success) return { ok: false, message: p.error.issues[0]?.message ?? 'Check the address.' }
  const r = await addExternalCalendar(s.userId, p.data.url, p.data.label ?? 'My calendar')
  if (!r.ok) return r
  revalidatePath('/walker/calendar')
  return { ok: true, message: `Connected. ${r.events} busy ${r.events === 1 ? 'time' : 'times'} in the next ten weeks will be kept free of walks.` }
}

export async function removeCalendarAction(fd: FormData): Promise<void> {
  const s = await requireRole('walker')
  const id = z.string().uuid().safeParse(fd.get('id'))
  if (id.success) await removeExternalCalendar(s.userId, id.data)
  revalidatePath('/walker/calendar')
}
