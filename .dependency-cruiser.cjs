// Architecture test, part 1 (gate stage 1; blueprint §4.5 contracts 2 and 3, docs/agents/gate.md).
// Part 2, the table-ownership check, is scripts/check-sql-ownership.mjs.
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'module-only-through-index',
      comment:
        'A module imports another module only through its public interface, index.ts (blueprint §4.5 contract 2).',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/' },
      to: {
        path: '^src/modules/[^/]+/',
        pathNot: ['^src/modules/$1/', '^src/modules/[^/]+/index\\.ts$'],
      },
    },
    {
      name: 'outside-only-through-index',
      comment: 'Code outside the modules (api, start-up) reaches a module only through its index.ts.',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/modules/' },
      to: { path: '^src/modules/[^/]+/', pathNot: '^src/modules/[^/]+/index\\.ts$' },
    },
    {
      name: 'domain-is-pure',
      comment:
        'domain/ imports nothing outside its own module and platform/time: no I/O, no clock, no framework (docs/agents/gate.md).',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/domain/' },
      to: { pathNot: ['^src/modules/$1/', '^src/platform/time/'] },
    },
    {
      name: 'testsupport-only-from-startup',
      comment: 'Nothing imports testsupport/ except the start-up code, src/server.ts (docs/agents/gate.md).',
      severity: 'error',
      from: { pathNot: ['^src/server\\.ts$', '^src/testsupport/'] },
      to: { path: '^src/testsupport/' },
    },
    {
      name: 'modules-never-import-api',
      comment: 'Modules do not depend on the HTTP layer; the API calls the modules, not the reverse.',
      severity: 'error',
      from: { path: '^src/modules/' },
      to: { path: '^src/(api|testsupport)/' },
    },
    {
      name: 'platform-never-imports-app-code',
      comment: 'platform/ is the bottom layer: it imports no module, API or test-support code.',
      severity: 'error',
      from: { path: '^src/platform/' },
      to: { path: '^src/(modules|api|testsupport)/' },
    },
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'not-to-unresolvable',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '\\.test\\.ts$' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.js', '.mjs', '.cjs', '.json'],
    },
  },
};
