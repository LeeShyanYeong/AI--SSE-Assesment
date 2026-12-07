import { describe, expect, it } from 'vitest';
import { AppError } from '../errors/index.js';
import {
  MAX_POWER_WATTS,
  identifier,
  isoInstant,
  lacksRequiredHost,
  parseJsonBody,
  powerWatts,
  requireValid,
  validateFields,
} from './index.js';

const IDENTIFIER_MESSAGE = 'assetId must be 1 to 64 characters from A-Z a-z 0-9 . _ -.';
const INSTANT_MESSAGE = 'measuredAt must be an ISO-8601 date-time with Z or a numeric offset.';
const POWER_MESSAGE = 'powerWatts must be a whole number of watts from 0 to 1000000000000.';

describe('identifier', () => {
  it.each([
    ['A1'],
    ['P-A'],
    ['a'],
    ['Z'],
    ['z'],
    ['A'],
    ['0'],
    ['9'],
    ['.'],
    ['_'],
    ['-'],
    ['AZaz09._-'],
    ['x'.repeat(64)],
  ])('accepts %j', (value) => {
    expect(identifier('assetId', value)).toEqual({ ok: true, value });
  });

  it.each([
    ['empty', ''],
    ['65 characters', 'x'.repeat(65)],
    ['a space', 'A 1'],
    ['a slash', 'A/1'],
    ['a colon', 'A:1'],
    ['a non-ASCII letter', 'Ä1'],
    ['a trailing newline', 'A1\n'],
    ['a leading invalid character', '#A1'],
    ['a trailing invalid character', 'A1#'],
    ['the character before A', '@'],
    ['the character after Z', '['],
    ['the character before a', '`'],
    ['the character after z', '{'],
    ['the character before 0', '/'],
    ['the character after 9', ':'],
    ['a number', 12],
    ['a boolean', true],
    ['an object', {}],
    ['an array', ['A1']],
  ])('rejects %s', (_label, value) => {
    expect(identifier('assetId', value)).toEqual({ ok: false, message: IDENTIFIER_MESSAGE });
  });

  it('names the field in its message', () => {
    expect(identifier('eventId', '')).toEqual({
      ok: false,
      message: 'eventId must be 1 to 64 characters from A-Z a-z 0-9 . _ -.',
    });
  });
});

describe('isoInstant', () => {
  it('parses an instant with an offset', () => {
    expect(isoInstant('measuredAt', '1970-01-01T08:00:00.0000019+08:00')).toEqual({
      ok: true,
      value: 1n,
    });
  });

  it('accepts the epoch itself', () => {
    expect(isoInstant('measuredAt', '1970-01-01T00:00:00Z')).toEqual({ ok: true, value: 0n });
  });

  it.each([
    ['no offset', '2026-01-15T10:08:00'],
    ['not a date', 'yesterday'],
    ['a number', 1_768_471_680_000],
    ['an object', {}],
    ['an array holding a valid instant', ['2026-01-15T10:08:00Z']],
  ])('rejects %s', (_label, value) => {
    expect(isoInstant('measuredAt', value)).toEqual({ ok: false, message: INSTANT_MESSAGE });
  });
});

describe('powerWatts', () => {
  it.each([[0], [1], [40_000], [MAX_POWER_WATTS - 1], [MAX_POWER_WATTS]])('accepts %i', (value) => {
    expect(powerWatts('powerWatts', value)).toEqual({ ok: true, value: BigInt(value) });
  });

  it('accepts negative zero as zero', () => {
    expect(powerWatts('powerWatts', -0)).toEqual({ ok: true, value: 0n });
  });

  // X-3: the literal as sent decides, not the double JSON parsing made of it.
  it.each([
    [0, '0', 0n],
    [0, '-0', 0n],
    [40_000, '40000', 40_000n],
    [40_000, '40000.0', 40_000n],
    [40_000, '4e4', 40_000n],
    [40_000, '4E+4', 40_000n],
    [1e12, '1e12', 1_000_000_000_000n],
    [1e12, '1000000000000.000', 1_000_000_000_000n],
  ])('accepts the number %d sent as %s, exactly', (value, literal, exact) => {
    expect(powerWatts('powerWatts', value, literal)).toEqual({ ok: true, value: exact });
  });

  it.each([
    [4000, '4000.0000000000001'],
    [1e12, '999999999999.99999'],
    [1e12, '1000000000000.0000001'],
    [0, '1e-400'],
    [0, '-1e-400'],
    [0, '-0.0000000000000000000000000001e-300'],
    [2, '1.5'],
    [-1, '-1'],
    [1e13, '1e13'],
    [1e12 + 1, '1000000000001'],
  ])('rejects the number %d sent as %s', (value, literal) => {
    expect(powerWatts('powerWatts', value, literal)).toEqual({ ok: false, message: POWER_MESSAGE });
  });

  it('rejects a literal for a value that is not a number', () => {
    expect(powerWatts('powerWatts', '40000', '40000')).toEqual({ ok: false, message: POWER_MESSAGE });
  });

  it('caps power at one trillion watts', () => {
    expect(MAX_POWER_WATTS).toBe(1_000_000_000_000);
  });

  it.each([
    ['negative', -1],
    ['above the maximum', MAX_POWER_WATTS + 1],
    ['a fraction', 0.5],
    ['a fraction just above zero', 1e-9],
    ['NaN', Number.NaN],
    ['infinity', Number.POSITIVE_INFINITY],
    ['a numeric string', '40000'],
    ['a boolean', true],
    ['a bigint', 1n],
  ])('rejects %s', (_label, value) => {
    expect(powerWatts('powerWatts', value)).toEqual({ ok: false, message: POWER_MESSAGE });
  });
});

describe('validateFields', () => {
  const rules = { telemetrySourceId: identifier, powerWatts };

  it('returns every ruled field and ignores unknown ones', () => {
    expect(
      validateFields({ telemetrySourceId: 'S1', powerWatts: 0, extra: 'ignored' }, rules),
    ).toEqual({ ok: true, value: { telemetrySourceId: 'S1', powerWatts: 0n } });
  });

  // X-3: a body from parseJsonBody carries the literal of each top-level number.
  function parsed(text: string): unknown {
    const result = parseJsonBody(text);
    if (!result.ok) {
      throw new Error(`not JSON: ${text}`);
    }
    return result.value;
  }

  it('judges a number field of a parsed body on its literal', () => {
    expect(validateFields(parsed('{"telemetrySourceId":"S1","powerWatts":4000.0000000000001}'), rules)).toEqual({
      ok: false,
      message: POWER_MESSAGE,
    });
    expect(validateFields(parsed('{"telemetrySourceId":"S1","powerWatts":-1e-400}'), rules)).toEqual({
      ok: false,
      message: POWER_MESSAGE,
    });
    expect(validateFields(parsed('{"telemetrySourceId":"S1","powerWatts":4.0e4}'), rules)).toEqual({
      ok: true,
      value: { telemetrySourceId: 'S1', powerWatts: 40_000n },
    });
  });

  it('takes the last of duplicate keys, with its own literal', () => {
    expect(validateFields(parsed('{"telemetrySourceId":"S1","powerWatts":1.5,"powerWatts":2}'), rules)).toEqual({
      ok: true,
      value: { telemetrySourceId: 'S1', powerWatts: 2n },
    });
    expect(validateFields(parsed('{"telemetrySourceId":"S1","powerWatts":2,"powerWatts":2.5}'), rules)).toEqual({
      ok: false,
      message: POWER_MESSAGE,
    });
  });

  it('ignores a powerWatts nested in an unknown field', () => {
    expect(
      validateFields(parsed('{"meta":{"powerWatts":1.5},"telemetrySourceId":"S1","powerWatts":7}'), rules),
    ).toEqual({ ok: true, value: { telemetrySourceId: 'S1', powerWatts: 7n } });
  });

  it.each([[null], [undefined], ['text'], [42], [['S1', 0]]])(
    'rejects a body that is not a JSON object: %j',
    (body) => {
      expect(validateFields(body, rules)).toEqual({
        ok: false,
        message: 'The request body must be a JSON object.',
      });
    },
  );

  it('reports a missing field as required', () => {
    expect(validateFields({ powerWatts: 0 }, rules)).toEqual({
      ok: false,
      message: 'telemetrySourceId is required.',
    });
  });

  it('reports a null field as required', () => {
    expect(validateFields({ telemetrySourceId: null, powerWatts: 0 }, rules)).toEqual({
      ok: false,
      message: 'telemetrySourceId is required.',
    });
  });

  it('does not take a field from the prototype', () => {
    expect(validateFields({}, { toString: identifier })).toEqual({
      ok: false,
      message: 'toString is required.',
    });
  });

  it('reports the first broken field in rule order', () => {
    expect(validateFields({ telemetrySourceId: '', powerWatts: -1 }, rules)).toEqual({
      ok: false,
      message: 'telemetrySourceId must be 1 to 64 characters from A-Z a-z 0-9 . _ -.',
    });
    expect(validateFields({ telemetrySourceId: 'S1', powerWatts: -1 }, rules)).toEqual({
      ok: false,
      message: POWER_MESSAGE,
    });
  });

  it('accepts an empty rule set for any object', () => {
    expect(validateFields({}, {})).toEqual({ ok: true, value: {} });
  });
});

describe('lacksRequiredHost (X-2: HTTP/1.1 needs a Host header)', () => {
  it('HTTP/1.1 without a Host header lacks it', () => {
    expect(lacksRequiredHost('1.1', undefined)).toBe(true);
  });

  it.each([
    ['1.1', ''],
    ['1.1', 'localhost'],
    ['1.1', 'h:8080'],
    ['1.0', undefined],
    ['1.0', ''],
    ['2.0', undefined],
  ])('HTTP/%s with Host %j does not', (version, host) => {
    expect(lacksRequiredHost(version, host)).toBe(false);
  });
});

describe('requireValid', () => {
  it('returns the value of a valid result', () => {
    expect(requireValid({ ok: true, value: 'S1' })).toBe('S1');
  });

  it('throws INVALID_REQUEST with the message of an invalid result', () => {
    const attempt = (): unknown => requireValid({ ok: false, message: 'eventId is required.' });
    expect(attempt).toThrow(AppError);
    expect(attempt).toThrow('eventId is required.');
    try {
      attempt();
    } catch (error) {
      expect((error as AppError).code).toBe('INVALID_REQUEST');
    }
  });
});
