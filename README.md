# Oakwood Pet Care

Dog walks and check-ins in Oakwood, Ohio. Owners book and pay on the website; vetted local walkers claim walks from a board and do them with the walker phone app; the office runs the schedule, weather holds, incidents and weekly payouts from the admin.

Start here:

- **[docs/launch-checklist.md](docs/launch-checklist.md)**: what to open, paste and decide to go live. Nothing has been signed up for or bought.
- **[docs/BUILD_REPORT.md](docs/BUILD_REPORT.md)**: what was built against the plan, what is stubbed, and what is still open.
- **[docs/decisions.md](docs/decisions.md)**: every choice made where the plan left room.
- **[docs/runbook.md](docs/runbook.md)**: what the office does when something goes wrong on a walk.

## What is in the repo

| Path | What it is |
| --- | --- |
| `apps/web` | The Next.js 16 site: public pages, owner app (`/app`), walker web (`/walker`), admin (`/admin`), the walker app API (`/api/walker`), webhooks and scheduled jobs (`/api/cron`). |
| `apps/walker-app` | The Expo (SDK 58) walker phone app. Store text drafts are in `docs/store/`. |
| `packages/core` | Pure logic with tests: prices, fees, pay ramp, penalties, credits, billing, payouts, geofence, offline queue, notification wording. |
| `packages/config` | Every price, fee, rate and limit, with defaults. Admins override them in `/admin/pricing`. |
| `packages/db` | Seeds and the database test harness. |
| `packages/ui`, `packages/design-tokens` | The design system: components and tokens. |
| `supabase/migrations` | The database, as ordered SQL files. A fresh database is built from these alone. |

## Run it locally

No accounts are needed: payments, email, maps, push and texts all run on fakes until their keys are set.

```sh
pnpm install
cp .env.example apps/web/.env.local   # keep DEV_AUTH=1
pnpm --filter @opc/db seed            # demo data (refuses in production)
pnpm --filter @opc/web dev            # http://localhost:3000
```

The database is Postgres 16 with the migrations applied (the Supabase CLI's `supabase start` does this, or any Postgres on port 54322). The launch checklist has the full steps, including making yourself an admin.

## Checks

```sh
PGHOST=127.0.0.1 PGPORT=54322 PGUSER=postgres pnpm verify
```

That runs the type checks, the design-token lint (no raw colors or sizes), and every unit and database test. Each test run builds its own database from the migrations. There is no CI by the owner's choice, so run it before merging.

## Rules the code keeps

- Every read runs under row-level security as the signed-in person. The walk board never carries an address; home access details are encrypted on the server and shown to a walker only from claim to 24 hours after the walk, with every view logged.
- No location is recorded before the walker arrives.
- Stripe stays in test mode until `ALLOW_LIVE_STRIPE=1` is set on launch day.
- No secrets are committed. Every key comes from the environment (`.env.example` lists them).
