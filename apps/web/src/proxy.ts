import { NextResponse, type NextRequest } from 'next/server'

/**
 * Test copies only: with SITE_PASSWORD set, every page asks for that password first (HTTP Basic, any
 * user name), so a test site with demo sign-in is not open to the internet. Unset in production.
 */
export function proxy(req: NextRequest) {
  const pw = process.env.SITE_PASSWORD
  if (!pw) return NextResponse.next()
  // Calendar apps cannot type a password; feed URLs carry their own secret token.
  if (req.nextUrl.pathname.startsWith('/api/cal/')) return NextResponse.next()
  const h = req.headers.get('authorization') ?? ''
  if (h.startsWith('Basic ')) {
    try {
      const decoded = atob(h.slice(6))
      if (decoded.slice(decoded.indexOf(':') + 1) === pw) return NextResponse.next()
    } catch {
      // fall through to the prompt
    }
  }
  return new NextResponse('This is a private test site. Enter the password.', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="Oakwood test site", charset="UTF-8"', 'cache-control': 'no-store' },
  })
}
