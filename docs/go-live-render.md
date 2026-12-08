# Going live on Render: plug-and-play steps

This is the exact path from today's test copy (`oakwood-test.onrender.com`) to the real site. The code is
ready: each account below gives you a few values, you paste them into Render, and the site uses them on its
next start. Nothing here has been signed up for on your behalf.

While you work, keep **Admin → Settings → Go-live** (`/admin/go-live`) open. It shows every service as
Connected, Missing or Needs attention, lists the exact Render setting names, and has a test button for
email, texts, Stripe, sign-in and maps. It never shows a secret's value.

**Where settings go.** In Render, open the **oakwood-test** web service, then **Environment**, then
**Add Environment Variable**. Paste the name exactly as written here (capital letters, underscores) and the
value. **Save, rebuild and deploy** applies it. Never paste a key into chat, email or this repository.

Two Render services exist today:

| Service | What it is |
| --- | --- |
| `oakwood-test` (web) | The site. Its start command applies new database migrations, then starts. |
| `oakwood-test-jobs` (cron, every 5 minutes) | Runs `scripts/cron-tick.mjs`, which calls `/api/cron/tick` on the site. That route runs every job that is due and records a heartbeat for the Go-live page. |

`render.yaml` at the repository root describes the same two services, in case you ever rebuild them
from scratch (Render: **New → Blueprint**).

---

## 0. Start these today (they take the longest)

1. **Twilio US texting registration (A2P 10DLC)**: 1 to 3 weeks. See step 6. Until it is approved,
   texts are not delivered, and the site sends them as email instead.
2. **The domain**: step 1. Email and Stripe both want it.
3. **Apple Developer Program** ($99/year) for the iPhone walker app: approval can take a day or two.

## 1. Domain (about $15/year)

1. Buy the domain at any registrar (Cloudflare, Namecheap, Squarespace Domains, Google Domains' successor).
2. In Render, open `oakwood-test`, then **Settings → Custom Domains → Add Custom Domain**. Add
   `yourdomain.com` and `www.yourdomain.com`.
3. Render shows the DNS records to add (a CNAME for `www`, and an A or ALIAS record for the bare domain).
   Add exactly those at your registrar. Render issues the HTTPS certificate on its own once DNS resolves
   (minutes to a few hours).
4. Set in Render: `SITE_URL` = `https://yourdomain.com` (https, no trailing slash).

## 2. Supabase: database, sign-in and photo storage (free to start; Pro $25/month for daily backups)

The test copy runs on Render's own Postgres with stand-in sign-in. Production uses a Supabase project.

1. At supabase.com, **New project**. Region: **East US (North Virginia)**. Save the database password
   somewhere safe.
2. **Project Settings → API**. Copy:
   - Project URL → `SUPABASE_URL`
   - `anon` `public` key → `SUPABASE_ANON_KEY`
   - `service_role` key → `SUPABASE_SERVICE_ROLE_KEY` (server only; never anywhere else)
3. **Connect** (top of the project page) → **Session pooler** → copy the URI. Put your database password in
   it (if the password has symbols like `@` or `#`, use one without, or URL-encode it). That is
   `DATABASE_URL`. Use the Session pooler: Render cannot reach Supabase's direct connection.
4. **Authentication → URL Configuration**:
   - Site URL: `https://yourdomain.com`
   - Redirect URLs: add `https://yourdomain.com/auth/callback`
5. **Authentication → Sign In / Providers → Email**: Email on, **Confirm email** on.
6. **Authentication → Emails → SMTP Settings**: turn on custom SMTP so sign-up and password emails come
   from you and are not limited to a few an hour. After step 3 (Resend):
   host `smtp.resend.com`, port `465`, username `resend`, password = your Resend API key,
   sender = the same address as `MAIL_FROM`.
7. **Authentication → Multi-Factor**: make sure **TOTP (authenticator app)** is allowed. Your admin
   sign-in requires it.

You do not run any SQL by hand. When the site starts with this `DATABASE_URL`, it creates every table
(each migration once, recorded in `opc_migrations`) and adds no demo data. It refuses the test copy's
database and any database that is not Supabase.

## 3. Resend: email (free up to 3,000/month)

1. At resend.com, **Domains → Add Domain** → `yourdomain.com` (Resend suggests a `send.` subdomain for
   the return path; accept its defaults).
2. Add every DNS record Resend lists (an MX and a TXT for SPF, a TXT for DKIM, and the optional DMARC TXT)
   at your registrar, exactly as shown. Wait for **Verified**.
3. **API Keys → Create API Key** (Sending access, this domain). Copy it → `RESEND_API_KEY`.
4. `MAIL_FROM` = `Oakwood Pet Care <hello@yourdomain.com>` (any address on the verified domain).
5. Also set `ADMIN_ALERT_EMAIL` = the inbox for office alerts.
6. Go-live page: **Send a test email**. It arrives at `ADMIN_ALERT_EMAIL`.

## 4. Stripe: card payments (no monthly fee; 2.9% + 30¢ per charge)

Start in **test mode** (the toggle in Stripe's top bar). Everything below is the same for live mode on
launch day, with live keys.

1. Create the account at stripe.com. Fill in the business details when you are ready for live mode
   (legal entity, EIN, bank account).
2. **Developers → API keys**: copy the Publishable key → `STRIPE_PUBLISHABLE_KEY`, and reveal the Secret
   key → `STRIPE_SECRET_KEY`.
3. **Developers → Webhooks → Add endpoint**:
   - Endpoint URL: `https://yourdomain.com/api/stripe/webhook`
     (until the domain works you can use `https://oakwood-test.onrender.com/api/stripe/webhook`;
     change it when `SITE_URL` changes)
   - Events: `payment_intent.succeeded`, `payment_intent.payment_failed`, `charge.refunded`,
     `setup_intent.succeeded`. Add `account.updated` only if other walkers will be paid through Stripe
     Connect (as **Events on Connected accounts**).
   - After saving, reveal the **Signing secret** (`whsec_...`) → `STRIPE_WEBHOOK_SECRET`.
4. Go-live page: **Check Stripe**. It confirms the key, the mode, that the webhook points at your
   `SITE_URL`, and that it has every event above.
5. Test it: book a walk as an owner with card `4242 4242 4242 4242`, any future date, any CVC. Refund it
   from Admin → Orders. Both show in Stripe.
6. **Launch day**: switch Stripe to live, repeat steps 2 and 3 with live keys and a live webhook, replace
   the three values, and add `ALLOW_LIVE_STRIPE` = `1`. Without that last one the site refuses live keys.

Your earnings go to your Stripe balance and then to your bank on Stripe's payout schedule. Stripe Connect
(`STRIPE_CONNECT_CLIENT_ID`) is only for paying other walkers; skip it while you walk alone.

## 5. Your own secret keys

Make these yourself (on a Mac: Terminal; or any password manager's generator):

- `ACCESS_KEY`: run `openssl rand -base64 32`. It encrypts door codes and key instructions.
  **Keep a copy in your password manager.** If it is lost, saved door codes cannot be read.
  `ACCESS_KEY_ID` = `k1`.
- `CRON_SECRET`: 32+ random characters. Already set on the test copy; reuse it. The `oakwood-test-jobs`
  cron service must have the **same value**.
- `SESSION_SECRET`: 32+ random characters (already set).

## 6. Twilio: text messages (about $1.15/month per number plus about 1¢ per text)

1. At twilio.com, buy a local **Ohio (937)** number with SMS.
2. **Messaging → Regulatory Compliance → A2P 10DLC**: register your brand (sole proprietor works if
   you have no EIN yet) and one campaign: "Customer care / account notifications: walk updates and
   appointment reminders for customers who signed up". Sample message: "Biscuit's walk is done. Photos
   and the route are in your Oakwood Pet Care app." Opt-in: "Customers give their mobile number and opt
   in when they sign up; reply STOP to opt out." Approval takes 1 to 3 weeks.
3. **Account Info** on the console home: copy Account SID → `TWILIO_ACCOUNT_SID`, Auth Token →
   `TWILIO_AUTH_TOKEN`. Your number in `+1937...` form → `TWILIO_FROM`.
4. `ADMIN_ONCALL_PHONE` = your mobile (any format; it is turned into +1...).
5. Go-live page: **Send a test text**. STOP and HELP replies are handled by Twilio automatically.

## 7. Mapbox: street maps (optional; free allowance covers a small business)

Oakwood addresses work without it, from the built-in list of 3,802 Oakwood homes. Mapbox adds street maps
on walk reports and real drive times.

1. At mapbox.com, **Tokens**. The default public token → `MAPBOX_TOKEN`.
2. **Create a token** with URL restriction `https://yourdomain.com` → `MAPBOX_PUBLIC_TOKEN`.
3. Go-live page: **Check maps**.

## 8. Switch to production

Do this last, when the Go-live page's "Before switching to production" box is empty except for DEV_AUTH.

1. In Render, on `oakwood-test`:
   - `DATABASE_URL` → the Supabase Session pooler URI (step 2).
   - `APP_ENV` → `production`.
   - **Delete** `DEV_AUTH`.
   - Remove `SITE_PASSWORD` if you set one.
2. Change the plan to **Starter** ($7/month) under Settings → Instance Type. The free plan sleeps after
   15 idle minutes and wakes slowly.
3. **Save, rebuild and deploy.** The start command now only applies migrations to Supabase, then starts.
   If a required setting is missing, the deploy fails and the log names it, for example
   `[startup] Production is missing settings: ... RESEND_API_KEY ...`. Add it and deploy again.
4. Make your admin account, once. In Render, open `oakwood-test` → **Shell** and run:

   ```bash
   ADMIN_EMAIL=you@yourdomain.com ADMIN_PASSWORD='a long password' ADMIN_FIRST_NAME=Your ADMIN_LAST_NAME=Name npx -y pnpm@10.28.0 --filter @opc/db seed:admin
   ```

   It creates the account in Supabase Auth with that password and makes you the only walker.
5. Sign in at `https://yourdomain.com/admin/signin`. Scan the QR code with an authenticator app (Google
   Authenticator, 1Password). Open **Go-live**: everything required should read Connected.
6. On `oakwood-test-jobs`, set `SITE_URL` to the new domain too. Within 10 minutes the **Scheduled jobs**
   row turns Connected and the heartbeat table fills in.
7. Optional: rename the services (Settings → Name) to `oakwood-web` and `oakwood-jobs`.

### If you would rather not pay for the cron service

The cron service costs a few cents a month on Render. A free scheduler works too: at cron-job.org (or
any uptime pinger that can send a header), make a job that every 5 minutes sends
`POST https://yourdomain.com/api/cron/tick?window=5` with the header
`Authorization: Bearer <your CRON_SECRET>`. Then suspend `oakwood-test-jobs`. The Go-live page shows
whether the jobs are running either way.

## 9. Walker app on your iPhone

See `apps/walker-app` and `docs/store/`. In short: a free Expo account, the Apple Developer Program, then
`eas build --profile production --platform ios` and TestFlight. The production build talks to `SITE_URL`;
update `apps/walker-app/eas.json` if your domain differs from what is there. Push alerts need no extra
setting on the server (`EXPO_ACCESS_TOKEN` only if you turn on Expo's enhanced push security).

## 10. Launch-day test list

Do each with a real phone, in this order. Tick it off on paper.

1. Go-live page: every required row Connected; the test email and test text arrive.
2. Visit the site logged out on your phone: pages load fast, no "Draft pending legal review" (once your
   attorney has approved the legal pages and they are marked reviewed).
3. Sign up as a new owner with a second email address. The confirmation email arrives from your domain;
   the link signs you in.
4. Add a dog, pick your Oakwood address from the list, save door instructions.
5. Book a walk with a real card (live mode) for a small amount. The receipt email arrives. The order
   shows in Admin → Orders and in Stripe.
6. Walker app: the walk shows on Today. Start it, lock the phone, walk around the block, end it. The
   owner sees the route and the photos; the walk report email arrives.
7. Refund that walk from Admin → Orders. The refund shows in Stripe and the owner gets the email.
8. Forgot password as the owner: the reset email arrives and works.
9. The next morning, Go-live → Scheduled job heartbeats: every job ran overnight.
