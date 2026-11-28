import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { inject } from 'vitest'

// Each test file gets its own copy of the run's freshly migrated database, so files cannot see each
// other's shifts, walkers or config whatever order vitest runs them in. No outside services: mail goes
// to the dev outbox.
const host = process.env.PGHOST ?? '127.0.0.1'
const port = process.env.PGPORT ?? '54322'
const user = process.env.PGUSER ?? 'postgres'
const template = inject('dbName')
const fileDb = `${template}_f${randomBytes(4).toString('hex')}`
const admin = new pg.Client({ host, port: Number(port), user, password: process.env.PGPASSWORD, database: 'postgres' })
await admin.connect()
await admin.query(`create database ${fileDb} template ${template}`)
await admin.end()
process.env.OPC_TEST_DB = fileDb
process.env.DATABASE_URL = `postgres://${user}@${host}:${port}/${fileDb}`
// The copies are dropped with the run's database when the run ends (packages/db globalSetup), after
// every pool is closed; dropping one here would cut the file's still-open connections.
process.env.APP_ENV = 'test'
process.env.ADMIN_ALERT_EMAIL = 'admin@example.test'
delete process.env.RESEND_API_KEY
delete process.env.MAPBOX_TOKEN
delete process.env.STRIPE_SECRET_KEY
