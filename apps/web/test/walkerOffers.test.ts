import { beforeAll, describe, expect, it } from 'vitest'
import { at, dayFromToday, newAdmin, newOwner, newWalker, q, shiftAt, signIn } from './ops.fixtures'

// P-23 from the walker app: list open offers, accept or decline them.

const { sendOffer } = await import('@/server/adminScheduleActions')
const { devTokens } = await import('@/lib/walkerToken')
const list = await import('@/app/api/walker/offers/route')
const respond = await import('@/app/api/walker/offers/[id]/route')

let admin: string
let walker: string
let home: Awaited<ReturnType<typeof newOwner>>
const day = dayFromToday(6)
const auth = () => ({ authorization: `Bearer ${devTokens(walker).accessToken}` })
const post = (offerId: string, action: string, key: string) =>
  respond.POST(
    new Request(`http://localhost/api/walker/offers/${offerId}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': key, ...auth() },
      body: JSON.stringify({ action }),
    }),
    { params: Promise.resolve({ id: offerId }) },
  )

async function offer(time: string) {
  const shift = await shiftAt(home.hh, home.dog, at(day, time))
  signIn(admin)
  const r = await sendOffer({ shiftId: shift, walkerId: walker, reason: 'You live closest' })
  if (!r.ok) throw new Error(r.message)
  return { shift, offerId: r.data!.offerId as string }
}

beforeAll(async () => {
  admin = await newAdmin()
  walker = await newWalker({ first: 'Ollie' })
  home = await newOwner()
})

describe('walker app offers', () => {
  it('lists an open offer with the walk as the board shows it', async () => {
    const { shift, offerId } = await offer('10:00')
    const res = await list.GET(new Request('http://localhost/api/walker/offers', { headers: auth() }))
    expect(res.status).toBe(200)
    const body = await res.json()
    const mine = body.data.find((o: { offerId: string }) => o.offerId === offerId)
    expect(mine.shift.id).toBe(shift)
    expect(mine.reason).toBe('You live closest')
    expect(JSON.stringify(mine)).not.toMatch(/address|customer_price/i)
  })

  it('accepting claims the walk once, even when the request is sent twice', async () => {
    const { shift, offerId } = await offer('13:00')
    const first = await (await post(offerId, 'accept', 'offer-accept-key-01')).json()
    expect(first.ok).toBe(true)
    const again = await (await post(offerId, 'accept', 'offer-accept-key-01')).json()
    expect(again).toEqual(first)
    expect((await q(`select state, walker_id from public.shifts where id = $1`, [shift]))[0]).toMatchObject({ state: 'claimed', walker_id: walker })
  })

  it('declining leaves the walk open', async () => {
    const { shift, offerId } = await offer('16:00')
    expect((await (await post(offerId, 'decline', 'offer-decline-key-01')).json()).ok).toBe(true)
    expect((await q(`select state from public.shifts where id = $1`, [shift]))[0].state).toBe('open')
  })

  it('refuses without a token', async () => {
    const res = await list.GET(new Request('http://localhost/api/walker/offers'))
    expect(res.status).toBe(401)
  })
})
