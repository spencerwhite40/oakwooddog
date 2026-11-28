import { describe, expect, it } from 'vitest'

const { db, withUser } = await import('@/lib/db')

async function owner(email: string) {
  const id = (await db().query(`insert into auth.users (email, raw_user_meta_data) values ($1, '{"first_name":"H","role":"owner"}') returning id`, [email])).rows[0].id as string
  const hh = (await db().query(`select id from public.households where owner_id = $1`, [id])).rows[0].id as string
  return { id, hh }
}

describe('credit_balance access (0018)', () => {
  it('answers the owner and refuses another signed-in user', async () => {
    const a = await owner('hard-a@example.test')
    const b = await owner('hard-b@example.test')
    expect(await withUser(a.id, async (c) => (await c.query(`select public.credit_balance($1) n`, [a.hh])).rows[0].n)).toBe(0)
    await expect(withUser(b.id, (c) => c.query(`select public.credit_balance($1)`, [a.hh]))).rejects.toThrow(/FORBIDDEN/)
  })
})
