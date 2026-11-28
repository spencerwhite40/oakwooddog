import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  // tsconfig keeps jsx: preserve for Next; tests compile JSX themselves.
  oxc: { jsx: { runtime: 'automatic' } },
  resolve: { alias: { '@': here('./src'), 'server-only': here('./test/empty.ts') } },
  test: {
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    environment: 'node',
    globalSetup: [here('../../packages/db/test/globalSetup.ts')],
    setupFiles: [here('./test/setup.ts')],
    fileParallelism: false,
    testTimeout: 30000,
  },
})
