import { NextResponse, type NextRequest } from 'next/server'
import { signOut } from '@/lib/auth'

/** POST only, so a link or image can't sign someone out. */
export async function POST(req: NextRequest) {
  await signOut()
  return NextResponse.redirect(new URL('/signin', req.url), 303)
}
