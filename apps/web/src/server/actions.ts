'use server'

import { getSession } from '@/lib/auth'
import { clientIp } from '@/lib/rateLimit'
import { submitContact, submitMeetGreet, submitWalkerInterest, type FormState } from './publicForms'

/** Server actions behind the public forms (useActionState). They never lose input: errors return the values. */

async function ip(): Promise<string> {
  try {
    return await clientIp()
  } catch {
    return 'unknown'
  }
}

function keep(fd: FormData): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of fd.entries()) if (typeof v === 'string' && k !== 'website' && !k.startsWith('$')) out[k] = v
  return out
}

async function guarded(fd: FormData, run: () => Promise<FormState>): Promise<FormState> {
  try {
    return await run()
  } catch (e) {
    console.error('[form] failed', (e as Error).message)
    return { status: 'error', message: 'Something went wrong on our side. Your answers are still here. Try again in a minute.', fields: {}, values: keep(fd) }
  }
}

export async function meetGreetAction(_prev: FormState, fd: FormData): Promise<FormState> {
  return guarded(fd, async () => submitMeetGreet(fd, await ip()))
}

export async function walkerInterestAction(_prev: FormState, fd: FormData): Promise<FormState> {
  return guarded(fd, async () => submitWalkerInterest(fd, await ip()))
}

export async function contactAction(_prev: FormState, fd: FormData): Promise<FormState> {
  return guarded(fd, async () => {
    const session = await getSession().catch(() => null)
    return submitContact(fd, await ip(), session ? { userId: session.userId, role: session.role } : null)
  })
}
