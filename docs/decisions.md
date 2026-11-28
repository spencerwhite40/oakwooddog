# Decisions

Choices made while building, where the plan left room or two documents disagreed. Newest last. Each line says what was chosen and why.

## Structure

- **Migrations live in `supabase/migrations`.** One ordered list of SQL files is the database's source of truth; a fresh database is built from them alone and the tests run against that.
- **Money logic lives once, in `packages/core` (TypeScript).** Pricing, fees, pay, penalties, credits and billing are pure functions with tests. The web app and checkout call the same `quoteVisit`; the database stores the results.
- **Config lives in `packages/config`.** Every price, fee, rate and limit has a default there; the `config` table that admins edit overlays it. Migration `0011` is generated from the defaults and a test keeps the two equal.
- **Walker actions are SQL functions** (`claim_shift`, `release_shift`, `mark_arrived`, ...). They run as security definer under an advisory lock, so a claim race has exactly one winner. Each returns `{ok, data}` or `{ok:false, code, message}`.
- **Showing home access details is a web route**, not a SQL function, because the encryption key (`ACCESS_KEY`) must never be inside the database.
- **Scheduled jobs are Next.js routes under `/api/cron/*`**, triggered by the host's cron (a `vercel.json` schedule) and protected by `CRON_SECRET`.
- **The server reaches Postgres directly** (`DATABASE_URL`) and sets `role` and `request.jwt.claims` per transaction, so every read runs under row-level security as the signed-in user.
- **Notifications go through an outbox table.** SQL functions insert `notification_outbox` rows; the copy is rendered later from `packages/core/notifyText.ts`, so wording lives in one place.
- **Role checks run in layouts** (`requireRole`, `requireAdmin`) rather than `middleware.ts`. Layouts run on every request with the database at hand; middleware would need a second lookup. Row-level security is the real protection either way.
- **Dev sign-in mode.** With `DEV_AUTH=1` (refused in production), sign-in checks the email only and sets a signed cookie, so the whole app runs and is tested without a Supabase project.

## Rules the plan left open

- **The G1 dog-limit guard uses bipartite matching** (Kuhn's algorithm) so a walker's overlapping dogs are counted correctly when shifts share dogs.
- **`take_floor_applied`** marks a shift whose pay was raised to keep the platform's floor take; such shifts skip the hourly-rate check (D7.7).
- **Owners can block a walker.** The wireframe skeleton wins over the plan here, which only mentioned asking for a change.
- **The chat filter blocks "key under" anywhere**, stricter than the plan's example list, because it is the most common way access details leak.
- **One rating per dog per shift** (`dog_ratings` unique on `shift_id, dog_id`) and **one chat thread per walker per shift** (a replacement walker gets a new thread).
- **Walkers can technically select `customer_price_cents`** from their own shifts table rows; the app only uses the RPCs that strip it. A column-level grant is a later hardening step.
- **Services are seeded in migration `0012`**; their prices still come from config.
- **Admins need a second factor** (A-12 listed it as "decision pending"; the default, required for every admin, was taken). With Supabase Auth it is TOTP; the dev sign-in has none.
- **Admin first account** comes from `ADMIN_EMAIL` and `ADMIN_PASSWORD` through `pnpm --filter @opc/db seed:admin`. The sign-up trigger never grants admin.
- **Admin navigation lists only pages that exist.** The skeleton says a link to something unlisted is a bug, so each phase adds its pages to `components/admin/nav.ts`.

## Design system

- The design system document wins over WP-1.1 where they differ: the secondary button has a navy outline, not gold (gold on white is 2.25:1).
- Added `border-control` (navy-soft) for input, checkbox, radio and switch edges: `border-default` is 1.51:1 on white and fails the 3:1 rule for controls. Dividers and card borders keep `border-default` as decorative.
- Added `focus-ring-inverse` (white) for focus on navy surfaces.
- In Tailwind the "Secondary" type style is `text-small`, because `text-secondary` is the text color.
- Sizes and spacing are in rem so text scales to 200%; radii stay in px.
- Danger button hover is an underline (there is no darker red token). Checkboxes have square corners. Toasts stay 5 seconds. Only info banners can be dismissed (G-16).
- Icons use `lucide-react`, as the design system names Lucide.
- `@opc/ui` components with hooks are client components; `Avatar` and `RatingStars` are split out so the rest of the display set can render on the server.

## Public repo

- **The repository is public** at the owner's choice; the plan documents stay out of it (`docs/project/` is ignored). Nothing secret is committed: every key is read from the environment (see `.env.example`).
- **No GitHub Actions.** The owner asked for none. `pnpm verify` runs type checks, the raw-value lint, unit tests and the database tests locally.

## Phase 2

- **Intake wizard lives at `/welcome`** (skeleton A-05 wins over the plan's `/app/intake`). A household can have up to 4 active dogs; each visit takes up to 2.
- **Booking never trusts `intake_progress.completed_at`**, which owners can write under row-level security; the booking guard recomputes readiness from the dogs, photos, vaccine records and agreements.
- **Any signed-in user can call `write_audit`**, but each row records `auth.uid()` as the actor, so a user can only write rows in their own name. Owner actions (home access views) need it. Restricting action names per role is a later hardening step.
- **Admin routes use `/admin/pricing`, `/admin/customers` and `/admin/credit`** where the skeleton says config, owners and credits; the nav lists them by their skeleton names.
- **Server action uploads allow 32 MB** so three 10 MB photos fit in one submit.
- **Each web test file gets its own copy of the run's database** (`create database ... template`), so no file sees another's shifts, walkers or config whatever order vitest picks. The copies are dropped with the run's database at the end.

## Phase 6

- **Payouts wait for an admin.** The hourly payouts job builds last week's batch after 09:00 Oakwood time on Monday, but it sends only payouts an admin approved on D-09 ("Approve payout batch"). Approving sends at once through the same routine the job uses.
- **No payout account means held, not lost.** A walker who has not finished Stripe onboarding gets a held payout. It goes out on the first hourly run after Stripe reports payouts enabled. A deactivated walker is still paid what they earned.
- **Negative weeks carry forward.** When deductions are more than earnings, nothing is sent and the shortfall comes off the next week.
- **No double pay.** Each transfer uses the payout id as its Stripe transfer group and idempotency key, and a run first looks up the group, so a run cut off after Stripe accepted the transfer marks it paid instead of sending again. Failed payouts are retried every 24 hours up to 5 tries; the admin is alerted from the second failure.
- **The board does not wait for payout setup.** Walkers can claim walks before onboarding (as the plan has it); W-12 and the earnings page show a setup banner.
- **Payout onboarding lives at `/walker/payout`.** With no Stripe key, `/walker/payout/test-onboarding` stands in for Stripe's hosted page so the flow can be tried end to end. It refuses to work with a real key.
- **CSV amounts are plain numbers.** Text cells are guarded against spreadsheet formulas; amount cells are not, so negative amounts stay numbers.
- **Walker pay detail lists walk and late-cancel pay only.** Deductions appear as their own lines.
- **Walkers cannot read `customer_price_cents`.** Column privileges replace the table grant on `shifts`, and `shift_price_cents()` answers the owner, an admin or a server step. A migration that adds a column to `shifts` must grant select on it.
- **`write_audit` is limited per role** through `audit_action_roles`. Admins and server steps may write any action.
- **Data export downloads need the person signed in.** The emailed link holds only the request id; the file is built at download time for its owner and never holds access codes or Stripe ids. An admin confirms each request on D-12 first.
- **Closing an account needs the typed word DELETE and a sign-in in the last 15 minutes** (`profiles.last_sign_in_at`), since dev auth has no password to ask for again. "Sign in again" signs out and returns to the privacy page.
- **Unused credit goes back to the card at close,** against the newest card charges. Anything that cannot be refunded that way becomes an admin task.
- **Erasure runs 30 days after closing** (`deletion.eraseAfterDays`) unless an admin holds it with a reason. Kept records (orders, payouts, incidents, the audit log) stay with their ids and lose names.
- **CSP keeps `'unsafe-inline'` for scripts** because App Router writes inline bootstrap scripts and nonces would make every page dynamic. Everything else is locked to the app, Stripe, Plausible and the Supabase project.
