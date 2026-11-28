import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { configSql } from '../src/configSql'

const out = fileURLToPath(new URL('../../../supabase/migrations/0011_config_seed.sql', import.meta.url))
writeFileSync(out, configSql())
console.log(`wrote ${out}`)
