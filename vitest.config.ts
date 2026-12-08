import { defineConfig } from 'vitest/config';

/**
 * Unit tests (gate stages 2 and 3). They sit next to the code as *.test.ts and
 * use no database, no network and no real time.
 */

/** The critical paths of docs/agents/gate.md: 100% of lines, branches and functions. */
export const CRITICAL_PATHS = [
  'src/modules/*/domain/**',
  'src/platform/time/**',
  'src/platform/clock/**',
  'src/api/auth/**',
  'src/api/validation/**',
  'src/api/errors/**',
] as const;

const FULL = { lines: 100, branches: 100, functions: 100, statements: 100 } as const;

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.mjs', 'acceptance/support/lib/**/*.test.mjs'],
    environment: 'node',
    allowOnly: false,
    passWithNoTests: false,
    coverage: {
      provider: 'v8',
      include: CRITICAL_PATHS.map((path) => `${path}/*.ts`),
      exclude: ['**/*.test.ts'],
      reporter: ['text', 'json-summary', 'html'],
      reportsDirectory: 'coverage',
      thresholds: Object.fromEntries(CRITICAL_PATHS.map((path) => [`${path}/*.ts`, FULL])),
    },
  },
});
