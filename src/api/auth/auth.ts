/**
 * Authentication gate (blueprint §4.5 contract 4, §8.1, ADR-008).
 *
 * A bearer token maps to a principal: an operator of one tenant, or the
 * telemetry gateway, a service identity with no tenant. A missing or unknown
 * token is 401 UNAUTHENTICATED; a valid token of the wrong kind is 403
 * FORBIDDEN.
 */

export type IdentityKind = 'operator' | 'gateway';

export type Principal =
  | { readonly kind: 'operator'; readonly tenantId: string }
  | { readonly kind: 'gateway' };

/** The tenant IDs of the seed data (db/migrations, blueprint A-7). */
export const TENANT_A_ID = 'tenant-a';
export const TENANT_B_ID = 'tenant-b';

/** The three identities, from configuration (blueprint §9.3). */
export interface TokenConfig {
  readonly tenantAToken: string;
  readonly tenantBToken: string;
  readonly gatewayToken: string;
}

/** Looks up the principal of a token. No token has no principal. */
export interface TokenTable {
  get(token: string | undefined): Principal | undefined;
}

export type AccessDecision =
  | { readonly allowed: true; readonly principal: Principal }
  | { readonly allowed: false; readonly code: 'UNAUTHENTICATED' | 'FORBIDDEN' };

/**
 * Builds the token table. Throws when a token is empty or two identities
 * share a token, because either would make the gate ambiguous.
 */
export function createTokenTable(config: TokenConfig): ReadonlyMap<string, Principal> {
  const entries: [string, Principal][] = [
    [config.tenantAToken, { kind: 'operator', tenantId: TENANT_A_ID }],
    [config.tenantBToken, { kind: 'operator', tenantId: TENANT_B_ID }],
    [config.gatewayToken, { kind: 'gateway' }],
  ];
  if (entries.some(([token]) => token.trim() === '')) {
    throw new Error('Every token must be a non-empty string.');
  }
  const table = new Map(entries);
  if (table.size !== entries.length) {
    throw new Error('The three tokens must be different from each other.');
  }
  return table;
}

const BEARER = /^Bearer +(\S+) *$/i;

/**
 * The token of an `Authorization: Bearer <token>` header value, or undefined.
 * A missing header is passed as the empty string.
 */
export function bearerToken(header: string): string | undefined {
  return BEARER.exec(header)?.[1];
}

/**
 * Decides whether a request may reach an endpoint that needs the given kind
 * of identity. Authentication runs first: without a known token the answer is
 * UNAUTHENTICATED whatever the endpoint. A missing header is the empty string.
 */
export function decideAccess(
  authorization: string,
  required: IdentityKind,
  tokens: TokenTable,
): AccessDecision {
  const principal = tokens.get(bearerToken(authorization));
  if (principal === undefined) {
    return { allowed: false, code: 'UNAUTHENTICATED' };
  }
  if (principal.kind !== required) {
    return { allowed: false, code: 'FORBIDDEN' };
  }
  return { allowed: true, principal };
}
