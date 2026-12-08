// Gate stage 4: mutation testing of the critical paths only (docs/agents/gate.md).
// @ts-check
/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
const config = {
  testRunner: 'vitest',
  vitest: { configFile: 'vitest.config.ts' },
  plugins: ['@stryker-mutator/vitest-runner'],
  mutate: [
    'src/modules/*/domain/**/*.ts',
    'src/platform/time/**/*.ts',
    'src/platform/clock/**/*.ts',
    'src/api/auth/**/*.ts',
    'src/api/validation/**/*.ts',
    'src/api/errors/**/*.ts',
    '!**/*.test.ts',
    '!**/index.ts',
  ],
  // Not copied to the sandbox: local-mode and integration-test PostgreSQL data
  // (live files that change while a run copies them) and build output.
  ignorePatterns: ['.local', 'dist', 'coverage', 'acceptance/reports'],
  coverageAnalysis: 'perTest',
  thresholds: { high: 95, low: 90, break: 85 },
  reporters: ['clear-text', 'progress', 'html', 'json'],
  htmlReporter: { fileName: 'reports/mutation/mutation.html' },
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  tempDirName: '.stryker-tmp',
  cleanTempDir: 'always',
  concurrency: 4,
  timeoutMS: 20000,
};

export default config;
