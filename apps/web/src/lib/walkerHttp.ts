import 'server-only'
import { createHash } from 'node:crypto'
import type { z } from 'zod'
import { IDEMPOTENCY_HEADER, idempotencyKey, type ApiResult } from '@opc/core'
import { withUser, type RpcResult, type Tx } from './db'
import { appSession, type AppSession } from './walkerToken'

/**
 * Plumbing for the walker app's JSON routes: one answer shape ({ok, data} or {ok:false, code, message}),
 * HTTP statuses the app's offline queue can read (a 409 or 422 is a final no, a 5xx is retried), bearer
 * auth, zod-checked bodies, and idempotency keys.
 */

const STATUS: Record<string, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  INVALID_INPUT: 422,
  RATE_LIMITED: 429,
  NOT_CONFIGURED: 503,
  INTERNAL: 500,
}
export const statusFor = (code: string) => STATUS[code] ?? 409

const headers = { 'cache-control': 'no-store' }

export function okJson<T>(data: T, status = 200): Response {
  return Response.json({ ok: true, data } satisfies ApiResult<T>, { status, headers })
}

export function failJson(code: string, message: string, data?: unknown): Response {
  return Response.json({ ok: false, code, message, ...(data === undefined ? {} : { data }) }, { status: statusFor(code), headers })
}

export function fromRpc<T>(r: RpcResult<T>, extra?: unknown): Response {
  return r.ok ? okJson(r.data) : failJson(r.code, r.message, extra)
}

/** Run a handler for a signed-in walker. Any thrown error is a 500 with no detail. */
export async function walkerRoute(req: Request, name: string, fn: (s: AppSession) => Promise<Response>): Promise<Response> {
  try {
    const s = await appSession(req)
    if (!s) return failJson('UNAUTHENTICATED', 'Sign in again.')
    return await fn(s)
  } catch (e) {
    console.error(`[walker-api:${name}] failed`, (e as Error).message)
    return failJson('INTERNAL', 'Something went wrong. Try again in a minute.')
  }
}

export async function readBody<S extends z.ZodType>(req: Request, schema: S): Promise<{ ok: true; data: z.infer<S> } | { ok: false; res: Response }> {
  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return { ok: false, res: failJson('INVALID_INPUT', 'Send a JSON body.') }
  }
  const p = schema.safeParse(raw)
  if (!p.success) {
    const errors: Record<string, string> = {}
    for (const i of p.error.issues) errors[i.path.join('.') || 'body'] ??= i.message
    return { ok: false, res: failJson('INVALID_INPUT', 'Check the details and try again.', { errors }) }
  }
  return { ok: true, data: p.data }
}

/** The request's idempotency key: null when none was sent, 'bad' when it is malformed. */
export function keyOf(req: Request): string | null | 'bad' {
  const k = req.headers.get(IDEMPOTENCY_HEADER)
  if (!k) return null
  return idempotencyKey.safeParse(k).success ? k : 'bad'
}

/** A stable file name for an upload sent with this key, so a retried upload lands on the same path. */
export function keyFileName(uid: string, key: string): string {
  return createHash('sha256').update(`${uid}:${key}`).digest('hex').slice(0, 32)
}

/**
 * Run `fn` as the walker, once per idempotency key. The key row and the action share one transaction:
 * if the action fails with an exception both roll back and a retry runs it again; once it commits, a
 * retry with the same key gets the stored answer back. A concurrent duplicate waits on the key's row.
 */
export async function once<T>(uid: string, key: string | null, route: string, fn: (c: Tx) => Promise<RpcResult<T>>): Promise<RpcResult<T>> {
  return withUser(uid, async (c) => {
    if (key) {
      const ins = await c.query(`insert into public.walker_request_keys (user_id, key, route) values ($1, $2, $3) on conflict do nothing returning key`, [uid, key, route])
      if (!ins.rowCount) {
        const prior = (await c.query(`select route, response from public.walker_request_keys where user_id = $1 and key = $2`, [uid, key])).rows[0]
        if (prior?.route !== route) return { ok: false, code: 'INVALID_INPUT', message: 'This request key was already used for another step.' }
        if (prior.response) return prior.response as RpcResult<T>
      }
    }
    const out = await fn(c)
    if (key) await c.query(`update public.walker_request_keys set response = $3 where user_id = $1 and key = $2`, [uid, key, JSON.stringify(out)])
    return out
  })
}

/** For mutation routes: the key or a 422 for a malformed one. */
export function requireKey(req: Request): { ok: true; key: string | null } | { ok: false; res: Response } {
  const k = keyOf(req)
  if (k === 'bad') return { ok: false, res: failJson('INVALID_INPUT', 'The request key is not valid.') }
  return { ok: true, key: k }
}

export async function shiftParam(ctx: { params: Promise<{ id: string }> }): Promise<string | null> {
  const id = (await ctx.params).id
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : null
}

export type ShiftCtx = { params: Promise<{ id: string }> }

/** walkerRoute for /shifts/[id]/...: the id must be a uuid. */
export async function shiftRoute(req: Request, ctx: ShiftCtx, name: string, fn: (s: AppSession, shiftId: string) => Promise<Response>): Promise<Response> {
  return walkerRoute(req, name, async (s) => {
    const id = await shiftParam(ctx)
    if (!id) return failJson('NOT_FOUND', 'Shift not found')
    return fn(s, id)
  })
}

/**
 * A walk step sent from the offline queue: checks the key and the body, then runs the SQL function as the
 * walker, once per key.
 */
export async function walkStep<S extends z.ZodType, T>(
  req: Request,
  ctx: ShiftCtx,
  name: string,
  schema: S,
  fn: (c: Tx, shiftId: string, body: z.infer<S>, s: AppSession) => Promise<RpcResult<T>>,
): Promise<Response> {
  return shiftRoute(req, ctx, name, async (s, id) => {
    const k = requireKey(req)
    if (!k.ok) return k.res
    const b = await readBody(req, schema)
    if (!b.ok) return b.res
    return fromRpc(await once(s.userId, k.key, `${name}:${id}`, (c) => fn(c, id, b.data, s)))
  })
}
