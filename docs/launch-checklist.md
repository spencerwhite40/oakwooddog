# Launch checklist

The code is built so that launch is you opening accounts and pasting keys. Nothing here has been signed up for, bought or accepted on your behalf. IDs (OG-...) match the Operator Guide, which has the details of each step.

Work top to bottom. Each line says what to do, what it gives the app, and where to paste it.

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

## 5. Decisions and reviews only you can make

These block going live, and the site is written so it makes no claim that depends on them until they are done.

- OG-B-01 to OG-B-03: legal entity, EIN, bank account; city and state rules; the name is free to use.
- OG-B-04, OG-B-05: insurance, and contractor classification. The site says nothing about insurance until a real policy exists.
- OG-B-06 to OG-B-08: attorney review of the walker agreement, owner terms, privacy policy, cancellation policy and the Rate Sheet & Terms. Each legal page shows "Draft pending legal review" until its file in `apps/web/content/legal/` is changed to `reviewed: true` by a person.
- OG-B-09, OG-B-10: sales tax treatment and bookkeeping (CPA).
- OG-B-11: Stripe live activation. Live keys are refused until `ALLOW_LIVE_STRIPE=1` is set, which is your launch-day step.
- OG-B-12: business phone and email for the footer and Rate Sheet & Terms.
- OG-B-13, OG-B-14: the walker screening step you will actually use, and the emergency rules.
- OG-P-01 to OG-P-10: on-call phone, emergency vet, walkers, real photos with consent, copy approval, holidays and service area, support inbox, incident practice and a full dry run.
