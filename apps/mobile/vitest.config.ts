import { defineConfig } from 'vitest/config'

// Pure-logic tests only (geometry, schedule rules). Screens are checked in the app itself.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['components/**/*.test.ts', 'lib/**/*.test.ts'],
  },
})
