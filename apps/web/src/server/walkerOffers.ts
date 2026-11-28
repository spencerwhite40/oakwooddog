import 'server-only'
import type { Config } from '@opc/config'
import { rpc, withUser, type RpcResult } from '@/lib/db'
import type { OfferView } from '@opc/core'
import { readBoard } from '@/lib/walkerBoard'
import { once } from '@/lib/walkerHttp'
import { cardView } from './walkerApp'

/**
 * P-23 on the walker's side: the open offers an admin sent this walker, with the walk as the board shows it
 * (no address or owner details until it is claimed). Accepting claims through the same path as the board.
 */
export type { OfferView }

export async function loadOffers(uid: string, cfg: Config, now = new Date()): Promise<OfferView[]> {
  return withUser(uid, async (c) => {
    const offers = (
      await c.query(
        `select id, shift_id, expires_at, reason from public.offers
          where walker_id = $1 and status = 'sent' and (expires_at is null or expires_at > $2) order by expires_at nulls last`,
        [uid, now],
      )
    ).rows
    if (!offers.length) return []
    const board = new Map((await readBoard(c, cfg, now)).map((b) => [b.id, b]))
    return offers.flatMap((o) => {
      const shift = board.get(o.shift_id)
      return shift ? [{ offerId: o.id as string, expiresAt: o.expires_at ? new Date(o.expires_at).toISOString() : null, reason: (o.reason as string) ?? null, shift: cardView(shift) }] : []
    })
  })
}

export async function respondOffer(uid: string, offerId: string, action: 'accept' | 'decline', key: string | null): Promise<RpcResult> {
  return once(uid, key, `offer-${action}`, (c) => rpc(c, action === 'accept' ? 'accept_offer' : 'decline_offer', [offerId]))
}
