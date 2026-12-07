import { describe, expect, it } from 'vitest';
import { TENANT_A_ID, TENANT_B_ID, bearerToken, createTokenTable, decideAccess } from './index.js';

const config = {
  tenantAToken: 'tenant-a-token',
  tenantBToken: 'tenant-b-token',
  gatewayToken: 'telemetry-gateway-token',
};
const tokens = createTokenTable(config);

describe('createTokenTable', () => {
  it('maps each tenant token to an operator of that tenant', () => {
    expect(tokens.get('tenant-a-token')).toEqual({ kind: 'operator', tenantId: 'tenant-a' });
    expect(tokens.get('tenant-b-token')).toEqual({ kind: 'operator', tenantId: 'tenant-b' });
  });

  it('maps the gateway token to the gateway, which has no tenant', () => {
    expect(tokens.get('telemetry-gateway-token')).toEqual({ kind: 'gateway' });
  });

  it('holds exactly the three identities', () => {
    expect(tokens.size).toBe(3);
  });

  it('uses the seeded tenant IDs', () => {
    expect(TENANT_A_ID).toBe('tenant-a');
    expect(TENANT_B_ID).toBe('tenant-b');
  });

  it.each([
    ['tenant A', { ...config, tenantAToken: '' }],
    ['tenant B', { ...config, tenantBToken: '' }],
    ['gateway', { ...config, gatewayToken: '' }],
    ['blank', { ...config, gatewayToken: '   ' }],
  ])('refuses an empty %s token', (_label, bad) => {
    expect(() => createTokenTable(bad)).toThrow('Every token must be a non-empty string.');
  });

  it.each([
    ['tenant A and tenant B', { ...config, tenantBToken: 'tenant-a-token' }],
    ['tenant B and gateway', { ...config, gatewayToken: 'tenant-b-token' }],
    ['tenant A and gateway', { ...config, gatewayToken: 'tenant-a-token' }],
  ])('refuses a token shared by %s', (_label, bad) => {
    expect(() => createTokenTable(bad)).toThrow(
      'The three tokens must be different from each other.',
    );
  });
});

describe('bearerToken', () => {
  it.each([
    ['Bearer abc', 'abc'],
    ['bearer abc', 'abc'],
    ['BEARER abc', 'abc'],
    ['Bearer   abc', 'abc'],
    ['Bearer abc  ', 'abc'],
    ['Bearer a.b-c_d~e+f/g=', 'a.b-c_d~e+f/g='],
  ])('reads %j', (header, expected) => {
    expect(bearerToken(header)).toBe(expected);
  });

  it.each([
    [''],
    ['Bearer'],
    ['Bearer '],
    ['Bearerabc'],
    ['Basic abc'],
    ['Bearer abc def'],
    [' Bearer abc'],
    ['xBearer abc'],
    ['Bearer\tabc'],
    ['abc'],
  ])('rejects %j', (header) => {
    expect(bearerToken(header)).toBeUndefined();
  });
});

describe('decideAccess', () => {
  const operatorA = { kind: 'operator', tenantId: 'tenant-a' } as const;

  it('lets an operator token reach an operator endpoint', () => {
    expect(decideAccess('Bearer tenant-a-token', 'operator', tokens)).toEqual({
      allowed: true,
      principal: operatorA,
    });
    expect(decideAccess('Bearer tenant-b-token', 'operator', tokens)).toEqual({
      allowed: true,
      principal: { kind: 'operator', tenantId: 'tenant-b' },
    });
  });

  it('lets the gateway token reach a gateway endpoint', () => {
    expect(decideAccess('Bearer telemetry-gateway-token', 'gateway', tokens)).toEqual({
      allowed: true,
      principal: { kind: 'gateway' },
    });
  });

  it.each([['operator'], ['gateway']] as const)(
    'refuses a missing header as UNAUTHENTICATED on a %s endpoint',
    (required) => {
      expect(decideAccess('', required, tokens)).toEqual({
        allowed: false,
        code: 'UNAUTHENTICATED',
      });
    },
  );

  it.each([['operator'], ['gateway']] as const)(
    'refuses an unknown token as UNAUTHENTICATED on a %s endpoint',
    (required) => {
      expect(decideAccess('Bearer forged', required, tokens)).toEqual({
        allowed: false,
        code: 'UNAUTHENTICATED',
      });
    },
  );

  it('refuses a malformed header as UNAUTHENTICATED even with a known token', () => {
    expect(decideAccess('tenant-a-token', 'operator', tokens)).toEqual({
      allowed: false,
      code: 'UNAUTHENTICATED',
    });
  });

  it('compares tokens exactly', () => {
    expect(decideAccess('Bearer TENANT-A-TOKEN', 'operator', tokens)).toEqual({
      allowed: false,
      code: 'UNAUTHENTICATED',
    });
  });

  it('refuses an operator token on the gateway endpoint as FORBIDDEN', () => {
    expect(decideAccess('Bearer tenant-a-token', 'gateway', tokens)).toEqual({
      allowed: false,
      code: 'FORBIDDEN',
    });
  });

  it('refuses the gateway token on an operator endpoint as FORBIDDEN', () => {
    expect(decideAccess('Bearer telemetry-gateway-token', 'operator', tokens)).toEqual({
      allowed: false,
      code: 'FORBIDDEN',
    });
  });
});
