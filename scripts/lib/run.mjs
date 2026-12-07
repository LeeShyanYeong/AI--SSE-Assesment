// Cross-platform helpers to run npm scripts from Node (Windows and Unix).
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Runs `npm run <script> [-- args]` with inherited output and returns its exit
 * code. Under npm, npm_execpath points at npm's CLI, which runs through the
 * current Node without a shell. Elsewhere it falls back to `npm` on the PATH.
 */
export function runNpmScript(script, args = [], options = {}) {
  const npmArgs = ['run', script, ...(args.length > 0 ? ['--', ...args] : [])];
  const execPath = process.env.npm_execpath;
  const env = { ...process.env, ...(options.env ?? {}) };
  const result =
    execPath !== undefined && /\.(c|m)?js$/.test(execPath)
      ? spawnSync(process.execPath, [execPath, ...npmArgs], { cwd: ROOT, stdio: 'inherit', env })
      : spawnSync('npm', npmArgs, { cwd: ROOT, stdio: 'inherit', env, shell: true });
  if (result.error !== undefined) {
    console.error(`Could not run npm script "${script}": ${result.error.message}`);
    return 1;
  }
  return result.status ?? 1;
}

/** Whether a command can be started from the PATH (for example `docker`). */
export function commandAvailable(command, args = ['--version']) {
  const result = spawnSync(command, args, { stdio: 'ignore', shell: false });
  return result.error === undefined && result.status === 0;
}
