import { readFileSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { defaults } from '@opc/config'
import { configSql } from '../src/configSql'
import { pool, sql } from './helpers'

afterAll(() => pool.end())

describe('config', () => {
  it('0011_config_seed.sql matches packages/config (run gen:config after changing defaults)', () => {
    const file = readFileSync(new URL('../../../supabase/migrations/0011_config_seed.sql', import.meta.url), 'utf8')
    expect(file).toBe(configSql())
  })
  it('the database reads the same numbers the code uses', async () => {
    const r = (await sql(`select public.cfg_int('pay', 'bandMinCentsPerHr') band, public.cfg_int('penalties', 'lateCancelCents') late`)).rows[0]
    expect(r).toEqual({ band: defaults.pay.bandMinCentsPerHr, late: defaults.penalties.lateCancelCents })
  })
})
