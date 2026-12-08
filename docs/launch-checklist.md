# Launch checklist

The code is built so that launch is you opening accounts and pasting keys. Nothing here has been signed up for, bought or accepted on your behalf. IDs (OG-...) match the Operator Guide, which has the details of each step.

Work top to bottom. Each line says what to do, what it gives the app, and where to paste it.

**Hosting on Render (today's setup): follow [go-live-render.md](go-live-render.md)** for the exact clicks, Render setting names, the Stripe webhook, Supabase redirect URLs, Resend DNS and the launch-day test list. The admin **Go-live** page (`/admin/go-live`) shows what is connected and has a test button for each service. The list below is the general version (it assumes Vercel).

## 1. Run it locally (no accounts needed)

1. Install Node 22 and pnpm 10, then `pnpm install`.
2. Start Postgres 16 on port 54322 and apply `supabase/migrations` in order (or `supabase start` with the Supabase CLI).
3. Copy `.env.example` to `apps/web/.env.local` and keep `DEV_AUTH=1`.
4. Load demo data: `DATABASE_URL=... pnpm --filter @opc/db seed`. Make yourself an admin: `ADMIN_EMAIL=... ADMIN_PASSWORD=... pnpm --filter @opc/db seed:admin`.
5. `pnpm --filter @opc/web dev` and open http://localhost:3000.
6. `pnpm verify` runs every check and test.

## 2. Accounts to open (each one is yours to sign up for)

| Step | Service | What you paste | Cost, as the Operator Guide lists it |
| --- | --- | --- | --- |
| OG-C-01 | Supabase: a staging and a production project, US East | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `DATABASE_URL` (the pooled connection string) | Free tier for staging; production needs a paid plan for backups |
| OG-R-07 | A web host for the Next.js app (Vercel is the default) connected to this repo, production branch `main` | Host project settings; the env values below | Host's own pricing |
| OG-R-08 | A domain and DNS | `SITE_URL` | Registrar's pricing |
| OG-C-04 | Resend, with the sending domain's DNS records | `RESEND_API_KEY`, `MAIL_FROM` | Free tier covers early volume |
| OG-C-03 | Mapbox: a server token and a public token limited to your site | `MAPBOX_TOKEN`, `MAPBOX_PUBLIC_TOKEN` | Usage-based with a free allowance |
| OG-C-02 | Stripe in test mode, with Connect (Express) turned on | `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_CONNECT_CLIENT_ID`; `STRIPE_WEBHOOK_SECRET` after the webhook is added | No monthly fee; per-charge fees |
| OG-A-05 | Twilio, one Ohio number and the US messaging registration | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | Number and per-message fees |
| OG-A-03, OG-A-04 | Expo, plus Apple and Android push credentials | `EXPO_ACCESS_TOKEN` | Expo's own pricing |
| OG-A-01, OG-A-02 | Apple Developer Program and Google Play Console, for the walker app | Store credentials | $99 a year and a one-time $25 |
| OG-R-09 | Sentry (optional) | `SENTRY_DSN_WEB` | Free tier |
| OG-C-07 | Cookie-free analytics (optional) | `ANALYTICS_ID` | Optional |

## 3. Secrets you make yourself

- `ACCESS_KEY` (OG-C-05): `openssl rand -base64 32`. Keep it in two places. If it is lost, saved door and key instructions cannot be read again.
- `SESSION_SECRET` and `CRON_SECRET`: 32 or more random characters each.
- `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_ALERT_EMAIL`, `ADMIN_ONCALL_PHONE` (OG-C-06, OG-P-01).

## 4. Switch on in production

1. Set `APP_ENV=production` and remove `DEV_AUTH` (the app refuses to start with it on).
2. Apply the migrations to the production database, then run `seed:admin` once with the Supabase keys set. Never run the demo `seed` in production (it refuses).
3. In Supabase Auth, turn on email confirmation, set the site URL and the redirect URL `SITE_URL/auth/callback`, and allow TOTP multi-factor.
4. Sign in at `/admin/signin`, scan the QR code with an authenticator app, and check the dashboard loads.

## 5. Scheduled jobs

`apps/web/vercel.json` lists every job with its schedule. Each route answers only with `Authorization: Bearer CRON_SECRET`, which Vercel sends when `CRON_SECRET` is set in the project. On another host, call the same routes from its scheduler with that header, or call the single `/api/cron/tick` route, which runs every job that is due (`?window=5` for a 5-minute scheduler) and records heartbeats for the Go-live page. On Render, the `oakwood-test-jobs` cron service does this through `scripts/cron-tick.mjs`.

| Job | Schedule (UTC) | What it does |
| --- | --- | --- |
| `/api/cron/incidents` | every minute | Escalates an emergency report nobody has picked up after 5 minutes |
| `/api/cron/notifications` | every 5 minutes | Sends queued emails, texts and pushes, holding them through quiet hours |
| `/api/cron/weather`, `autobook`, `unclaimed`, `no-shows` | every 5 minutes | Weather hold follow-ups, auto-book, the unclaimed walk timeline, walker no-shows |
| `/api/cron/alerts` | every 5 minutes | Office alerts: walks with no walker, lost GPS on a walk, failed card payments, walker no-shows, low take |
| `/api/cron/pay` | every 15 minutes | Moves the posted pay up the ramp as a walk gets closer |
| `/api/cron/billing`, `payouts` | hourly | Sunday plan billing; the Monday payout batch, which pays only after you approve it in `/admin/payouts` |
| `/api/cron/stats`, `retention`, `data-requests` | nightly, 08:00 to 09:00 UTC | Walker metrics, deleting old route points and chat, due account erasures |

Jobs that run every minute or every few minutes need a host plan that allows that often; check your host's cron limits before launch. The plan (stage R-08) turns jobs on one at a time, watching `/admin/reports` alerts after each.

## 6. Walker phone app

Step by step for an iPhone, from accounts to TestFlight to a locked-phone test walk: **`docs/iphone-app.md`**. In short:

1. `npx eas-cli@latest login`, then `npx eas-cli@latest init` in `apps/walker-app` (adds the project id to `app.json`; push registration is skipped until it exists).
2. `npx eas-cli@latest build --platform ios --profile production --auto-submit` builds and sends it to TestFlight. Build numbers are kept by EAS (`appVersionSource: remote`).
3. Both `preview` and `production` in `apps/walker-app/eas.json` point at `https://oakwood-test.onrender.com`. Change `EXPO_PUBLIC_API_BASE_URL` there when the real domain is live, then build again.
4. Store listing text, privacy answers, permission strings and review notes are drafts in `docs/store/`. `pnpm --filter @opc/walker-app store:check` keeps them in line with `app.json`. The icon and splash come from the site's crest (`node scripts/make-assets.mjs`).
5. App review needs a public support page or email; put one on the site first.
6. The reviewer account: invite a walker from `/admin/walkers`, then mark it as a demo account in the database as the owner, `update public.walker_profiles set demo = true where user_id = '<their id>'`, and give it a demo household. Demo walks never create payouts or message real people.

## 7. Before the first real walk

- Set `ADMIN_ONCALL_PHONE` to the phone that will answer emergencies, and `ADMIN_ALERT_EMAIL` to the inbox that gets office alerts.
- Each walker sets up payouts at `/walker/payout` (Stripe Express). Payouts wait for your approval each Monday in `/admin/payouts`.
- The runbook (`docs/runbook.md`) and the weather, cancellation and credit rules need your attorney's and insurer's sign-off (plan item Z-28).

## 8. Decisions and reviews only you can make

These block going live, and the site is written so it makes no claim that depends on them until they are done.

- OG-B-01 to OG-B-03: legal entity, EIN, bank account; city and state rules; the name is free to use.
- OG-B-04, OG-B-05: insurance, and contractor classification. The site says nothing about insurance until a real policy exists.
- OG-B-06 to OG-B-08: attorney review of the walker agreement, owner terms, privacy policy, cancellation policy and the Rate Sheet & Terms. Each legal page shows "Draft pending legal review" until its file in `apps/web/content/legal/` is changed to `reviewed: true` by a person.
- OG-B-09, OG-B-10: sales tax treatment and bookkeeping (CPA).
- OG-B-11: Stripe live activation. Live keys are refused until `ALLOW_LIVE_STRIPE=1` is set, which is your launch-day step.
- OG-B-12: business phone and email for the footer and Rate Sheet & Terms.
- OG-B-13, OG-B-14: the walker screening step you will actually use, and the emergency rules.
- OG-P-01 to OG-P-10: on-call phone, emergency vet, walkers, real photos with consent, copy approval, holidays and service area, support inbox, incident practice and a full dry run.
