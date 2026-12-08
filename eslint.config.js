// ESLint (gate stage 1). Type-aware rules for the app and its tests.
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/** Only platform/clock reads the system time (docs/agents/invariants.md rule 1, blueprint §4.5 contract 6). */
const NO_SYSTEM_TIME = [
  'error',
  {
    selector: "NewExpression[callee.name='Date']",
    message: 'Instants never pass through Date; read time from the Clock (platform/clock).',
  },
  {
    selector: "MemberExpression[object.name='Date'][property.name='now']",
    message: 'Only platform/clock reads the system time.',
  },
  {
    selector: "MemberExpression[object.name='performance'][property.name='now']",
    message: 'Only platform/clock reads the system time.',
  },
  {
    selector: "MemberExpression[object.name='process'][property.name='hrtime']",
    message: 'Only platform/clock reads the system time.',
  },
];

export default tseslint.config(
  {
    ignores: [
      'node_modules/',
      'dist/',
      'coverage/',
      'reports/',
      '.stryker-tmp/',
      '.local/',
      'acceptance/node_modules/',
      'acceptance/reports/',
      'architecture/',
    ],
  },
  js.configs.recommended,
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs' },
  },
  {
    files: ['**/*.ts'],
    extends: [...tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
      globals: { ...globals.node },
    },
    rules: {
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        { allowNumber: true, allowBoolean: true, allowNullish: false },
      ],
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/no-confusing-void-expression': ['error', { ignoreArrowShorthand: true }],
      'no-restricted-syntax': NO_SYSTEM_TIME,
      eqeqeq: 'error',
    },
  },
  {
    files: ['src/platform/clock/**/*.ts', '**/*.test.ts', 'test/**/*.ts'],
    rules: { 'no-restricted-syntax': 'off' },
  },
  {
    files: ['**/*.test.ts', 'test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
    },
  },
);
