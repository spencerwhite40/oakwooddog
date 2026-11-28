/**
 * Return paths after sign-in and from email links. Only a path on this site comes back; anything else is the
 * fallback. Browsers drop tabs and newlines inside a URL and read a backslash as a slash, so "/\t/evil.example"
 * and "/\\evil.example" both lead to another site: those characters are refused outright, then the path is
 * resolved and must stay on the same origin.
 */
export function safeReturnPath(next: unknown, fallback: string): string {
  if (typeof next !== 'string' || next.length === 0 || next.length > 2000) return fallback
  if (!next.startsWith('/') || next.startsWith('//')) return fallback
  if (/[\u0000- \u007f\\]/.test(next)) return fallback
  try {
    const base = new URL('https://same-site.invalid')
    const u = new URL(next, base)
    if (u.origin !== base.origin) return fallback
    return `${u.pathname}${u.search}${u.hash}`
  } catch {
    return fallback
  }
}
