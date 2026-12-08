// The runner's one argument (blueprint §9.2, docs/agents/run-modes.md): nothing (every
// scenario except @performance), `fixture`, `performance`, or feature paths.
import path from 'node:path';

export const ALL_FEATURES = 'features/**/*.feature';

/**
 * Maps the runner's arguments to the Cucumber paths and tag expression.
 *
 * @param {string[]} args
 * @param {{ acceptanceDir: string, invocationDir: string, exists: (file: string) => boolean }} context
 * @returns {{ label: string, paths: string[], tags: string }}
 */
export function selectScenarios(args, { acceptanceDir, invocationDir, exists }) {
  const given = args.filter((arg) => arg !== '');
  if (given.length === 0) {
    return { label: 'every scenario except @performance', paths: [ALL_FEATURES], tags: 'not @performance' };
  }
  const keywords = given.filter((arg) => arg === 'fixture' || arg === 'performance');
  if (keywords.length > 0) {
    if (given.length > 1) {
      throw new Error(`"${keywords[0]}" must be the only argument; got: ${given.join(' ')}`);
    }
    return keywords[0] === 'fixture'
      ? { label: '@fixture', paths: [ALL_FEATURES], tags: '@fixture' }
      : { label: '@performance', paths: [ALL_FEATURES], tags: '@performance' };
  }
  const paths = given.map((arg) => resolveFeaturePath(arg, { acceptanceDir, invocationDir, exists }));
  return { label: `feature paths: ${given.join(' ')}`, paths, tags: '' };
}

/** A feature path may carry Cucumber's `:line` suffix; it is checked without it. */
const LINE_SUFFIX = /(:\d+)+$/;

/**
 * Resolves a feature path given relative to the acceptance folder (the
 * documented form, `features/functional/01_register.feature`) or to the
 * directory the command was started from (`acceptance/features/...`).
 */
export function resolveFeaturePath(arg, { acceptanceDir, invocationDir, exists }) {
  const suffix = LINE_SUFFIX.exec(arg)?.[0] ?? '';
  const file = suffix === '' ? arg : arg.slice(0, -suffix.length);
  if (!file.endsWith('.feature') && !exists(path.resolve(acceptanceDir, file)) && !exists(path.resolve(invocationDir, file))) {
    throw new Error(`Unknown argument "${arg}": expected nothing, "fixture", "performance" or feature file paths.`);
  }
  for (const candidate of [path.resolve(acceptanceDir, file), path.resolve(invocationDir, file)]) {
    if (exists(candidate)) {
      return `${path.relative(acceptanceDir, candidate).split(path.sep).join('/')}${suffix}`;
    }
  }
  throw new Error(`Feature file not found: "${arg}" (looked in ${acceptanceDir} and ${invocationDir}).`);
}
