import { defineConfig } from 'vitest/config'

// Only the app's plain TypeScript (src/lib) is tested here, in Node. Screens and native modules need a
// device or simulator, which this setup does not have; they are covered by the typecheck.
export default defineConfig({
  test: { include: ['src/lib/**/*.test.ts'], environment: 'node' },
})
