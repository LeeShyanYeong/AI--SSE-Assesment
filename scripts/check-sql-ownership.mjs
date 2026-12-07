#!/usr/bin/env node
// Fails the build when a module writes a table it does not own or any source
// file locks rows FOR UPDATE. See scripts/lib/sql-ownership.mjs.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { violationsIn } from './lib/sql-ownership.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'src');

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(full);
    }
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [full] : [];
  });
}

const violations = [];
let checked = 0;
for (const file of sourceFiles(srcDir)) {
  const relative = path.relative(root, file).split(path.sep).join('/');
  const module = /^src\/modules\/([^/]+)\//.exec(relative)?.[1];
  violations.push(...violationsIn(relative, module, readFileSync(file, 'utf8')));
  checked += 1;
}

if (violations.length > 0) {
  console.error(`SQL ownership check failed (${violations.length}):`);
  for (const violation of violations) {
    console.error(`  ${violation}`);
  }
  process.exit(1);
}
console.log(`SQL ownership check passed (${checked} source files).`);
