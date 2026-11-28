import 'server-only'
import { formatCents } from '@opc/core'
import { meetGreetRequest, walkerInterest } from '@opc/core/schemas'
import { getConfig } from '@/lib/config'
import { withService } from '@/lib/db'
import { classify, geocode } from '@/lib/geocode'
import { adminAlertAddress, sendMail } from '@/lib/mail'
import { underLimit } from '@/lib/rateLimit'

export type FieldErrors = Record<string, string>
export type FormState =
  | { status: 'idle' }
  | { status: 'error'; message: string; fields: FieldErrors; values: Record<string, string> }
  | { status: 'done'; title: string; body: string }

const str = (fd: FormData, k: string) => {
  const v = fd.get(k)
  return typeof v === 'string' ? v : ''
}
const values = (fd: FormData, keys: string[]) => Object.fromEntries(keys.map((k) => [k, str(fd, k)]))

function fieldErrors(issues: { path: PropertyKey[]; message: string }[]): FieldErrors {
  const out: FieldErrors = {}
  for (const i of issues) {
    const k = String(i.path[0] ?? 'form')
    out[k] ??= k === 'email' ? 'Enter an email address' : k === 'phone' ? 'Enter a 10-digit phone number' : i.message === 'Too small: expected string to have >=1 characters' ? 'Fill this in' : i.message
  }
  return out
}

const MEET_KEYS = ['name', 'email', 'phone', 'address', 'dogCount', 'dogsText', 'preferredTimes']

/** WP-1.4. Never rejects someone outside the area: they get the out-of-area fee stated instead. */
export async function submitMeetGreet(fd: FormData, ip: string): Promise<FormState> {
  // Honeypot: bots fill the hidden "website" field. Pretend it worked.
  if (str(fd, 'website')) return { status: 'done', title: 'Thanks, we got your request', body: 'We will email you within one business day.' }
  const parsed = meetGreetRequest.safeParse({ ...values(fd, MEET_KEYS), website: undefined })
  const dogCount = Number(str(fd, 'dogCount') || '1')
  if (!parsed.success || !(dogCount >= 1 && dogCount <= 2)) {
    const fields = parsed.success ? {} : fieldErrors(parsed.error.issues)
    if (!(dogCount >= 1 && dogCount <= 2)) fields.dogCount = 'We walk one or two dogs per household visit'
    return { status: 'error', message: 'Check the highlighted fields.', fields, values: values(fd, MEET_KEYS) }
  }
  if (!(await underLimit('meet', ip, 5, 3600))) {
    return { status: 'error', message: 'Too many requests from this connection. Try again in an hour, or email us.', fields: {}, values: values(fd, MEET_KEYS) }
  }
  const cfg = await getConfig()
  const v = parsed.data
  const area = classify(await geocode(v.address, cfg), cfg)
  await withService((c) =>
    c.query(
      `insert into public.meet_greet_requests (name, email, phone, address, in_service_area, dogs_text, preferred_times, lat, lng, distance_miles, dog_count)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [v.name, v.email, v.phone, v.address, area.inServiceArea, v.dogsText, v.preferredTimes, area.lat, area.lng, area.distanceMiles, dogCount],
    ),
  )
  const fee = formatCents(cfg.surcharges.outOfAreaCents)
  const miles = cfg.surcharges.serviceAreaMiles
  const areaLine =
    area.inServiceArea === false
      ? `Your address is outside our ${miles}-mile service area, so each visit adds a ${fee} out-of-area fee. We are still glad to come.`
      : area.inServiceArea
        ? 'Your address is inside our service area.'
        : 'We will confirm your address is in our service area when we reply.'
  await sendMail({
    to: v.email,
    subject: 'We got your meet-and-greet request',
    tag: 'meet_greet_confirm',
    text: `Hi ${v.name.split(' ')[0]},\n\nThanks for asking about a free meet and greet with Oakwood Pet Care. We will email you within one business day to pick a time.\n\n${areaLine}\n\nYou told us: ${v.dogsText}\nTimes that work: ${v.preferredTimes}\n\nOakwood Pet Care`,
  })
  const admin = adminAlertAddress()
  if (admin) {
    await sendMail({
      to: admin,
      subject: `New meet-and-greet request: ${v.name}`,
      tag: 'meet_greet_admin',
      replyTo: v.email,
      text: `${v.name} (${v.email}, ${v.phone})\n${v.address}\nIn area: ${area.inServiceArea ?? 'not located'}${area.distanceMiles != null ? ` (${area.distanceMiles} mi)` : ''}\nDogs (${dogCount}): ${v.dogsText}\nTimes: ${v.preferredTimes}`,
    })
  }
  return { status: 'done', title: 'Thanks, we got your request', body: `We will email you within one business day to pick a time. ${areaLine}` }
}

const WALKER_KEYS = ['name', 'email', 'phone', 'address', 'notes']

/** WP-1.5. Non-residents are stored and flagged, not turned away. */
export async function submitWalkerInterest(fd: FormData, ip: string): Promise<FormState> {
  if (str(fd, 'website')) return { status: 'done', title: 'Thanks for your interest', body: 'We will be in touch by email.' }
  const parsed = walkerInterest.safeParse({ ...values(fd, WALKER_KEYS), isOakwoodResident: false, website: undefined })
  if (!parsed.success) return { status: 'error', message: 'Check the highlighted fields.', fields: fieldErrors(parsed.error.issues), values: values(fd, WALKER_KEYS) }
  if (!(await underLimit('walker_interest', ip, 5, 3600))) {
    return { status: 'error', message: 'Too many requests from this connection. Try again in an hour.', fields: {}, values: values(fd, WALKER_KEYS) }
  }
  const cfg = await getConfig()
  const v = parsed.data
  const area = classify(await geocode(v.address, cfg), cfg)
  await withService((c) =>
    c.query(
      `insert into public.walker_interest (name, email, phone, address, is_oakwood_resident, notes, lat, lng, distance_miles)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [v.name, v.email, v.phone, v.address, area.oakwoodResident === true, v.notes ?? null, area.lat, area.lng, area.distanceMiles],
    ),
  )
  const admin = adminAlertAddress()
  if (admin) {
    await sendMail({
      to: admin,
      subject: `Walker interest: ${v.name}${area.oakwoodResident ? '' : ' (not confirmed as an Oakwood resident)'}`,
      tag: 'walker_interest_admin',
      replyTo: v.email,
      text: `${v.name} (${v.email}, ${v.phone})\n${v.address}\nOakwood resident: ${area.oakwoodResident ?? 'not located'}\n\n${v.notes ?? ''}`,
    })
  }
  return { status: 'done', title: 'Thanks for your interest', body: 'We read every note and will reply by email. Walkers are Oakwood residents working as independent contractors.' }
}
