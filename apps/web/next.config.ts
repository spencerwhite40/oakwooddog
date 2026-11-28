import type { NextConfig } from 'next'

const config: NextConfig = {
  transpilePackages: ['@opc/core', '@opc/config', '@opc/ui', '@opc/design-tokens'],
  serverExternalPackages: ['pg'],
  poweredByHeader: false,
  // Photo and record uploads go through server actions: up to 3 files of 10 MB each.
  experimental: { serverActions: { bodySizeLimit: '32mb' } },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
        ],
      },
    ]
  },
}
export default config
