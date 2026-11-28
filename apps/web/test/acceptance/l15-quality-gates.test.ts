import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// L15 Quality gates, the part that runs here: no secrets in the repository. Type check, lint, the unit, database
// and integration suites are `pnpm verify`, which `pnpm verify:all` runs first. Lighthouse needs staging.

const ROOT = join(__dirname, '../../../..')

// Shapes of real keys. Test-mode placeholders in docs (sk_test_... with no body) do not match.
const SECRET_PATTERNS: [string, RegExp][] = [
  ['Stripe secret or restricted key', /\b(sk|rk)_(live|test)_[0-9A-Za-z]{16,}/],
  ['Stripe webhook secret', /\bwhsec_[0-9A-Za-z]{16,}/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Private key block', /-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ['Resend API key', /\bre_[0-9A-Za-z]{8,}_[0-9A-Za-z]{16,}/],
  ['Mapbox secret token', /\bsk\.eyJ[0-9A-Za-z_-]{20,}/],
  ['Mapbox public token', /\bpk\.eyJ[0-9A-Za-z_-]{40,}\.[0-9A-Za-z_-]{10,}/],
  ['JSON web token', /\beyJ[0-9A-Za-z_-]{10,}\.eyJ[0-9A-Za-z_-]{20,}\.[0-9A-Za-z_-]{20,}/],
  ['Expo access token', /\bEXPO_TOKEN[ \t]*=[ \t]*['"]?[0-9A-Za-z_-]{20,}/],
  ['GitHub token', /\bgh[pousr]_[0-9A-Za-z]{30,}/],
  ['Slack token', /\bxox[baprs]-[0-9A-Za-z-]{10,}/],
  ['Generic assigned secret', /\b(SUPABASE_SERVICE_ROLE_KEY|STRIPE_SECRET_KEY|RESEND_API_KEY|ACCESS_KEY|CRON_SECRET|STRIPE_WEBHOOK_SECRET)[ \t]*=[ \t]*['"]?[0-9A-Za-z+/=_-]{24,}/],
]

describe('L15 quality gates', () => {
  it('has no secrets in any tracked file, and no env file is tracked', async () => {
    const files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean)
    expect(files.length).toBeGreaterThan(300)
    expect(files.filter((f) => /(^|\/)\.env(\.|$)/.test(f) && !/\.env\.example$/.test(f))).toEqual([])
    const hits: string[] = []
    for (const f of files) {
      const path = join(ROOT, f)
      let size = 0
      try {
        size = statSync(path).size
      } catch {
        continue // deleted in the working tree
      }
      if (size > 2_000_000 || /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|pdf|mp4|zip)$/i.test(f)) continue
      const text = readFileSync(path, 'utf8')
      for (const [name, re] of SECRET_PATTERNS) {
        for (const m of text.matchAll(new RegExp(re.source, 'g'))) {
          // Values that say they are made up for tests are not secrets.
          if (/test|example|fake|dummy|not-real|placeholder/i.test(m[0])) continue
          hits.push(`${f}: ${name} (${m[0].slice(0, 12)}...)`)
        }
      }
    }
    expect(hits).toEqual([])
  })
})
