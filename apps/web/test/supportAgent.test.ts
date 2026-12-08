import { describe, expect, it } from 'vitest'

const { supportAgentReady, askSupportAgent } = await import('@/server/supportAgent')

describe('AI help assistant setup', () => {
  it('is ready with an API key or a Claude Code CLI token, and not otherwise', () => {
    expect(supportAgentReady({})).toBe(false)
    expect(supportAgentReady({ ANTHROPIC_API_KEY: 'x' })).toBe(true)
    expect(supportAgentReady({ CLAUDE_CODE_OAUTH_TOKEN: 'x' })).toBe(true)
  })

  it('answers with a plain fallback instead of failing when no credential is set', async () => {
    const saved = { a: process.env.ANTHROPIC_API_KEY, b: process.env.CLAUDE_CODE_OAUTH_TOKEN }
    delete process.env.ANTHROPIC_API_KEY
    delete process.env.CLAUDE_CODE_OAUTH_TOKEN
    try {
      const r = await askSupportAgent({ userId: '00000000-0000-0000-0000-000000000000', role: 'owner', status: 'active', firstName: 'Ann', email: 'a@example.test' }, [], 'Hi')
      expect(r).toMatchObject({ ok: false })
    } finally {
      if (saved.a) process.env.ANTHROPIC_API_KEY = saved.a
      if (saved.b) process.env.CLAUDE_CODE_OAUTH_TOKEN = saved.b
    }
  })
})
