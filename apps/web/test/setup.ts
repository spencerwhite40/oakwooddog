import { inject } from 'vitest'

// Point the app at the throwaway test database. No outside services: mail goes to the dev outbox.
const host = process.env.PGHOST ?? '127.0.0.1'
const port = process.env.PGPORT ?? '54322'
process.env.DATABASE_URL = `postgres://${process.env.PGUSER ?? 'postgres'}@${host}:${port}/${inject('dbName')}`
process.env.APP_ENV = 'test'
process.env.ADMIN_ALERT_EMAIL = 'admin@example.test'
delete process.env.RESEND_API_KEY
delete process.env.MAPBOX_TOKEN
delete process.env.STRIPE_SECRET_KEY
