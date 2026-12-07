/**
 * The identity kind of every endpoint (blueprint §4.5 contract 4, §8.1).
 *
 * The table below is the one place that says who may call a business
 * endpoint. The app asks `routeAccess` for every route it registers, so a
 * route that is neither in the table, nor open, nor declares a kind of its own
 * fails start-up instead of being served without authentication (fail closed).
 */
import type { IdentityKind } from './auth.js';

/** Method and route pattern of each endpoint of §8.1, to the identity kind it accepts. */
export const ENDPOINT_IDENTITY: ReadonlyMap<string, IdentityKind> = new Map<string, IdentityKind>([
  ['POST /plants/:plantId/inverters', 'operator'],
  ['GET /inverters/:assetId', 'operator'],
  ['GET /inverters/:assetId/latest', 'operator'],
  ['GET /inverters/:assetId/history', 'operator'],
  ['POST /inverters/:assetId/replace', 'operator'],
  ['POST /telemetry/readings', 'gateway'],
]);

/** What a route needs: an identity of one kind, or nothing. */
export type RouteAccess = IdentityKind | 'open';

const TEST_SUPPORT_PREFIX = '/_test/';

/** `/health` and `/_test/*` need no token (§4.5 contract 4, §8.4). */
export function isOpenPath(url: string): boolean {
  return url === '/health' || url.startsWith(TEST_SUPPORT_PREFIX);
}

/**
 * An absolute-form request target the router serves: `http` or `https` in any
 * case, a non-empty authority, then a path or a query, and no fragment
 * anywhere (the router refuses a fragment in absolute form even on a good path).
 */
const ABSOLUTE_FORM = /^https?:\/\/[^/?#]+([/?][^#]*)?$/i;

/**
 * The raw path the router matches a request target against, without query or
 * fragment, or undefined when the router serves no path for the target. This
 * follows the router (find-my-way) exactly:
 *
 * - origin form (`/path?query#fragment`): the path ends at the first `?` or `#`;
 * - absolute form (`http://host/path?query`): the path after the authority, or
 *   `/` when there is none; refused when the scheme is not http or https, the
 *   authority is empty, a `#` follows the scheme, or the URL does not parse;
 * - anything else is refused.
 */
export function routedPath(target: string): string | undefined {
  let path = target;
  if (!target.startsWith('/')) {
    const absolute = ABSOLUTE_FORM.exec(target);
    if (absolute === null || !URL.canParse(target)) {
      return undefined;
    }
    const rest = absolute[1] ?? '';
    path = rest.startsWith('/') ? rest : `/${rest}`;
  }
  const end = path.search(/[?#]/);
  return end === -1 ? path : path.slice(0, end);
}

/**
 * The identity kind of the §8.1 endpoint that a request target would reach,
 * or undefined when it reaches none. It takes the path the router would match
 * (`routedPath`: query and fragment removed, absolute form reduced to its
 * path), matches it segment by segment against the table, a `:param` segment
 * matching any non-empty segment, and gates HEAD like GET.
 *
 * The router rejects a path it cannot decode (bad percent-encoding) or a path
 * parameter that is too long before any route, and so before the
 * authentication gate, runs. The app asks this function for such a request so
 * that authentication still runs before validation (§8.5 contract 5): a caller
 * without the right token learns nothing from a 400.
 */
export function endpointIdentity(
  method: string,
  url: string,
  table: ReadonlyMap<string, IdentityKind> = ENDPOINT_IDENTITY,
): IdentityKind | undefined {
  const path = routedPath(url);
  if (path === undefined) {
    return undefined;
  }
  const segments = path.split('/');
  const wanted = method === 'HEAD' ? 'GET' : method;
  for (const [endpoint, kind] of table) {
    const space = endpoint.indexOf(' ');
    const pattern = endpoint.slice(space + 1).split('/');
    if (endpoint.slice(0, space) === wanted && segmentsMatch(pattern, segments)) {
      return kind;
    }
  }
  return undefined;
}

function segmentsMatch(pattern: readonly string[], segments: readonly string[]): boolean {
  return (
    pattern.length === segments.length &&
    pattern.every((part, index) => {
      const segment = segments[index];
      return part.startsWith(':') ? segment !== '' : part === segment;
    })
  );
}

/**
 * The access a route needs. A HEAD route is gated like the GET route on the
 * same path. Throws when a route's own declaration contradicts the table or
 * the open paths, when a route outside both declares no kind, or when one
 * route serves methods that need different access. `table` is §8.1 unless a
 * test passes another.
 */
export function routeAccess(
  methods: string | readonly string[],
  url: string,
  declared: IdentityKind | undefined,
  table: ReadonlyMap<string, IdentityKind> = ENDPOINT_IDENTITY,
): RouteAccess {
  const list = typeof methods === 'string' ? [methods] : methods;
  const accesses = new Set(list.map((method) => accessOf(method, url, declared, table)));
  const [access] = accesses;
  if (access === undefined || accesses.size > 1) {
    throw new Error(`Route ${list.join(',')} ${url} must need exactly one kind of access.`);
  }
  return access;
}

function accessOf(
  method: string,
  url: string,
  declared: IdentityKind | undefined,
  table: ReadonlyMap<string, IdentityKind>,
): RouteAccess {
  const route = `Route ${method} ${url}`;
  const listed = table.get(`${method === 'HEAD' ? 'GET' : method} ${url}`);
  if (listed !== undefined) {
    if (declared !== undefined && declared !== listed) {
      throw new Error(`${route} declares the ${declared}, but blueprint §8.1 gives it to the ${listed}.`);
    }
    return listed;
  }
  if (isOpenPath(url)) {
    if (declared !== undefined) {
      throw new Error(`${route} is open and must not declare an identity kind (${declared}).`);
    }
    return 'open';
  }
  if (declared === undefined) {
    throw new Error(
      `${route} declares no identity kind; every endpoint except /health and /_test/* needs one (§4.5 contract 4).`,
    );
  }
  return declared;
}
