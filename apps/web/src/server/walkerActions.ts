'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { serviceCodes } from '@opc/config'
import { formatCents } from '@opc/core'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { rpc, withUser } from '@/lib/db'
import { clientIp, underLimit } from '@/lib/rateLimit'
import { trainingModules, quizQuestions } from '@/content/training'
import { loadBoard, nextBest } from '@/lib/walkerBoard'
import { claimShiftAs, releaseShiftAs, RELEASE_REASONS, setFavorite } from '@/lib/walkerShift'
import { availabilityForm, saveAvailability, strandedBy, windowProblems, MAX_WINDOWS_PER_DAY } from '@/lib/walkerAvailability'
import { markModuleRead, submitQuiz } from '@/lib/walkerTraining'
import { SERVICE_WORDS, when } from '@/lib/walkerFormat'
import type { AvailabilityState, ClaimState, FieldErrors, FormState, QuizState, ReleaseState } from '@/lib/walkerForms'

/**
 * Walker server actions (W-01, W-03 to W-05, W-08, W-13). Each one checks the walker session, validates
 * with zod, rate-limits the writes that matter, and changes state only through the SQL functions or the
 * walker's own rows under RLS.
 */

const uuid = z.string().uuid()
const TOO_FAST = 'That was a lot of taps at once. Wait a moment and try again.'

const walkerPaths = () => {
  revalidatePath('/walker', 'layout')
}

// ---------- Claim (WP-3.6, P-12, P-30) ----------

export async function claimShiftAction(_prev: ClaimState, fd: FormData): Promise<ClaimState> {
  const s = await requireRole('walker')
  const id = uuid.safeParse(fd.get('shiftId'))
  if (!id.success) return { ok: false, message: 'That walk could not be found.' }
  if (!(await underLimit('walker-claim', s.userId, 30, 60))) return { ok: false, message: TOO_FAST }
  const r = await claimShiftAs(s.userId, id.data)
  if (r.ok) {
    walkerPaths()
    return { ok: true, shiftId: id.data, lockedPay: formatCents(r.data.locked_pay_cents), message: `It is yours. Pay locked at ${formatCents(r.data.locked_pay_cents)}.` }
  }
  if (r.code === 'ALREADY_CLAIMED') {
    const cfg = await getConfig()
    const rows = nextBest(await loadBoard(s.userId, cfg), id.data)
    walkerPaths()
    return {
      ok: false,
      code: r.code,
      message: 'Someone else just took this walk. Here are the next best ones.',
      nextBest: rows.map((b) => ({
        id: b.id,
        when: when(b.start),
        service: SERVICE_WORDS[b.serviceCode] ?? b.serviceName,
        pay: formatCents(b.payCents),
        area: b.area,
      })),
    }
  }
  return { ok: false, code: r.code, message: r.message }
}

// ---------- Release (WP-3.7, P-13) ----------

const releaseShape = z.object({
  shiftId: uuid,
  reason: z.enum(RELEASE_REASONS.map((r) => r.value) as [string, ...string[]], { message: 'Choose a reason' }),
})

export async function releaseShiftAction(_prev: ReleaseState, fd: FormData): Promise<ReleaseState> {
  const s = await requireRole('walker')
  const v = releaseShape.safeParse({ shiftId: fd.get('shiftId'), reason: fd.get('reason') ?? undefined })
  if (!v.success) return { ok: false, errors: fieldErrors(v.error), message: 'Choose a reason to release this walk.' }
  if (!(await underLimit('walker-release', s.userId, 10, 60))) return { ok: false, message: TOO_FAST }
  const r = await releaseShiftAs(s.userId, v.data.shiftId, v.data.reason as (typeof RELEASE_REASONS)[number]['value'])
  if (!r.ok) return { ok: false, message: r.message }
  walkerPaths()
  if (r.data.deactivated) return { ok: true, penalized: true, deactivated: true, message: 'Released. This was your third strike, so your account is paused for review.' }
  return {
    ok: true,
    penalized: r.data.penalized,
    message: r.data.penalized ? 'Released. The deduction and strike come off if someone else takes it in time.' : 'Released with no penalty. Thank you for the notice.',
  }
}

// ---------- Agreement (WP-3.4, A-10) ----------

const agreementShape = z.object({
  version: z.coerce.number().int().positive(),
  name: z.string().trim().min(2, 'Type your full name to sign').max(200, 'Keep it under 200 characters'),
  agree: z.literal('on', { message: 'Tick the box to confirm you have read it' }),
})

export async function signAgreementAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const s = await requireRole('walker')
  const v = agreementShape.safeParse({ version: fd.get('version'), name: fd.get('name') ?? '', agree: fd.get('agree') ?? undefined })
  if (!v.success) return { ok: false, errors: fieldErrors(v.error) }
  if (!(await underLimit('walker-agreement', s.userId, 10, 3600))) return { ok: false, message: TOO_FAST }
  const ip = await clientIp()
  const r = await withUser(s.userId, (c) => rpc(c, 'sign_walker_agreement', [v.data.version, v.data.name, ip]))
  if (!r.ok) return { ok: false, message: r.code === 'INVALID_INPUT' ? 'The agreement changed while you were reading. Reload and sign the new version.' : r.message }
  walkerPaths()
  redirect('/walker?signed=1')
}

// ---------- Availability and auto-book (W-08, G1) ----------

const num = (v: FormDataEntryValue | null) => (v == null || v === '' ? NaN : Number(v))

function readAvailability(fd: FormData) {
  const windows: { weekday: number; start: string; end: string; field: string }[] = []
  for (let d = 0; d < 7; d++)
    for (let k = 0; k < MAX_WINDOWS_PER_DAY; k++) {
      const start = String(fd.get(`w-${d}-${k}-start`) ?? '').trim()
      const end = String(fd.get(`w-${d}-${k}-end`) ?? '').trim()
      if (start || end) windows.push({ weekday: d, start, end, field: `w-${d}-${k}` })
    }
  const minRate = num(fd.get('ab-minRate'))
  return {
    fields: windows.map((w) => w.field),
    input: {
      windows: windows.map(({ weekday, start, end }) => ({ weekday, start, end })),
      maxDogs: num(fd.get('maxDogs')),
      maxSizeClass: fd.get('maxSizeClass'),
      paused: fd.get('paused') === 'on',
      autoBook: {
        enabled: fd.get('ab-enabled') === 'on',
        serviceCodes: fd.getAll('ab-services').filter((x) => (serviceCodes as readonly string[]).includes(String(x))),
        minRateCentsPerHr: Number.isNaN(minRate) ? NaN : Math.round(minRate * 100),
        maxDistanceMiles: num(fd.get('ab-maxMiles')),
        maxDogs: num(fd.get('ab-maxDogs')),
        maxSizeClass: fd.get('ab-maxSize'),
        onlyWithinAvailability: fd.get('ab-onlyAvail') === 'on',
        earliestHoursAhead: num(fd.get('ab-earliest')),
        maxShiftsPerDay: num(fd.get('ab-maxPerDay')),
      },
    },
  }
}

const AB_FIELD: Record<string, string> = {
  serviceCodes: 'ab-services',
  minRateCentsPerHr: 'ab-minRate',
  maxDistanceMiles: 'ab-maxMiles',
  maxDogs: 'ab-maxDogs',
  maxSizeClass: 'ab-maxSize',
  earliestHoursAhead: 'ab-earliest',
  maxShiftsPerDay: 'ab-maxPerDay',
}
const AB_WORDS: Record<string, string> = {
  serviceCodes: 'Pick at least one kind of walk',
  minRateCentsPerHr: 'Enter a rate in dollars, for example 22',
  maxDistanceMiles: 'Enter miles between 0 and 25',
  maxDogs: 'Choose 1 or 2 dogs',
  maxSizeClass: 'Choose a size',
  earliestHoursAhead: 'Enter hours between 0 and 168',
  maxShiftsPerDay: 'Enter a number from 1 to 12',
}

export async function saveAvailabilityAction(_prev: AvailabilityState, fd: FormData): Promise<AvailabilityState> {
  const s = await requireRole('walker')
  const { input, fields } = readAvailability(fd)
  const v = availabilityForm.safeParse(input)
  if (!v.success) {
    const errors: FieldErrors = {}
    for (const i of v.error.issues) {
      const [head, idx, leaf] = i.path as (string | number)[]
      if (head === 'windows' && typeof idx === 'number') errors[`${fields[idx]}-${leaf === 'end' ? 'end' : 'start'}`] ??= i.code === 'custom' ? i.message : leaf === 'end' && i.message.includes('after') ? 'End must be after start' : 'Use a time like 09:00'
      else if (head === 'autoBook' && typeof idx === 'string') errors[AB_FIELD[idx] ?? 'ab-enabled'] ??= AB_WORDS[idx] ?? 'Check this setting'
      else if (head === 'maxDogs') errors.maxDogs ??= 'Choose 1 or 2 dogs'
      else if (head === 'maxSizeClass') errors.maxSizeClass ??= 'Choose a size'
    }
    for (const p of windowProblems(input.windows)) errors[`${fields[p.index]}-start`] ??= p.message
    return { ok: false, errors, message: 'Some settings need a fix before saving.' }
  }
  if (!(await underLimit('walker-availability', s.userId, 30, 600))) return { ok: false, message: TOO_FAST }
  const cfg = await getConfig()
  const { stranded, uncovered } = await strandedBy(s.userId, v.data, cfg)
  const confirmed = fd.get('confirm') === 'yes'
  if (stranded.length && !confirmed)
    return {
      ok: false,
      needsConfirm: true,
      message: `This change would leave ${stranded.length === 1 ? 'a booked walk' : `${stranded.length} booked walks`} with nobody who can take ${stranded.length === 1 ? 'it' : 'them'}. Save anyway and we will find cover.`,
      stranded: stranded.map((x) => ({ id: x.id, when: when(x.start), service: SERVICE_WORDS[x.service] ?? x.service })),
      uncovered: uncovered.map((x) => ({ id: x.id, when: when(x.start) })),
    }
  await saveAvailability(s.userId, v.data, stranded)
  walkerPaths()
  return {
    ok: true,
    message: stranded.length ? 'Saved. We let the team know about the walks that need cover.' : 'Saved.',
    uncovered: uncovered.map((x) => ({ id: x.id, when: when(x.start) })),
  }
}

// ---------- Training (W-13, WP-3.14) ----------

export async function markModuleReadAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const s = await requireRole('walker')
  const cfg = await getConfig()
  const key = String(fd.get('module') ?? '')
  const mods = trainingModules(cfg)
  const i = mods.findIndex((m) => m.key === key)
  if (i < 0) return { ok: false, message: 'That module could not be found.' }
  const r = await markModuleRead(s.userId, cfg, key)
  if (!r.ok) return { ok: false, message: r.message }
  revalidatePath('/walker/training')
  const next = mods[i + 1]
  redirect(next ? `/walker/training/${next.key}` : '/walker/training/quiz')
}

export async function submitQuizAction(_prev: QuizState, fd: FormData): Promise<QuizState> {
  const s = await requireRole('walker')
  if (!(await underLimit('walker-quiz', s.userId, 10, 3600))) return { ok: false, message: TOO_FAST }
  const cfg = await getConfig()
  const answers: Record<string, number | undefined> = {}
  const errors: FieldErrors = {}
  for (const q of quizQuestions(cfg)) {
    const raw = fd.get(q.id)
    const n = raw == null || raw === '' ? NaN : Number(raw)
    if (Number.isInteger(n) && n >= 0 && n < q.options.length) answers[q.id] = n
    else errors[q.id] = 'Choose an answer'
  }
  if (Object.keys(errors).length) return { ok: false, errors, message: 'Answer every question, then submit.' }
  const r = await submitQuiz(s.userId, cfg, answers)
  if (!r.ok) return { ok: false, message: r.message, retakeAt: r.retakeAt?.toISOString() }
  walkerPaths()
  return r.grade.passed
    ? { ok: true, passed: true, scorePct: r.grade.scorePct, message: `You passed with ${r.grade.scorePct}%. The open board is unlocked.` }
    : {
        ok: false,
        passed: false,
        scorePct: r.grade.scorePct,
        wrong: r.grade.wrong,
        message: `You scored ${r.grade.scorePct}%. You need ${cfg.training.passPct}%. Review the marked questions and try again in a few minutes.`,
      }
}

// ---------- Favorites (W-03) ----------

export async function toggleFavoriteAction(fd: FormData): Promise<void> {
  const s = await requireRole('walker')
  const id = uuid.safeParse(fd.get('shiftId'))
  if (!id.success) return
  if (!(await underLimit('walker-favorite', s.userId, 60, 60))) return
  try {
    await setFavorite(s.userId, id.data, fd.get('on') === '1')
  } catch (e) {
    // An id that names no walk: nothing to save, and no reason to show an error page.
    console.error('[walker] favorite failed', (e as Error).message)
    return
  }
  revalidatePath('/walker/board')
  revalidatePath(`/walker/shifts/${id.data}`)
}

function fieldErrors(e: z.ZodError): FieldErrors {
  const out: FieldErrors = {}
  for (const i of e.issues) {
    const k = String(i.path[0] ?? 'form')
    out[k] ??= i.message
  }
  return out
}

