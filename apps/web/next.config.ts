import type { NextConfig } from 'next'
import { securityHeaders } from './src/lib/securityHeaders'

const config: NextConfig = {
  transpilePackages: ['@opc/core', '@opc/config', '@opc/ui', '@opc/design-tokens'],
  serverExternalPackages: ['pg', '@anthropic-ai/claude-agent-sdk'],
  poweredByHeader: false,
  // Photo and record uploads go through server actions: up to 3 files of 10 MB each.
  experimental: { serverActions: { bodySizeLimit: '32mb' } },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: securityHeaders({ dev: process.env.NODE_ENV !== 'production', supabaseUrl: process.env.SUPABASE_URL }),
      },
    ]
  },
}
export default config
