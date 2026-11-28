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
- **Walkers cannot read `customer_price_cents`.** Phase 6 (0023) closed this with column grants; the walker screens only ever used the RPCs that strip it.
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

## Admin people and records (migration 0020)

- **Walker applications are the `walker_interest` rows** that `/work-with-us` already writes (rate limited, 5 an hour per connection). 0020 adds status (new, interview, approved, declined), the decision, its reason and the message sent to the applicant.
- **There is no public walker sign-up**, so approving an applicant without an account sends an invite (A-13 at `/invite/[token]`). Accepting it creates a walker account that is already approved; the agreement, training and payouts still gate the board. An applicant who already has a walker account is approved in place.
- **One invites table serves admins and walkers.** The emailed token is stored only as a SHA-256 hash, works once and expires after 7 days. The role comes from the invite row, never from the form.
- **Admin roles are business owner, operations and support** (`profiles.admin_role`). Existing admins became business owners. Only a business owner invites, changes roles or removes admins; the SQL functions refuse self removal, the last admin and the last business owner. Operations and support see the same pages today; finer page limits per role are later work.
- **P-25 typed confirmation** is the word SUSPEND (walker) or REMOVE (admin). The SQL functions check the word too, so the dialog is a guide, not the guard. Suspending releases the walker's future claimed walks to the board.
- **Refunds (P-21)** lock the order row for the whole transaction, call Stripe (test mode) or the fake first, then record the refund. Card refunds are capped at the card part still unrefunded; credit refunds at the whole order. Credit refunds use the new ledger reason `order_refund`. The `charge.refunded` webhook skips refunds already recorded by their Stripe id.
- **Closed days (blackout dates) apply to one-off booking only.** Recurring plan visits are not checked against closed days yet; the admin moves those from the schedule. Booked walks on a newly closed day are counted, not touched.
- **The service area is edited as numbers** (center and radius) on `/admin/calendar`; a map editor is not built.
- **Content and training are read only in the admin.** Training modules, the quiz and the FAQ live in `src/content`, so changes ship through code review; `/admin/content` shows them, answers included. Raising `training.version` still asks every walker to retake.

## Phase 4: walker phone app

- **The app is Expo (SDK 58) at `apps/walker-app`**, with expo-router. Its pure logic (geofence machine, halfway and shift timers, offline queue, route helpers, API schemas) lives in `packages/core` and is tested there; the app's own tests cover the API client, the queue runner, the walk session and demo mode in Node. There is no device or simulator here, so `pnpm verify` runs the app's typecheck and those tests, not a build. No EAS project exists yet: `eas.json` uses placeholder `.example` URLs and push registration skips when there is no EAS project id.
- **Bearer tokens for the app.** With Supabase Auth configured the app signs in with Supabase email and password and sends the Supabase access token, checked with `auth.getUser` on each request. Without Supabase, and only while `DEV_AUTH=1` outside production, the server issues its own HMAC-signed token (`opcw1.<payload>.<mac>`, signed with `SESSION_SECRET`, access 7 days, refresh 60 days). In production those tokens are never accepted, and with no Supabase auth every app sign-in answers 503 `NOT_CONFIGURED`. Every route then runs as that walker under row-level security.
- **Walk steps carry an idempotency key** made once on the phone. The route stores its answer in `walker_request_keys` in the same transaction as the step, so a retry after a lost answer gets the first answer back and the step never runs twice. A key reused for a different route or shift is refused. Photo uploads are keyed the same way and land at the same path on retry.
- **The offline queue sends one item at a time, in order.** Halfway and drop-off items upload the photo first, then send the step; both calls are idempotent, so a crash between them is safe. A step the server rejects (not a network error) is dropped from the queue and shown to the walker. Incident reports use their own lane so a stuck walk step never holds one back.
- **No location is recorded or sent before arrival.** On the way the phone only checks its distance to the home. Points go up in batches every 60 seconds or 30 points, and stop at drop-off.
- **Route choice is enforced when the walk starts**: `start` answers `ROUTE_REQUIRED` unless a suggested loop or "my own route" was chosen (`choose_route`). Suggested loops are fetched once per shift from Mapbox when `MAPBOX_TOKEN` is set, otherwise from a fake, and cached in `route_options`.
- **Home access is a web route**, as in Phase 1: `reveal_access` checks the window (claim to 24 hours after the walk) and logs the field names shown, and the web server decrypts with `ACCESS_KEY`. It answers `NOT_CONFIGURED` without the key.
- **Owner not at the door (P-15).** After 15 minutes from arrival the walker can close the walk. The fee and the walker's bonus are computed in the web server from config with `packages/core`, because they need the customer price the walker never sees; `system_owner_no_show` is granted to the service role only and runs after the route has checked the walker's session.
- **Demo mode has two forms.** On the phone, demo mode runs on `DemoApi`, sample data with no server and no permissions needed. On the server, `walker_profiles.demo` (set only by an admin or the seed) marks a reviewer account: it gets "Simulate arrival", which answers 404 for every real account, and triggers on `payout_lines` and `notification_outbox` drop demo walks' payouts and messages to real people. Demo walks open the halfway update after one minute so a reviewer need not wait.
- **Push goes through an adapter** (`lib/push.ts`): Expo's push service when `EXPO_ACCESS_TOKEN` is set, a fake otherwise. Tokens Expo reports as unregistered are removed. The notification dispatcher does not call it yet; wiring push into the outbox sender is a follow-up.
- **The app assumes `/api/walker/incidents`** (built separately) takes `{shiftId, type, severity, note, photoPaths}` with an `Idempotency-Key` header, and photos uploaded first through `/api/walker/shifts/{id}/photos`.
- **Walk photos** go to the Supabase `walk-photos` bucket when Supabase storage is configured, and to the local upload folder otherwise; production refuses the local folder. JPEG or PNG only, 8 MB at most, checked by their first bytes.
- **App icon and splash are placeholders** drawn from the design tokens by `apps/walker-app/scripts/make-assets.mjs`. Store text, privacy answers, permission strings and review notes are drafts in `docs/store/`; `store:check` keeps the lengths and the permission strings in line with `app.json`.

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
- **Whole shift rows are read through `shift_rows`** (migration 0024), a view that runs as the caller, because `select s.*` on the table is refused once the price column is closed. The view returns the price through `shift_price_cents()`, so a walker sees null and the owner or an admin sees the amount. Screens that pick columns use `shift_price_cents(s.id)` the same way.
- **Nightly jobs run at 08:00 to 09:00 UTC** (3 to 5 a.m. in Oakwood), so "yesterday" in Oakwood time is the finished day.
- **The look changed on Nov 28 to the owner's brief: "regal, elegant, trustworthy", not generic software.** Tokens 2.0: oak green (`#1F3B2D`) for bars, bands and the primary button, ivory pages, paper cards, ink text, and brass (`#B4925A`) for fine rules and the crest only. Cormorant Garamond sets every heading, title and price; Jost sets reading text and controls. Buttons, labels and status tags are uppercase with wide tracking; corners are nearly square (2 px controls, 4 px cards); section spacing is larger (48 and 88 px). Every contrast pair in `tokens.json` still passes WCAG AA. The walker app takes the same tokens and fonts.
- **Later on Nov 28 the owner asked for "cursive royal" with navy and gold, Oakwood's colors.** Tokens 2.1: Oakwood navy (`#172648`, deep `#0F1A33`) replaces oak green for bars, bands and the primary button; Oakwood gold (`#C2A05A`) replaces brass for rules, the crest and script accents on navy. Pinyon Script is added as a third face, used only for the wordmark, one hero phrase, section flourishes and the closing band (the `flourish` type style); it never sets reading text. Gold is never text on ivory or paper. Contrast pairs still pass WCAG AA.
- **Nov 28: the public site became a direct-response funnel to the free meet and greet** (owner's ask: "impeccable direct response copy ... optimized for funnel and conversion"). One primary action repeated on every page and in a sticky phone bar, benefit-led headlines, objection-led FAQ, promises taken word for word from the Rate Sheet & Terms, and a six-field meet-and-greet form. Social proof slots stay empty until the owner supplies real, permissioned items. Details and the placeholder list: `docs/funnel.md`.
- **Nov 28 (later): simpler copy and a quieter, more sophisticated look** (owner: "simpler copy with a sort of highly sophisticated visual vibe"). Tokens 3.0: display 64/68 and title 40/46 in Cormorant Garamond 400, heading 22/28 and price 28/32 at 500, label tracking 3.2 px, a new 3xl space (144 px) for marketing section margins. Navy and gold unchanged. The script face is dropped from the public site and the wordmark (it stays available to the walker app). Copy on every public page is cut to short lines; the home page drops the calculator and the street checker. The testimonials section is hidden in production until it has real quotes. Details: `docs/funnel.md`.
