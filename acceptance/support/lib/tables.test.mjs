import { describe, expect, it } from 'vitest';
import { cellOrNull, kwMatches, mismatches, rowsOf, timeMatches } from './tables.mjs';

/** A minimal stand-in for Cucumber's DataTable. */
function table(rows) {
  const [header, ...body] = rows;
  return {
    raw: () => rows,
    hashes: () => body.map((cells) => Object.fromEntries(header.map((column, index) => [column, cells[index]]))),
  };
}

describe('rowsOf', () => {
  it('returns trimmed rows and checks the header', () => {
    const rows = rowsOf(table([['asset', 'kW'], [' A1 ', ' ']]), { required: ['asset'], optional: ['kW'] });
    expect(rows).toEqual([{ asset: 'A1', kW: '' }]);
  });

  it('refuses unknown and missing columns', () => {
    expect(() => rowsOf(table([['asset', 'kw']]), { required: ['asset'], optional: ['kW'] })).toThrow(/Unknown column/);
    expect(() => rowsOf(table([['kW']]), { required: ['asset'], optional: ['kW'] })).toThrow(/Missing column/);
  });
});

describe('cells', () => {
  it('treats a blank cell as null', () => {
    expect(cellOrNull({ kW: '' }, 'kW')).toBeNull();
    expect(cellOrNull({}, 'kW')).toBeNull();
    expect(cellOrNull({ kW: '40' }, 'kW')).toBe('40');
  });

  it('compares kW as a number; blank means null', () => {
    expect(kwMatches('40', 40)).toBe(true);
    expect(kwMatches('40.0', 40)).toBe(true);
    expect(kwMatches('12.345', 12.345)).toBe(true);
    expect(kwMatches('0', 0)).toBe(true);
    expect(kwMatches('40', '40')).toBe(false);
    expect(kwMatches('40', 40.001)).toBe(false);
    expect(kwMatches('', null)).toBe(true);
    expect(kwMatches('', 0)).toBe(false);
    expect(kwMatches('0', null)).toBe(false);
    expect(() => kwMatches('forty', 40)).toThrow();
  });

  it('compares times as instants; blank means null', () => {
    expect(timeMatches('10:08', '2026-01-15T10:08:00Z')).toBe(true);
    expect(timeMatches('10:08', '2026-01-15T10:08:00.000Z')).toBe(true);
    expect(timeMatches('10:08', '2026-01-15T10:08:01Z')).toBe(false);
    expect(timeMatches('', null)).toBe(true);
    expect(timeMatches('', '2026-01-15T10:08:00Z')).toBe(false);
    expect(timeMatches('10:08', null)).toBe(false);
  });
});

describe('mismatches', () => {
  const columns = {
    source: { field: 'telemetrySourceId', kind: 'text' },
    kW: { field: 'powerKw', kind: 'kw' },
    to: { field: 'validTo', kind: 'time' },
  };

  it('checks only the columns present in the row', () => {
    expect(mismatches({ source: 'S1' }, { telemetrySourceId: 'S1', powerKw: 99 }, columns)).toEqual([]);
  });

  it('reports each mismatch', () => {
    const problems = mismatches({ source: 'S1', kW: '40', to: '' }, { telemetrySourceId: 'S4', powerKw: 40, validTo: 'x' }, columns);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/^source: expected "S1", got "S4"/);
    expect(problems[1]).toMatch(/^to: expected null/);
  });

  it('reports a missing response object as mismatches', () => {
    expect(mismatches({ source: 'S1' }, undefined, columns)).toHaveLength(1);
  });
});
