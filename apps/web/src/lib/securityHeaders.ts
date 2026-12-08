/**
 * WP-6.10 security headers, applied to every route from next.config.ts. Kept here so a test can read them.
 *
 * The CSP names only what the pages load: Stripe Elements (script, frames for 3D Secure, the API), Plausible when
 * analytics is on, and the Supabase project for signed photo URLs. Next.js App Router writes inline bootstrap
 * scripts, so script-src keeps 'unsafe-inline' (nonces would make every page dynamic); object-src, base-uri,
 * frame-ancestors and form-action are locked down. form-action allows Stripe Connect because the payout setup
 * form redirects there when JavaScript is off.
 */
export type HeaderOptions = { dev: boolean; supabaseUrl?: string | null }

function origin(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null
  } catch {
    return null
  }
}

export function contentSecurityPolicy({ dev, supabaseUrl }: HeaderOptions): string {
  const supabase = origin(supabaseUrl)
  const list = (...xs: (string | null | false)[]) => xs.filter(Boolean).join(' ')
  const directives: [string, string][] = [
    ['default-src', "'self'"],
    ['script-src', list("'self'", "'unsafe-inline'", dev && "'unsafe-eval'", 'https://js.stripe.com', 'https://plausible.io')],
    ['style-src', "'self' 'unsafe-inline'"],
    ['img-src', list("'self'", 'data:', 'blob:', 'https://*.stripe.com', 'https://api.mapbox.com', supabase)],
    ['font-src', "'self' data:"],
    ['connect-src', list("'self'", 'https://api.stripe.com', 'https://plausible.io', supabase, dev && 'ws:')],
    ['frame-src', 'https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com'],
    ['worker-src', "'self' blob:"],
    ['object-src', "'none'"],
    ['base-uri', "'self'"],
    ['form-action', "'self' https://connect.stripe.com"],
    ['frame-ancestors', "'none'"],
  ]
  const csp = directives.map(([k, v]) => `${k} ${v}`).join('; ')
  return dev ? csp : `${csp}; upgrade-insecure-requests`
}

export function securityHeaders(opts: HeaderOptions): { key: string; value: string }[] {
  return [
    { key: 'Content-Security-Policy', value: contentSecurityPolicy(opts) },
    { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self), payment=(self "https://js.stripe.com")' },
  ]
}
