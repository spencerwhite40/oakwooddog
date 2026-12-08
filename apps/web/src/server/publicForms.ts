import 'server-only'
import { formatCents } from '@opc/core'
import { contactForm, meetGreetRequest, walkerInterest } from '@opc/core/schemas'
import { getConfig } from '@/lib/config'
import { withService } from '@/lib/db'
import { placeAddress } from '@/lib/geocode'
import { adminAlertAddress, sendMail } from '@/lib/mail'
import { underLimit } from '@/lib/rateLimit'
import { CONTACT_TOPICS } from '@/content/contact'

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

/** Field-by-field help in plain words: what to type, not what went wrong in the code. */
const FIELD_HELP: Record<string, string> = {
  email: 'Enter an email address, like name@example.com',
  phone: 'Enter a 10-digit phone number, like 937-555-0123',
  name: 'Tell us your name',
  address: 'Enter the street address where your dog lives',
  dogsText: "Tell us your dog's name",
  preferredTimes: 'Pick a time that suits you',
  message: 'Write your message',
  topic: 'Choose a topic',
}

function fieldErrors(issues: { path: PropertyKey[]; message: string }[]): FieldErrors {
  const out: FieldErrors = {}
  for (const i of issues) {
    const k = String(i.path[0] ?? 'form')
    const empty = i.message === 'Too small: expected string to have >=1 characters'
    out[k] ??= k === 'email' || k === 'phone' ? FIELD_HELP[k]! : empty ? (FIELD_HELP[k] ?? 'Fill this in') : i.message
  }
  return out
}

const MEET_KEYS = ['name', 'email', 'phone', 'address', 'dogCount', 'dogsText', 'preferredTimes']

/** WP-1.4. Never rejects someone outside the area: they get the out-of-area fee stated instead. */
const replyWithin = (days: number) => `within ${days} business day${days === 1 ? '' : 's'}`

export async function submitMeetGreet(fd: FormData, ip: string): Promise<FormState> {
  const cfg = await getConfig()
  const within = replyWithin(cfg.support.replyBusinessDays)
  // Honeypot: bots fill the hidden "website" field. Pretend it worked.
  if (str(fd, 'website')) return { status: 'done', title: 'Thank you. Your request is in.', body: `We will email you ${within}.` }
  const parsed = meetGreetRequest.safeParse({ ...values(fd, MEET_KEYS), website: undefined })
  const dogCount = Number(str(fd, 'dogCount') || '1')
  if (!parsed.success || !(dogCount >= 1 && dogCount <= 2)) {
    const fields = parsed.success ? {} : fieldErrors(parsed.error.issues)
    if (!(dogCount >= 1 && dogCount <= 2)) fields.dogCount = 'We walk one or two dogs per household visit'
    return { status: 'error', message: 'Almost there. Check the highlighted fields and send it again.', fields, values: values(fd, MEET_KEYS) }
  }
  const v = parsed.data
  const area = await placeAddress(v.address, cfg)
  if (cfg.service.oakwoodOnly && !area.oakwood) {
    return {
      status: 'error',
      message: 'We serve homes in the City of Oakwood only for now.',
      fields: { address: 'Start typing your street and pick your Oakwood home from the list.' },
      values: values(fd, MEET_KEYS),
    }
  }
  if (area.label) v.address = `${area.label}, Oakwood, OH ${area.zip}`
  if (!(await underLimit('meet', ip, 5, 3600))) {
    return { status: 'error', message: 'Too many requests from this connection. Try again in an hour, or use the contact form.', fields: {}, values: values(fd, MEET_KEYS) }
  }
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
        ? area.oakwood
          ? 'Your home is in Oakwood, right in our neighborhood.'
          : 'Your address is inside our service area.'
        : 'We will confirm your address is in our service area when we reply.'
  await sendMail({
    to: v.email,
    subject: 'Your introduction with Oakwood Pet Care',
    tag: 'meet_greet_confirm',
    text: `Hi ${v.name.split(' ')[0]},\n\nThank you for requesting an introduction with Oakwood Pet Care. We will be in touch ${within} to arrange a time that suits you.\n\nAt the visit we meet your dog at home, learn the routine, and test how your walker will get in. It is complimentary, and you decide afterward whether to book.\n\n${areaLine}\n\nYou told us: ${v.dogsText}\nTimes that suit you: ${v.preferredTimes}\n\nOakwood Pet Care`,
  })
  const admin = adminAlertAddress()
  if (admin) {
    await sendMail({
      to: admin,
      subject: `New meet-and-greet request: ${v.name}`,
      tag: 'meet_greet_admin',
      replyTo: v.email,
      text: `${v.name} (${v.email}, ${v.phone})\n${v.address}\nIn area: ${area.inServiceArea ?? 'not located'}${area.distanceMiles != null ? ` (${area.distanceMiles} mi)` : ''}\nDogs${str(fd, 'dogCount') ? ` (${dogCount})` : ''}: ${v.dogsText}\nTimes: ${v.preferredTimes}`,
    })
  }
  return {
    status: 'done',
    title: 'Thank you. Your request is in.',
    body: `We will email you ${within} to pick a time that suits you. ${areaLine} There is nothing to pay, and nothing more to do until then.`,
  }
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
  // Walkers can live anywhere; living in Oakwood (on the city's address list) is only noted.
  const area = await placeAddress(v.address, cfg)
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

const CONTACT_KEYS = ['name', 'email', 'topic', 'message']

/** M-11 and G4: the contact form opens a support ticket (D-10) and alerts admin. */
export async function submitContact(fd: FormData, ip: string, user?: { userId: string; role: string } | null): Promise<FormState> {
  const cfg = await getConfig()
  const replyLine = `We reply by email ${replyWithin(cfg.support.replyBusinessDays)}.`
  if (str(fd, 'website')) return { status: 'done', title: 'Thanks, we got your message', body: replyLine }
  const parsed = contactForm.safeParse({ ...values(fd, CONTACT_KEYS), website: undefined })
  if (!parsed.success) {
    const fields = fieldErrors(parsed.error.issues)
    if (fields.topic) fields.topic = 'Choose a topic'
    return { status: 'error', message: 'Check the highlighted fields.', fields, values: values(fd, CONTACT_KEYS) }
  }
  if (!(await underLimit('contact', ip, 5, 3600))) {
    return { status: 'error', message: 'Too many messages from this connection. Try again in an hour.', fields: {}, values: values(fd, CONTACT_KEYS) }
  }
  const v = parsed.data
  const topicLabel = CONTACT_TOPICS.find((t) => t.value === v.topic)?.label ?? v.topic
  const firstLine = v.message.split('\n')[0]!.trim()
  const subject = firstLine.length > 80 ? `${firstLine.slice(0, 77)}...` : firstLine
  const ticketId = await withService(async (c) => {
    const t = await c.query(
      `insert into public.support_tickets (user_id, name, email, role, topic, subject) values ($1, $2, $3, $4, $5, $6) returning id`,
      [user?.userId ?? null, v.name, v.email, user?.role ?? 'guest', v.topic, subject],
    )
    const id: string = t.rows[0].id
    await c.query(`insert into public.support_messages (ticket_id, sender, sender_id, body) values ($1, 'user', $2, $3)`, [id, user?.userId ?? null, v.message])
    return id
  })
  const admin = adminAlertAddress()
  if (admin) {
    await sendMail({
      to: admin,
      subject: `Contact form (${topicLabel}): ${subject}`,
      tag: 'contact_admin',
      replyTo: v.email,
      text: `${v.name} (${v.email})${user ? `, signed in as ${user.role}` : ''}\nTopic: ${topicLabel}\nTicket: ${ticketId}\n\n${v.message}`,
    })
  }
  await sendMail({
    to: v.email,
    subject: 'We got your message',
    tag: 'contact_confirm',
    text: `Hi ${v.name.split(' ')[0]},\n\nThanks for writing to Oakwood Pet Care. ${replyLine}\n\nIf something is wrong during a walk, use Report a problem in the app instead.\n\nYou wrote:\n${v.message}\n\nOakwood Pet Care`,
  })
  return { status: 'done', title: 'Thanks, we got your message', body: replyLine }
}
