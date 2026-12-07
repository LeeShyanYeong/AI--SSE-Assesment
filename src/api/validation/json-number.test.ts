import { describe, expect, it } from 'vitest';
import { wholeNumberUpTo } from './json-number.js';

const MAX = 1_000_000_000_000n;

describe('wholeNumberUpTo (X-3: the exact value of a JSON number literal)', () => {
  it.each([
    ['0', 0n],
    ['-0', 0n],
    ['0.0', 0n],
    ['-0.0e5', 0n],
    ['0e-400', 0n],
    ['0e400', 0n],
    ['1', 1n],
    ['7', 7n],
    ['10', 10n],
    ['100', 100n],
    ['101', 101n],
    ['102', 102n],
    ['1.00', 1n],
    ['1.0', 1n],
    ['40000', 40_000n],
    ['40000.0', 40_000n],
    ['4e4', 40_000n],
    ['4E4', 40_000n],
    ['4e+4', 40_000n],
    ['4E-0', 4n],
    ['0.5e1', 5n],
    ['120e-1', 12n],
    ['1200e-2', 12n],
    ['0.01e14', MAX],
    ['1e12', MAX],
    ['1000000000000', MAX],
    ['1000000000000.000', MAX],
    ['10000000000000e-1', MAX],
    ['999999999999', MAX - 1n],
    ['99999999999.9e1', MAX - 1n],
  ])('%s is the whole number %s', (literal, value) => {
    expect(wholeNumberUpTo(literal, MAX)).toBe(value);
  });

  it.each([
    ['a fraction', '1.5'],
    ['a fraction below one', '0.5'],
    ['a fraction far below the decimal point', '4000.0000000000001'],
    ['a fraction just below the maximum', '999999999999.99999'],
    ['a fraction just above the maximum', '1000000000000.0000001'],
    ['a fraction made by the exponent', '15e-1'],
    ['a fraction with a trailing zero', '1.50'],
    ['a tiny positive number', '1e-400'],
    ['a tiny negative number', '-1e-400'],
    ['a tiny negative number written with a fraction', '-0.0000000000000000000000000001e-300'],
    ['a negative whole number', '-1'],
    ['a negative whole number written with an exponent', '-1e3'],
    ['one more than the maximum', '1000000000001'],
    ['the maximum times ten', '1e13'],
    ['ten times the maximum with leading zeros', '0.1e14'],
    ['a huge number', '1e400'],
    ['an exponent too large for any double', '1e99999999999999999999'],
  ])('rejects %s: %s', (_label, literal) => {
    expect(wholeNumberUpTo(literal, MAX)).toBeUndefined();
  });

  it.each(['', '-', '1.', '.5', '1e', '1e+', '+1', ' 1', '1 ', 'x1', '1x', 'NaN', 'Infinity', '0x10', '1_000', '"1"'])(
    'rejects %j, which is not a JSON number',
    (literal) => {
      expect(wholeNumberUpTo(literal, MAX)).toBeUndefined();
    },
  );

  it('compares against the maximum it is given', () => {
    expect(wholeNumberUpTo('99', 99n)).toBe(99n);
    expect(wholeNumberUpTo('100', 99n)).toBeUndefined();
    expect(wholeNumberUpTo('9.9e1', 99n)).toBe(99n);
    expect(wholeNumberUpTo('5', 0n)).toBeUndefined();
    expect(wholeNumberUpTo('0', 0n)).toBe(0n);
  });

  it('accepts JavaScript number text, the form of a value that carries no literal', () => {
    expect(wholeNumberUpTo(String(1e21), 10n ** 21n)).toBe(10n ** 21n);
    expect(wholeNumberUpTo(String(1e-7), MAX)).toBeUndefined();
    expect(wholeNumberUpTo(String(-0), MAX)).toBe(0n);
  });
});
