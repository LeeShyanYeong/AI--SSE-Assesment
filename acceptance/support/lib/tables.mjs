// Table conventions (acceptance/README.md "Conventions"): a column left out of
// a table is not checked; a blank cell in `kW`, `measured` or `to` means null;
// a blank `code` cell means no error code is expected; `kW` is compared as a
// number (`40` matches `40` and `40.0`).
import { sameInstant } from './time.mjs';

/**
 * The table's rows as objects, after checking the header: every required
 * column is present and no column is unknown (a typo would otherwise silently
 * check nothing).
 */
export function rowsOf(dataTable, { required = [], optional = [] }) {
  const rows = dataTable.hashes();
  const header = dataTable.raw()[0] ?? [];
  const known = new Set([...required, ...optional]);
  const unknown = header.filter((column) => !known.has(column));
  if (unknown.length > 0) {
    throw new Error(`Unknown column(s) ${unknown.join(', ')}; this step knows ${[...known].join(', ')}.`);
  }
  const missing = required.filter((column) => !header.includes(column));
  if (missing.length > 0) {
    throw new Error(`Missing column(s) ${missing.join(', ')}.`);
  }
  return rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value.trim()])));
}

export function hasColumn(row, column) {
  return Object.hasOwn(row, column);
}

/** The cell, or null when it is blank. */
export function cellOrNull(row, column) {
  const value = row[column];
  return value === undefined || value === '' ? null : value;
}

/** Whether a `kW` cell matches a response's `powerKw`: blank means null, else compared as a number. */
export function kwMatches(cell, actual) {
  if (cell === null || cell === '') {
    return actual === null;
  }
  const expected = Number(cell);
  if (Number.isNaN(expected)) {
    throw new Error(`kW cell "${cell}" is not a number.`);
  }
  return typeof actual === 'number' && actual === expected;
}

/** Whether a time cell (`measured`, `from`, `to`) matches a response instant: blank means null. */
export function timeMatches(cell, actual) {
  if (cell === null || cell === '') {
    return actual === null;
  }
  return sameInstant(actual, cell);
}

/**
 * Compares the columns present in `row` with the response object, using
 * `columns`: { column: { field, kind: 'text' | 'kw' | 'time' } }. Returns the
 * list of mismatches as readable strings.
 */
export function mismatches(row, actual, columns) {
  const problems = [];
  for (const [column, { field, kind }] of Object.entries(columns)) {
    if (!hasColumn(row, column)) {
      continue;
    }
    const cell = row[column];
    const value = actual?.[field];
    let ok;
    if (kind === 'kw') {
      ok = kwMatches(cell, value);
    } else if (kind === 'time') {
      ok = timeMatches(cell, value);
    } else {
      ok = value === cell;
    }
    if (!ok) {
      problems.push(`${column}: expected ${cell === '' ? 'null' : JSON.stringify(cell)}, got ${JSON.stringify(value)}`);
    }
  }
  return problems;
}
