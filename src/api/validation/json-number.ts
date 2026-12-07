/**
 * The exact value of a JSON number literal (X-3). JSON parsing turns a number
 * into the nearest double, so `4000.0000000000001` becomes 4000 and `1e-400`
 * becomes 0. A field rule that must refuse fractions (§8.2 powerWatts: "JSON
 * integer ... No fractions") judges the literal as sent instead. Only string
 * and bigint arithmetic, no floating point.
 */

/** A JSON number: sign, integer digits, fraction digits, exponent. */
const JSON_NUMBER = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

/**
 * The exact value of `literal`, the text of a JSON number, when that value is
 * a whole number from 0 to `max`; otherwise undefined. `-0` and `0.0e5` are 0.
 * The literal is never turned into a double, and a huge exponent costs no more
 * than a short one.
 */
export function wholeNumberUpTo(literal: string, max: bigint): bigint | undefined {
  const match = JSON_NUMBER.exec(literal);
  if (match === null) {
    return undefined;
  }
  // The integer digits always match; fraction and exponent are optional.
  const [, sign, whole, fraction = '', exponent] = match as unknown as [string, string, string, string?, string?];
  // The value is digits x 10^(exponent - fraction length).
  const digits = (whole + fraction).replace(/^0+/, '');
  if (digits === '') {
    return 0n;
  }
  if (sign === '-') {
    return undefined;
  }
  const significant = digits.replace(/0+$/, '');
  const scale = BigInt(exponent ?? 0) - BigInt(fraction.length) + BigInt(digits.length - significant.length);
  if (scale < 0n) {
    return undefined;
  }
  // A value with more digits than the maximum is larger than it.
  if (BigInt(significant.length) + scale > BigInt(max.toString().length)) {
    return undefined;
  }
  const value = BigInt(significant) * 10n ** scale;
  return value <= max ? value : undefined;
}
