import { defineConfig } from 'vitest/config';

/**
 * Integration tests (gate stage 5, before the Cucumber suite): they need a real
 * PostgreSQL, so a global setup starts embedded PostgreSQL on a free port with
 * its own data directory, and each test file creates its own database.
 */
export default defineConfig({
  test: {
    include: ['test/integration/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['test/integration/support/global-setup.ts'],
    allowOnly: false,
    passWithNoTests: false,
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
