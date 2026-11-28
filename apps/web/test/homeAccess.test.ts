import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], set() {}, delete() {} }),
  headers: async () => new Headers(),
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))

const TEST_KEY = Buffer.alloc(32, 3).toString('base64')
process.env.ACCESS_KEY = TEST_KEY
process.env.ACCESS_KEY_ID = 'k1'
process.env.LOCAL_UPLOAD_DIR = mkdtempSync(join(tmpdir(), 'opc-access-'))

const { db } = await import('@/lib/db')
const { loadOwnerHome } = await import('@/lib/owner')
const { loadHomeAccess, revealHomeAccess, saveHomeAccess } = await import('@/server/homeAccess')
const { loadIntake, loadHousehold, saveIntakeStep } = await import('@/server/intake')
const { loadDogsPage, loadDogProfile } = await import('@/server/dogs')
const { decrypt, keyringFromEnv } = await import('@opc/core/crypto')
const { SECRET_ACCESS_COLUMNS, maskSecret } = await import('@opc/core/schemas')

const q = async (sql: string, args: unknown[] = []) => (await db().query(sql, args)).rows
let n = 0
async function owner() {
  const email = `access-${++n}-${Date.now()}@example.test`
  const id = (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, '{"role":"owner","first_name":"Kim"}') returning id`, [email]))[0].id as string
  const hh = (await q(`select id from public.households where owner_id = $1`, [id]))[0].id as string
  return { id, hh, session: { userId: id, role: 'owner' as const, status: 'active' as const, email, firstName: 'Kim' } }
}
const stored = async (hh: string) => (await q(`select * from public.home_access where household_id = $1`, [hh]))[0]

const LOCKBOX = '48213'
const ALARM = 'Panel by the door, code 559900'
const DOOR = 'K7-0042'

let a: Awaited<ReturnType<typeof owner>>
let b: Awaited<ReturnType<typeof owner>>
beforeAll(async () => {
  a = await owner()
  b = await owner()
  const r = await saveHomeAccess(a.id, {
    method: 'lockbox',
    secrets: { lockboxCode: LOCKBOX, alarmInfo: ALARM, doorCode: DOOR, keyLocation: '' },
    parkingNotes: 'Driveway',
    leashLocation: 'Hook',
  })
  expect(r).toEqual({ ok: true, data: undefined })
})

describe('home access (WP-2.5)', () => {
  it('stores every sensitive field as v1: ciphertext, never plaintext', async () => {
    const row = await stored(a.hh)
    for (const col of ['lockbox_code_enc', 'alarm_info_enc', 'door_code_enc']) {
      expect(row[col]).toMatch(/^v1:k1:/)
    }
    expect(row.key_location_enc).toBeNull()
    expect(JSON.stringify(row)).not.toContain(LOCKBOX)
    expect(JSON.stringify(row)).not.toContain('559900')
    expect(decrypt(row.lockbox_code_enc, keyringFromEnv({ ACCESS_KEY: TEST_KEY, ACCESS_KEY_ID: 'k1' }))).toBe(LOCKBOX)
    expect(row).toMatchObject({ method: 'lockbox', parking_notes: 'Driveway', leash_location: 'Hook' })
  })

  it('shows saved values masked, and Show re-reads one value and logs the view', async () => {
    const v = await loadHomeAccess(a.id)
    expect(v?.secrets.lockboxCode).toEqual({ saved: true, masked: '••••13' })
    expect(v?.secrets.alarmInfo).toEqual({ saved: true, masked: '••••00' })
    expect(v?.secrets.garageCode).toEqual({ saved: false, masked: null })
    expect(maskSecret('1234')).toBe('••••')
    expect(JSON.stringify(v)).not.toContain(LOCKBOX)

    const before = (await q(`select count(*)::int n from public.audit_log where action = 'home_access_view' and entity_id = $1`, [a.hh]))[0].n
    expect(await revealHomeAccess(a.id, 'lockboxCode')).toEqual({ ok: true, data: { value: LOCKBOX } })
    const logs = await q(`select actor_id, entity, after, reason from public.audit_log where action = 'home_access_view' and entity_id = $1 order by id`, [a.hh])
    expect(logs.length).toBe(before + 1)
    expect(logs.at(-1)).toMatchObject({ actor_id: a.id, entity: 'home_access', after: { field: 'lockboxCode' } })
    expect(JSON.stringify(logs)).not.toContain(LOCKBOX)
    expect(await revealHomeAccess(a.id, 'lockbox_code_enc')).toMatchObject({ ok: false })
  })

  it('another household cannot reveal or overwrite these values', async () => {
    expect(await revealHomeAccess(b.id, 'lockboxCode')).toEqual({ ok: true, data: { value: null } })
    expect((await loadHomeAccess(b.id))?.secrets.lockboxCode.saved).toBe(false)
    await saveHomeAccess(b.id, { method: 'door_code', secrets: { doorCode: '1111' } })
    expect(decrypt((await stored(a.hh)).door_code_enc, keyringFromEnv({ ACCESS_KEY: TEST_KEY }))).toBe(DOOR)
  })

  it('the owner can edit and clear values; the method\'s own detail cannot be cleared', async () => {
    const o = await owner()
    await saveHomeAccess(o.id, { method: 'door_code', secrets: { doorCode: '2468', alarmInfo: 'Code 1357 off' } })
    const first = await stored(o.hh)
    expect(await saveHomeAccess(o.id, { method: 'door_code', secrets: { doorCode: '9753' } })).toMatchObject({ ok: true })
    const edited = await stored(o.hh)
    expect(edited.door_code_enc).not.toBe(first.door_code_enc)
    expect(edited.alarm_info_enc).toBe(first.alarm_info_enc) // left out means keep
    expect(await revealHomeAccess(o.id, 'doorCode')).toEqual({ ok: true, data: { value: '9753' } })

    expect(await saveHomeAccess(o.id, { method: 'door_code', clear: ['alarmInfo'] })).toMatchObject({ ok: true })
    expect((await stored(o.hh)).alarm_info_enc).toBeNull()
    expect(await saveHomeAccess(o.id, { method: 'door_code', clear: ['doorCode'] })).toMatchObject({ ok: false, errors: { 'secrets.doorCode': expect.any(String) } })
    expect(await saveHomeAccess(o.id, { method: 'owner_home', clear: ['doorCode'] })).toMatchObject({ ok: true })
    const cleared = await stored(o.hh)
    expect(cleared.door_code_enc).toBeNull()
    expect(cleared.method).toBe('owner_home')
    const audits = await q(`select after from public.audit_log where action = 'home_access_update' and entity_id = $1 order by id`, [o.hh])
    expect(audits.map((r) => r.after.changed)).toEqual([['doorCode', 'alarmInfo'], ['doorCode'], ['alarmInfo'], ['doorCode']])
  })

  it('refuses to save without ACCESS_KEY rather than storing plaintext', async () => {
    const o = await owner()
    delete process.env.ACCESS_KEY
    try {
      expect(await saveHomeAccess(o.id, { method: 'lockbox', secrets: { lockboxCode: '1' } })).toMatchObject({ ok: false, code: 'NOT_CONFIGURED' })
      expect(await stored(o.hh)).toBeUndefined()
      expect((await loadHomeAccess(a.id))?.secrets.lockboxCode).toEqual({ saved: true, masked: '••••' })
    } finally {
      process.env.ACCESS_KEY = TEST_KEY
    }
  })

  it('no list or board query returns these columns', async () => {
    const enc = /_enc|v1:k1:/
    // The owner pages and the wizard.
    await saveIntakeStep(a.id, 2, { dogs: [{ name: 'Biscuit', breed: 'Mix', sex: 'male', neutered: true, birthDate: '2020-01-01', weightLb: 30 }] })
    const intake = await loadIntake(a.id)
    const dogId = intake!.dogs[0]!.id
    for (const out of [intake, await loadDogsPage(a.id), await loadDogProfile(a.id, dogId), await loadHousehold(a.id), await loadOwnerHome(a.session)]) {
      const s = JSON.stringify(out)
      expect(s).not.toMatch(enc)
      expect(s).not.toContain(LOCKBOX)
    }

    // The walker board and the claimed walk's detail.
    const walker = (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, '{"role":"walker"}') returning id`, [`w-access-${Date.now()}@example.test`]))[0].id
    const svc = (await q(`select id from public.services where code = 'walk30'`))[0].id
    const shift = (
      await q(
        `insert into public.shifts (household_id, service_id, tier, scheduled_start, duration_min, walker_minutes, dog_ids, dog_count, max_size_class, customer_price_cents, state, walker_id, claimed_at)
         values ($1, $2, 'one_off', now() + interval '1 day', 30, 40, array[$3::uuid], 1, 'medium', 2800, 'claimed', $4, now()) returning id`,
        [a.hh, svc, dogId, walker],
      )
    )[0].id
    const c = await db().connect()
    try {
      await c.query('begin')
      await c.query(`select set_config('role', 'authenticated', true), set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: walker, role: 'authenticated' })])
      const board = await c.query(`select * from public.board_shifts()`)
      expect(board.fields.map((f) => f.name).filter((f) => enc.test(f))).toEqual([])
      const detail = (await c.query(`select public.walker_shift_detail($1) as r`, [shift])).rows[0].r
      expect(detail.ok).toBe(true)
      expect(JSON.stringify(detail)).not.toMatch(enc)
      expect(JSON.stringify(detail)).not.toContain(LOCKBOX)
      await expect(c.query(`select lockbox_code_enc from public.home_access`)).resolves.toMatchObject({ rowCount: 0 })
      await c.query('rollback')
    } finally {
      c.release()
    }
    expect(Object.values(SECRET_ACCESS_COLUMNS).every((col) => col.endsWith('_enc'))).toBe(true)
  })
})
