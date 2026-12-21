import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['tests/**/*.test.{ts,tsx}'], exclude: ['tests/**/*.integration.test.ts'] } },
      // One file at a time: every file writes to the same API and database schema, and some assert whole-schema totals
      // and unchanged tables, which another file running beside them breaks.
      { test: { name: 'integration', include: ['tests/**/*.integration.test.ts'], fileParallelism: false } },
    ],
  },
});
