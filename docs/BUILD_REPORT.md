# Build report

The whole plan (Phases 0 to 6 and the Stage S hardening and QA items the engine owns) is built and merged into `main`. What is left is launch work that needs your accounts, your decisions or a real phone. This report follows plan section L's completion output.

Written November 28, 2026.

## Result

`pnpm verify:all` passes: every check that can run without live accounts or a phone is green.

| Package | Tests |
| --- | --- |
| apps/web (unit, database, security matrix, acceptance scenarios) | 804 |
| packages/core | 248 |
| packages/design-tokens | 166 |
| packages/ui | 84 |
| packages/db | 41 |
| apps/walker-app | 19 |
| packages/config | 5 |
| **Total** | **1,367** |

`next build` compiles. The walker app typechecks and its tests pass; it has not been built for a phone (no EAS project yet).

### Section L items

| Item | Result |
| --- | --- |
| L1 Owner journey | Pass. The real email provider's delivery needs staging. |
| L2 Walker onboarding | Pass |
| L3 Board with no address; 21-way claim race, one winner | Pass |
| L4 Pay ramp | Pass |
| L5 Walk on the device path | Pass (the phone app's own logic, run in Node) |
| L6 Completion, chat close, rating, no tips | Pass |
| L7 Penalties | Pass |
| L8 Auto-book and offers, no force-assign | Pass |
| L9 Billing, retries, cancellation tiers | Pass |
| L10 Payout reconciles to the cent, runs once | Pass |
| L11 Margin and the $5 per hour floor | Pass |
| L12 Security: all 141 database functions refuse anonymous calls | Pass |
| L13 Privacy and retention | Pass |
| L14 Real phone | **Needs a device** |
| L15 Quality gates and secret scan | Pass. Lighthouse needs a deployed site. |
| Credits, cancellation tiers, unclaimed walks, weather hold, incident, support/training/accounts/demo | Pass |
| S-06 load (200 board reads, 20 claims at once, 50 walks posting points) | Pass; no double claim. Median board read 24 ms locally. |

## Work packages

Every work package in Phases 0 to 6 is built. Where part of one waits on an outside account, it runs on a tested fake and is marked here.

| Phase | Work packages | Status |
| --- | --- | --- |
| 0 Foundations | WP-0.1 to 0.8 | Done |
| 1 Public site | WP-1.1 to 1.9 | Done. Legal pages show "Draft pending legal review" until a person marks each reviewed. |
| 2 Owner accounts, intake, billing | WP-2.1 to 2.14 | Done. Stripe runs in test mode or on the fake; email runs on the fake until `RESEND_API_KEY` is set. |
| 3 Shifts, board, pay, penalties | WP-3.1 to 3.16 | Done |
| 4 Walker phone app | WP-4.1 to 4.14 | Done in code and tests. Not yet built or run on a phone. Route loops use a fake until `MAPBOX_TOKEN` is set. Store text, icon and splash are drafts. |
| 5 Owner live view, chat, ratings | WP-5.1 to 5.8 | Done |
| 6 Payouts, metrics, alerts, privacy | WP-6.1 to 6.11 | Done. Stripe Connect onboarding has a test stand-in until a key is set. D-15 has the margin, scorecard and alert tabs only. |
| Stage S | S-01 to S-06, S-11, S-13, Z-18 | Done; findings and fixes are in `docs/security-review.md` |

Bugs the final checks found and fixed: new owners could not book (readiness ignored the terms accepted at the last intake step); owners had no way to move a missed walk's credit back to their card; an admin card or credit refund could repay money the system had already credited. The security review fixed nine more, three of them high (see that document).

## Defaults to check (S-11)

Every line in `docs/decisions.md` was reviewed. All are accepted except these, which are flagged for you (stage S-14):

| Default | Why it is flagged | Where to change it |
| --- | --- | --- |
| Walker "I'm hurt" incident releases their walks with no strike | Right for safety, but it could be used to drop walks freely | `supabase/migrations/0019`, `release_shift` |
| Recurring plan visits ignore closed days | Only one-off booking checks them; the office moves plan visits by hand | `server/billing.ts`, `/admin/calendar` |
| Operations and support admins see the same pages | Finer limits per role are not built | `profiles.admin_role`, admin layouts |
| Erasure runs 30 days after an account closes | A legal choice | config `deletion.eraseAfterDays` |
| Access-view logs kept 24 months; route points and chat 12 months | A legal and insurance choice | retention job in migration 0023, config `retention.routeMonths`, `retention.chatMonths` |
| Payouts wait for an admin each Monday | Safer, but someone must approve every week | `/admin/payouts` |
| Scripts allow inline code in the security policy | Needed by Next.js without making every page dynamic | `src/lib/securityHeaders.ts` |
| Rate limits let requests through if the database is down | Keeps the site up, at the cost of the limit | `src/lib/rateLimit.ts` |
| Plans need at least 2 visits a week | From config | config `recurring.minVisitsPerWeek` |
| Incident photos are listed by file name for the office | No storage bucket to show them from yet | `/admin/incidents` |

## Environment values still missing

Nothing outside is connected yet. The app needs these set by you (see `.env.example` and the launch checklist):

`DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SITE_URL`, `SESSION_SECRET`, `CRON_SECRET`, `ACCESS_KEY`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_ALERT_EMAIL`, `ADMIN_ONCALL_PHONE`, `RESEND_API_KEY`, `MAIL_FROM`, `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CONNECT_CLIENT_ID`, `MAPBOX_TOKEN`, `MAPBOX_PUBLIC_TOKEN`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`, `EXPO_ACCESS_TOKEN`. Optional: `SENTRY_DSN_WEB`, `ANALYTICS_ID`.

## Blockers

The site is not deployed. Production sign-in needs Supabase Auth, and the email-only dev sign-in is refused outside development, so a public deploy without a Supabase project would let nobody in. Once you have a Supabase project, any Next.js host works; `apps/web/vercel.json` holds the job schedules.

## Launch gates still open (plan K2)

1. Employment attorney writes the walker agreement and approves the penalty and strike terms.
2. Attorney reviews terms, privacy, cancellation, and the location and photo consents.
3. General liability insurance that covers dog walking.
4. Stripe live account and Connect, with a real charge, refund and payout tested by hand.
5. Apple and Google developer accounts; build and submit the walker app.
6. Domain, sending domain with SPF and DKIM, and a business phone.
7. An outside person reviews the row-level security and the access-detail flow. The internal review is done (`docs/security-review.md`), which does not replace this.
8. One backup restore, written down.
9. A refund and dispute policy, linked from the cancellation page.
10. The walker screening step you will use in practice.

Also still yours: the release candidate tag (`v1.0.0-rc1`, stage S-15) once you have read this report, the reviewer account for app review, real photos, the on-call phone and a backup person, and the attorney and insurer reading `docs/runbook.md`.
