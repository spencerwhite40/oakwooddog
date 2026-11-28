/** Reply target for a ticket: N business days (Monday to Friday) after the customer's last message. */
export function replyDue(lastMessageIso: string, businessDays: number): Date {
  const d = new Date(lastMessageIso)
  let left = businessDays
  while (left > 0) {
    d.setTime(d.getTime() + 86_400_000)
    const day = new Date(d.toLocaleString('en-US', { timeZone: 'America/New_York' })).getDay()
    if (day !== 0 && day !== 6) left--
  }
  return d
}

/** "3 h", "2 d": a short age for the inbox. */
export function shortAge(fromIso: string, now = new Date()): string {
  const mins = Math.max(0, Math.round((now.getTime() - new Date(fromIso).getTime()) / 60_000))
  if (mins < 60) return `${mins} min`
  const hours = Math.round(mins / 60)
  if (hours < 48) return `${hours} h`
  return `${Math.round(hours / 24)} d`
}
