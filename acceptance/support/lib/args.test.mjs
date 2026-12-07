import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_FEATURES, selectScenarios } from './args.mjs';
import { p95 } from './stats.mjs';
import { appBaseUrl, seededPlantOf, tokenOf } from './settings.mjs';

const acceptanceDir = path.resolve('/repo/acceptance');
const invocationDir = path.resolve('/repo');
const files = new Set([
  path.resolve(acceptanceDir, 'features/functional/01_register.feature'),
  path.resolve(acceptanceDir, 'features/nfr/utc.feature'),
]);
const context = { acceptanceDir, invocationDir, exists: (file) => files.has(file) };

describe('selectScenarios', () => {
  it('runs everything except @performance with no argument', () => {
    expect(selectScenarios([], context)).toMatchObject({ paths: [ALL_FEATURES], tags: 'not @performance' });
    expect(selectScenarios([''], context)).toMatchObject({ tags: 'not @performance' });
  });

  it('maps fixture and performance to their tags', () => {
    expect(selectScenarios(['fixture'], context)).toMatchObject({ paths: [ALL_FEATURES], tags: '@fixture' });
    expect(selectScenarios(['performance'], context)).toMatchObject({ paths: [ALL_FEATURES], tags: '@performance' });
  });

  it('refuses a keyword together with other arguments', () => {
    expect(() => selectScenarios(['fixture', 'performance'], context)).toThrow(/only argument/);
    expect(() => selectScenarios(['features/nfr/utc.feature', 'fixture'], context)).toThrow(/only argument/);
  });

  it('runs named feature files without a tag filter, relative to acceptance/ or to the current directory', () => {
    expect(selectScenarios(['features/functional/01_register.feature'], context)).toMatchObject({
      paths: ['features/functional/01_register.feature'],
      tags: '',
    });
    expect(selectScenarios(['acceptance/features/nfr/utc.feature:12'], context)).toMatchObject({
      paths: ['features/nfr/utc.feature:12'],
    });
  });

  it('refuses unknown arguments and missing files', () => {
    expect(() => selectScenarios(['fixtures'], context)).toThrow(/Unknown argument/);
    expect(() => selectScenarios(['features/nope.feature'], context)).toThrow(/not found/);
  });
});

describe('p95', () => {
  it('uses the nearest rank', () => {
    const hundred = Array.from({ length: 100 }, (_, index) => index + 1);
    expect(p95(hundred)).toBe(95);
    expect(p95([...hundred].reverse())).toBe(95);
    expect(p95([7])).toBe(7);
    expect(p95(Array.from({ length: 50 }, (_, index) => index + 1))).toBe(48);
  });

  it('refuses an empty list', () => {
    expect(() => p95([])).toThrow();
    expect(() => p95(undefined)).toThrow();
  });
});

describe('settings', () => {
  it('defaults APP_BASE_URL to local mode', () => {
    expect(appBaseUrl({})).toBe('http://localhost:8080');
    expect(appBaseUrl({ APP_BASE_URL: '' })).toBe('http://localhost:8080');
    expect(appBaseUrl({ APP_BASE_URL: 'http://app:8080' })).toBe('http://app:8080');
  });

  it('knows the identities and seeded plants of the README', () => {
    expect(tokenOf('Tenant A')).toBe('tenant-a-token');
    expect(tokenOf('Tenant B')).toBe('tenant-b-token');
    expect(tokenOf('gateway')).toBe('telemetry-gateway-token');
    expect(seededPlantOf('Tenant A')).toBe('P-A');
    expect(seededPlantOf('Tenant B')).toBe('P-B');
    expect(() => tokenOf('Tenant C')).toThrow();
    expect(() => seededPlantOf('gateway')).toThrow();
  });
});
