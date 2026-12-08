// Documentation drift check (a unit test, gate stage 2). Markdown passes no
// compiler, so this test fails when a document points at something that is
// not in the repository:
//   - a relative link whose target does not exist;
//   - a relative link whose target .gitignore keeps out of commits, which
//     works on the machine that wrote it and is dead in every clone;
//   - `npm run <script>` for a script the root package.json does not have.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from './lib/run.mjs';

/** Folders that hold no documentation of this repository: dependencies, build output, other worktrees. */
const SKIPPED_FOLDERS = new Set([
  'node_modules',
  '.git',
  '.claude',
  '.local',
  '.stryker-tmp',
  'dist',
  'coverage',
  'reports',
]);

/** Entries of .gitignore as plain paths, without a trailing `/` or `/*`. */
const ignored = readFileSync(path.join(ROOT, '.gitignore'), 'utf8')
  .split(/\r?\n/)
  .map((line) => line.trim().replace(/\/\*?$/, ''))
  .filter((line) => line !== '' && !line.startsWith('#'));

/** Whether .gitignore keeps the path (relative to the root, `/` separators) out of commits. */
function isIgnored(relativePath) {
  return ignored.some((entry) =>
    entry.includes('/')
      ? relativePath === entry || relativePath.startsWith(`${entry}/`)
      : relativePath.split('/').includes(entry),
  );
}

const toPosix = (file) => path.relative(ROOT, file).split(path.sep).join('/');

function markdownFiles(folder = ROOT) {
  const found = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_FOLDERS.has(entry.name)) {
        found.push(...markdownFiles(file));
      }
    } else if (entry.name.endsWith('.md') && !isIgnored(toPosix(file))) {
      found.push(file);
    }
  }
  return found;
}

/** The text with fenced code blocks and inline code removed: a link there is an example, not a link. */
function withoutCode(text) {
  return text.replace(/^```[\s\S]*?^```/gm, '').replace(/`[^`\n]*`/g, '');
}

/** Relative link targets of a document, without their `#fragment`, decoded. */
function relativeLinks(text) {
  return [...withoutCode(text).matchAll(/\]\(([^)\s]+)\)/g)]
    .map((match) => match[1])
    .filter((target) => !/^([a-z][a-z0-9+.-]*:|#)/i.test(target))
    .map((target) => decodeURIComponent(target.split('#')[0]));
}

const documents = markdownFiles().map((file) => ({ file, name: toPosix(file), text: readFileSync(file, 'utf8') }));
const rootScripts = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts;

describe('documentation drift', () => {
  it('finds the documents of the repository', () => {
    const names = documents.map((document) => document.name);
    expect(names).toEqual(expect.arrayContaining(['README.md', 'AGENTS.md', 'docs/agents/gate.md', 'acceptance/README.md']));
    expect(names).not.toContain('BUILD_LOG.md');
  });

  it.each(documents)('$name links only to files that exist and are committed', ({ file, text }) => {
    const broken = relativeLinks(text).filter((target) => {
      const resolved = path.resolve(path.dirname(file), target);
      return !existsSync(resolved) || isIgnored(toPosix(resolved));
    });
    expect(broken).toEqual([]);
  });

  it.each(documents)('$name names only npm scripts that package.json has', ({ text }) => {
    const named = [...text.matchAll(/\bnpm run ([a-z][a-z0-9:-]*)/g)].map((match) => match[1]);
    const missing = [...new Set(named)].filter((script) => !(script in rootScripts));
    expect(missing).toEqual([]);
  });
});
