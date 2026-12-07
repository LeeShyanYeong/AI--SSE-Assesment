import { describe, expect, it } from 'vitest';
import { numberLiteral, parseJsonBody } from './json-body.js';

function value(text: string): unknown {
  const result = parseJsonBody(text);
  expect(result.ok).toBe(true);
  return result.ok ? result.value : undefined;
}

describe('parseJsonBody: what the framework parser did', () => {
  it('parses an object, an array, a string, a number, true and null', () => {
    expect(value('{"a":1,"b":[true,null,"x"]}')).toEqual({ a: 1, b: [true, null, 'x'] });
    expect(value('[1,2]')).toEqual([1, 2]);
    expect(value('"text"')).toBe('text');
    expect(value('5')).toBe(5);
    expect(value('true')).toBe(true);
    expect(value('null')).toBeNull();
  });

  it('refuses an empty body as EMPTY', () => {
    expect(parseJsonBody('')).toEqual({ ok: false, reason: 'EMPTY' });
  });

  it.each(['{not json', '{"a":1', ' ', '﻿', '{"a":1}x', "{'a':1}", '﻿﻿{}'])(
    'refuses %j as INVALID',
    (text) => {
      expect(parseJsonBody(text)).toEqual({ ok: false, reason: 'INVALID' });
    },
  );

  it('skips one leading byte-order mark', () => {
    expect(value('﻿{"a":1}')).toEqual({ a: 1 });
  });

  it('keeps a byte-order mark inside a string', () => {
    expect(value('"﻿"')).toBe('﻿');
  });
});

describe('parseJsonBody: __proto__ and constructor are ignored (X-4)', () => {
  it('drops a __proto__ key at any depth, so it is an unknown field', () => {
    const body = value('{"a":1,"__proto__":{"polluted":true},"n":{"__proto__":{"x":1},"b":2}}');
    expect(body).toEqual({ a: 1, n: { b: 2 } });
    expect(Object.hasOwn(body as object, '__proto__')).toBe(false);
    expect(Object.getPrototypeOf(body)).toBe(Object.prototype);
    expect((body as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('drops a __proto__ key written with escapes', () => {
    expect(value('{"\\u005f_proto__":{"polluted":true},"a":1}')).toEqual({ a: 1 });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('drops a constructor key at any depth, whatever its value', () => {
    expect(value('{"constructor":{"prototype":{"polluted":true}},"a":1}')).toEqual({ a: 1 });
    expect(value('{"constructor":"x","n":[{"constructor":1,"b":2}]}')).toEqual({ n: [{ b: 2 }] });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('keeps every other key, including ones that only look alike', () => {
    expect(value('{"proto":1,"__proto":2,"constructors":3,"prototype":4}')).toEqual({
      proto: 1,
      __proto: 2,
      constructors: 3,
      prototype: 4,
    });
  });
});

describe('numberLiteral: the text of a number as sent (X-3)', () => {
  it('gives the literal of each number field of an object', () => {
    const body = value('{"powerWatts":4000.0000000000001,"count":1e3,"name":"x","flag":true,"none":null}');
    expect(numberLiteral(body, 'powerWatts')).toBe('4000.0000000000001');
    expect(numberLiteral(body, 'count')).toBe('1e3');
  });

  it('gives no literal for a field that is not a number, or is absent', () => {
    const body = value('{"name":"12","flag":true,"none":null,"list":[1],"obj":{"a":1}}');
    for (const field of ['name', 'flag', 'none', 'list', 'obj', 'absent']) {
      expect(numberLiteral(body, field), field).toBeUndefined();
    }
  });

  it('gives the literal of the last of duplicate keys', () => {
    expect(numberLiteral(value('{"p":4000.5,"p":4000}'), 'p')).toBe('4000');
    expect(numberLiteral(value('{"p":4000,"p":4000.5}'), 'p')).toBe('4000.5');
    expect(numberLiteral(value('{"p":1,"p":"x"}'), 'p')).toBeUndefined();
  });

  it('keeps the literals of a nested object with that object', () => {
    const body = value('{"meta":{"p":1.5},"p":2}') as { meta: unknown };
    expect(numberLiteral(body, 'p')).toBe('2');
    expect(numberLiteral(body.meta, 'p')).toBe('1.5');
    expect(numberLiteral(value('{"meta":{"p":1.5}}'), 'p')).toBeUndefined();
  });

  it('gives no literal for a value that was not parsed from a body', () => {
    expect(numberLiteral({ p: 1 }, 'p')).toBeUndefined();
    expect(numberLiteral(undefined, 'p')).toBeUndefined();
    expect(numberLiteral(null, 'p')).toBeUndefined();
    expect(numberLiteral('text', 'p')).toBeUndefined();
  });
});
