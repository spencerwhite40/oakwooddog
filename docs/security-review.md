# Security review

A review of who can read and change what, tried the way an attacker would. It covers S-01 to S-05 and S-13.
Every attempt below is a test under `apps/web/test/security/`, and each one must fail. All SQL fixes are in
`supabase/migrations/0025_security_review.sql`, one section per finding. No secret value appears here.

## How the attempts were made

Supabase hands every signed-in person an access token. With it, and the public anon key, anyone can call
the database API directly, skipping the web app. So most attempts run straight at the database as that
person would: the `authenticated` role with their token's claims, under row-level security. Where the app
has its own route or server action for the same thing, the attempt goes through that too.

The test files:

| File | What it covers |
| --- | --- |
| `rls-matrix.test.ts` | S-04: every table and view, for anon, owner, another owner, walker, another walker and admin, for select, insert, update and delete |
| `adversarial.test.ts` | Findings 1 to 6, plus a guard on every function a signed-in user can call |
| `redirects.test.ts` | Finding 7: open redirects |
| `payments-production.test.ts` | Finding 8 and the webhook signature |
| `rate-limits.test.ts` | S-01 and finding 9 |
| `attempts.test.ts` | The S-05 attempts that already failed before this review |
| `prices.test.ts` | Prices and pay from form fields or direct writes |

## Findings

| # | Finding | Severity | Status | Commit |
| --- | --- | --- | --- | --- |
| 1 | Weather and injury system steps open to any signed-in user | High | Fixed | 3e0b71e |
| 2 | Support tickets opened in another account's name | Medium | Fixed | e650847 |
| 3 | Users could rewrite their own profile email, demo flag, deletion mark and sign-in time | High | Fixed | 9ba2300 |
| 4 | Admin second factor skipped by going to the database with a password-only token | High | Fixed | 472f6d1 |
| 5 | A dog file row could point at another household's file | Medium | Fixed | 4d610fa |
| 6 | Helper functions answered about other people's walks and accounts | Low | Fixed | 0f7d6ac |
| 7 | Open redirect after sign-in and from email links | Medium | Fixed | f0284b6 |
| 8 | Fake payments and a public webhook secret in production when no Stripe key is set | Medium | Fixed | cb3796d |
| 9 | Web sign-in limit counted only one address on one email | Low | Fixed | 03f46cf |

### 1. System steps open to signed-in users (High)

Every new database function is callable by `authenticated` unless that grant is taken away. Migration 0019
took it away from the public and anon roles but not from `authenticated`. So with an ordinary access token
anyone could:

- cancel any open or claimed walk with a full credit (`weather_hold_cancel_shift`)
- release any walker from their walks and void their strikes and deductions (`incident_release_walker`)
- run the weather sweep or apply a hold (`apply_weather_holds`, `weather_hold_apply`)

**Tried:** an owner cancelling another household's walk, and a walker releasing another walker.
**Fix:** revoke these four from `authenticated`. The admin and walker paths that need them still work, because
they run as the database owner. A guard test now lists every security definer function a signed-in user can
call and fails if one doesn't check who is calling.

### 2. Support tickets in another account's name (Medium)

`support_open_ticket` takes the user id as an argument, because the server passes it from the session. It was
still callable by `authenticated`. So a signed-in user could open a ticket as anyone, about their walk, with a
reply address of their own choosing.
**Fix:** revoke it from `authenticated`. The server calls it as the service role.

### 3. Profile fields the server sets (High)

A user could update their own `email`, `demo`, `deleted_at` and `last_sign_in_at`. The email is trusted
elsewhere. Approving an application approves the walker whose profile email matches it, and erasing an
account scrubs other records by email. So a walker could copy an applicant's email and be approved in their
place. The sign-in time is the "signed in within 15 minutes" check for closing an account.
**Fix:** the profile trigger refuses changes to these columns unless an admin or the server makes them.

### 4. Admin second factor skipped at the database (High)

The web app sends an admin to the second-factor page until Supabase reports that step done. But the database
only asked "is this an admin?". An admin's password alone gives an access token that reaches the database
directly, with every admin power.
**Fix:** `is_admin()` now refuses a token that says only the password step was done. The web server's own
transactions carry no such claim, and the server checks the second factor before it acts.

### 5. Dog file row pointing at another household's file (Medium)

An owner could insert a `dog_files` row for their own dog with any path. The file route serves a file when the
caller can see a row naming it, so a row naming another household's photo or vaccine record handed it over.
**Fix:** a row may only name a file in the owner's own household and dog folder, in the shape uploads make.

### 6. Small leaks about other walks and accounts (Low)

`shift_owner` gave the owner's account id for any walk. `shift_arrived_at` gave when the walker arrived for
any walk. `walker_claim_block` told anyone why any walker cannot claim.
**Fix:** each answers only about the caller's own walks and account. Admins and the server still see all.

### 7. Open redirect (Medium)

Sign-in, and "Sign in again" on the privacy page, return to a `next` path. The check refused `//host` but not a
backslash or a tab after the first slash, which browsers read as another site. The email link landing route
had the same gap.
**Tried:** `/\evil.example`, `/\t/evil.example`, `//evil.example`, a full URL, `javascript:` and others, on both.
**Fix:** one shared check resolves the path and keeps it only when it stays on this site.

### 8. Fake payments in production (Medium)

With no Stripe key, the app uses an in-memory fake so it runs with no keys. In production that meant two
things. The webhook took events signed with the fake's fixed secret, which is in this public repository, so
anyone could send a signed "payment succeeded" event. And bookings would have been "paid" by the fake.
This needed a misconfigured production, hence Medium.
**Fix:** in production the webhook answers 503 without `STRIPE_WEBHOOK_SECRET`, and the gateway refuses to
start without a key. Local runs with no keys are unchanged.

### 9. Web sign-in limit (Low)

Web sign-in counted tries per address and email together. Guesses spread over many addresses never stopped,
and one address could try a long list of emails.
**Fix:** also 20 tries per email and 50 per address in 15 minutes, as the walker app already does.

## Attempts (S-05)

Every attempt failed after the fixes. "Already failed" means it failed before this review too.

| Attempt | How it was tried | Result | Fix |
| --- | --- | --- | --- |
| Read another household | Owner reads households, dogs, walks, orders and live points of another household; walk page, live data and poll route | Nothing returned, pages not found, route 404 | Already failed |
| Read a dog rating as an owner | Owner reads `dog_ratings` and `dog_rating_summary` for their own dog | No rows | Already failed |
| Walker location before arrival | Walker posts points before arrival; owner reads the table, `owner_live_points` and live data | No point stored, none shown | Already failed |
| Home access outside the window | Reveal before a claim, by another walker and 25 hours after the walk; through SQL, the server helper and the app route | Refused each time | Already failed |
| Address from the board | Walker reads `board_shifts()` and the board route | No street, unit, coordinates, zip or household id | Already failed |
| One walker's token on another's shift | Walker 1 token on walker 2's walk detail and arrival step | Refused, walk unchanged | Already failed |
| Reuse or forge an opcw1 token | Swapped user, another secret, expired, refresh used as access, access used as refresh, bad prefix, deleted account | 401 each time | Already failed |
| Admin action as owner or walker | Admin functions for credit, pay, approval and roles; a direct role change; admin server actions | Refused or sent home, nothing changed | Findings 1, 4 |
| Change a price or pay through a form field | Booking with price, total, line, pay and credit fields added; direct writes to prices, order totals and pay lines | Charged the quoted price, normal pay, writes refused | Already failed |
| Path traversal on walk photos | `..`, encoded `..`, backslashes and absolute paths | 404 before any file read | Already failed |
| Open redirect | See finding 7 | Stays on the site | Finding 7 |
| Cron route without CRON_SECRET | Every cron route, GET and POST, with no header, a wrong one, a bare secret, and with no secret set | 401 each time | Already failed |
| Webhook without a valid signature | Missing, malformed, wrong secret, tampered body, stale time; the public fake secret in production | 400, or 503 in production; nothing recorded | Finding 8 |
| Other ways around row-level security | The S-04 matrix: every table and view, six callers, four operations | Matches the intended rules | Findings 1 to 6 |

## Rate limits (S-01)

Each limit below is tested in `rate-limits.test.ts`, or in `phase6Hardening.test.ts` for the admin second factor.

| Entry point | Limit |
| --- | --- |
| Web sign-in | 10 per address and email, 20 per email, 50 per address, in 15 minutes |
| Sign-up | 10 an hour per address |
| Forgot password | 5 an hour per address |
| Reset password | 10 an hour per address |
| Resend verification | 5 an hour per address |
| Meet-and-greet, walker interest, contact | 5 an hour per address each |
| Area checker | 30 an hour per address |
| Support ticket | 10 an hour per person |
| Chat | 30 a minute per person |
| Walker app sign-in | 10 per email and 30 per address in 15 minutes |
| Walker app refresh | 30 per token in 15 minutes |
| Admin second factor | 5 tries in 15 minutes |

Claims, releases, offers, photos, home access, bookings, plan changes, card setup, ratings, reports and other
signed-in actions have per-person limits in the app. Those were reviewed, not each retested.

## Headers and dependencies (S-02)

`lib/securityHeaders.ts` and `next.config.ts` were reviewed. Every response carries:

- a Content Security Policy
- HSTS
- `X-Frame-Options: DENY`
- `nosniff`
- a strict referrer policy
- a cross-origin opener policy
- a Permissions-Policy

`poweredByHeader` is off. The policy keeps `unsafe-inline` for scripts, as decided earlier for Next's inline
bootstrap. Removing it would need nonces on every page. No change.

`pnpm audit --prod` reached the registry. It found one moderate advisory (minimatch, through Expo's
fingerprint tool in the walker app) and no high or critical one, so nothing was upgraded.

## Secrets (S-03)

- **Git history:** every commit on every branch was searched for keys, tokens, private keys, database URLs
  with passwords and long values assigned to secret-named variables.
  - The only hits were test-only cron secrets in test files.
  - The only env-style file ever committed is `.env.example`, which holds placeholders.
- **Build output:** a production build's `.next` output was searched the same way. Nothing found.
  - No secret variable name appears in the browser bundles.

## Accepted, not fixed

- **Rate limits fail open.** If the database is down, the limiter lets requests through, so an outage doesn't
  lock everyone out. The address comes from the first `x-forwarded-for` entry, which the host sets. Off that
  host it can be spoofed.
- **Limits apply only in the app.** A signed-in user calling the database API directly isn't limited by the
  app. They are still bound by row-level security and each function's own checks.
- **Default grants.** New functions are still callable by `authenticated` by default. Revoking that default
  needs every needed grant listed by hand first. The guard test in `adversarial.test.ts` catches a new
  unchecked function meanwhile.
- **`walker_request_keys`** can be written by its own walker, but only affects that walker's retries.
- **`household_walker_blocks`** can be read by the blocked walker, so the board can hide those walks.
- **`weather_holds`** can be read by every signed-in user. Holds are announced to everyone anyway.
- **Dog records in storage** can be read by the walker serving that dog, by design.
- **Push tokens.** A walker could register another phone's push token to their own account. That phone would
  then get that walker's notices. Low risk.
- **Staging** still allows the fake payments gateway, since it holds test data only.
