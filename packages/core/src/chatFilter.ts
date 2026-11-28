/**
 * Chat filter (WP-5.5). Blocks phone numbers, email addresses, links, and access details.
 * Normalizes spelled-out digits and obfuscated "at"/"dot" before matching.
 */

export type FilterResult = { allowed: true } | { allowed: false; reason: 'phone' | 'email' | 'link' | 'access'; message: string }

const WORD_DIGITS: Record<string, string> = {
  zero: '0', oh: '0', o: '0', one: '1', won: '1', two: '2', to: '2', too: '2', three: '3', four: '4', for: '4',
  five: '5', six: '6', seven: '7', eight: '8', ate: '8', nine: '9',
}

const MESSAGES = {
  phone: 'Phone numbers can’t be shared in chat. Keep everything in the app so we can help if something goes wrong.',
  email: 'Email addresses can’t be shared in chat. Keep everything in the app so we can help if something goes wrong.',
  link: 'Links can’t be shared in chat.',
  access: 'Please don’t send access details in chat. Use the secure home access screen instead.',
} as const

/** Lowercase, map spelled digits to digits, and collapse common obfuscations. */
export function normalize(text: string): string {
  let t = text.toLowerCase().normalize('NFKC')
  t = t.replace(/[​-‍﻿]/g, '')
  // spelled digits, but only when they appear in a run of 3+ number-like tokens, to avoid "I want to go for a walk"
  const tokens = t.split(/(\s+|[-.,()/])/)
  const isNumTok = (s: string) => /^\d+$/.test(s) || s in WORD_DIGITS
  const out: string[] = []
  let i = 0
  while (i < tokens.length) {
    // find a run of number-ish tokens separated by separators
    let j = i
    const run: number[] = []
    while (j < tokens.length) {
      const tok = tokens[j]!
      if (isNumTok(tok)) {
        run.push(j)
        j++
      } else if (/^(\s+|[-.,()/])$/.test(tok) || tok === '') {
        j++
      } else break
    }
    const digitCount = run.reduce((n, k) => n + (/^\d+$/.test(tokens[k]!) ? tokens[k]!.length : 1), 0)
    const words = run.filter((k) => !/^\d+$/.test(tokens[k]!)).length
    if (run.length > 0 && digitCount >= 7 && (words === 0 || run.length >= 4)) {
      out.push(' ' + run.map((k) => WORD_DIGITS[tokens[k]!] ?? tokens[k]).join('') + ' ')
      i = j
    } else {
      out.push(tokens[i]!)
      i++
    }
  }
  t = out.join('')
  t = t.replace(/\s*[\[(]\s*at\s*[\])]\s*/g, '@').replace(/\s+at\s+(?=[a-z0-9-]+\s*(\.|dot)\s*[a-z]{2,})/g, '@')
  t = t.replace(/\s*[\[(]\s*dot\s*[\])]\s*/g, '.').replace(/\s+dot\s+(?=[a-z]{2,}\b)/g, '.')
  return t
}

const PHONE = /(?:\+?1[\s.-]*)?(?:\(\s*\d{3}\s*\)|\d{3})[\s.-]*\d{3}[\s.-]*\d{4}\b/
const LONG_DIGITS = /\d(?:[\s.-]*\d){6,}/
const EMAIL = /[a-z0-9._%+-]+\s*@\s*[a-z0-9-]+(?:\s*\.\s*[a-z0-9-]+)*\s*\.\s*[a-z]{2,}/
const LINK = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|net|org|io|co|me|ly|app|us|info|biz|link|gl)\b(?:\/\S*)?/
const ACCESS = /\b(?:code|lockbox|lock\s*box|passcode|pin|garage|alarm)\b\D{0,15}\d{3,}|\bkey\s+(?:is\s+)?under\b|\bkey\s+under\b.*\d/

export function filterMessage(text: string): FilterResult {
  const raw = text.toLowerCase()
  const t = normalize(text)
  if (ACCESS.test(t) || ACCESS.test(raw)) return { allowed: false, reason: 'access', message: MESSAGES.access }
  if (EMAIL.test(t)) return { allowed: false, reason: 'email', message: MESSAGES.email }
  if (LINK.test(raw) || LINK.test(t)) return { allowed: false, reason: 'link', message: MESSAGES.link }
  if (PHONE.test(t) || LONG_DIGITS.test(t)) return { allowed: false, reason: 'phone', message: MESSAGES.phone }
  return { allowed: true }
}
