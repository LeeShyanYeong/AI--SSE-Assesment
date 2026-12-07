/**
 * The JSON request body parser (X-3, X-4). It does what the framework's parser
 * did (an empty body and malformed JSON are refused, one leading byte-order
 * mark is skipped) and two things more:
 *
 * - It keeps the literal text of every number, so a field rule can judge the
 *   number as sent rather than the double JSON parsing rounded it to (§8.2
 *   powerWatts: "No fractions").
 * - It drops every `__proto__` and `constructor` key, at any depth. §8.2
 *   ignores unknown fields; neither name is a field of any request, so
 *   dropping them is ignoring them, and nothing later can reach a prototype
 *   through them. (The framework's parser refused such a body as "not valid
 *   JSON".)
 *
 * Pure: no I/O. The app installs it as the parser of `application/json`.
 */

export type JsonBody =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: 'EMPTY' | 'INVALID' };

const BYTE_ORDER_MARK = 0xfeff;

/** Keys that are dropped wherever they appear. */
const IGNORED_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor']);

/** Literal text of each number field, per parsed object. */
const NUMBER_LITERALS = new WeakMap<object, Map<string, string>>();

/** The reviver context of JSON.parse with source text access (Node.js 22). */
interface ReviverContext {
  readonly source?: string;
}

function revive(this: object, key: string, value: unknown, context: ReviverContext): unknown {
  if (IGNORED_KEYS.has(key)) {
    return undefined;
  }
  if (typeof value === 'number') {
    const literals = NUMBER_LITERALS.get(this) ?? new Map<string, string>();
    literals.set(key, String(context.source));
    NUMBER_LITERALS.set(this, literals);
  }
  return value;
}

/** Parses a request body sent as `application/json`. */
export function parseJsonBody(text: string): JsonBody {
  if (text.length === 0) {
    return { ok: false, reason: 'EMPTY' };
  }
  const json = text.charCodeAt(0) === BYTE_ORDER_MARK ? text.slice(1) : text;
  try {
    return { ok: true, value: JSON.parse(json, revive as (key: string, value: unknown) => unknown) };
  } catch {
    return { ok: false, reason: 'INVALID' };
  }
}

/**
 * The literal text of the number in `field` of an object `parseJsonBody`
 * returned (or of an object nested in it), or undefined when the field holds
 * no number or the object was not parsed from a body. With duplicate keys it
 * is the literal of the last one, whose value JSON.parse keeps.
 */
export function numberLiteral(holder: unknown, field: string): string | undefined {
  return NUMBER_LITERALS.get(holder as object)?.get(field);
}
