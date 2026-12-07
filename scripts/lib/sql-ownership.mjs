// Architecture test, part 2 (blueprint §4.3, §4.5 contract 3, §5.6 contract 5).
// dependency-cruiser sees imports, not SQL. This check reads the SQL text in
// each module and fails when a module writes a table another module owns, or
// when any source file locks a row FOR UPDATE.

/** Tables each module may write (blueprint §4.3, "Writes" column). */
export const TABLE_OWNERS = {
  assets: ['inverter_assets', 'telemetry_source_assignments'],
  ingestion: ['telemetry_readings'],
  monitoring: [],
};

/** Every table of the schema; seed tables are written by migrations and test support only. */
export const ALL_TABLES = [
  'tenants',
  'plants',
  'inverter_assets',
  'telemetry_source_assignments',
  'telemetry_readings',
];

const WRITE_PATTERNS = [
  /\bINSERT\s+INTO\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?/gi,
  // UPDATE <table>, but not the lock clauses "FOR UPDATE" / "FOR NO KEY UPDATE" or "DO UPDATE".
  /(?<!\bFOR\s+|\bKEY\s+|\bDO\s+)\bUPDATE\s+(?:ONLY\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?/gi,
  /\bDELETE\s+FROM\s+(?:ONLY\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?/gi,
  /\bTRUNCATE\s+(?:TABLE\s+)?(?:ONLY\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?/gi,
  /\bMERGE\s+INTO\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?/gi,
];

/** `FOR UPDATE`, which blueprint §5.6 contract 5 forbids on these rows; `FOR NO KEY UPDATE` is fine. */
const FOR_UPDATE = /\bFOR\s+UPDATE\b/gi;

/** The tables a piece of source text writes, in order of appearance. */
export function writtenTables(text) {
  const found = [];
  for (const pattern of WRITE_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      found.push({ table: match[1].toLowerCase(), index: match.index });
    }
  }
  return found
    .sort((a, b) => a.index - b.index)
    .map(({ table }) => table)
    .filter((table) => ALL_TABLES.includes(table));
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

/**
 * Violations in one source file. `module` is the module directory name under
 * src/modules, or undefined for a file outside the modules.
 */
export function violationsIn(file, module, text) {
  const violations = [];
  for (const match of text.matchAll(FOR_UPDATE)) {
    violations.push(
      `${file}:${lineOf(text, match.index)} locks rows FOR UPDATE; use FOR SHARE or FOR NO KEY UPDATE (blueprint §5.5).`,
    );
  }
  if (module === undefined) {
    return violations;
  }
  const owned = TABLE_OWNERS[module];
  if (owned === undefined) {
    violations.push(`${file}: module "${module}" is not in the table-ownership list of blueprint §4.3.`);
    return violations;
  }
  for (const table of writtenTables(text)) {
    if (!owned.includes(table)) {
      violations.push(`${file}: module "${module}" writes "${table}", which it does not own (blueprint §4.3).`);
    }
  }
  return violations;
}
