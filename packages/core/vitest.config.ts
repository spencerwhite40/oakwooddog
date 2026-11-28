import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/__tests__/**', 'src/index.ts', 'src/schemas/**', 'src/notifyText.ts'],
      thresholds: { lines: 95 },
    },
  },
})
