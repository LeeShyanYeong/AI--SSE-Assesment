// Decides what the UI server does with a request under /api/: which app URL
// it goes to and which token it carries. No I/O; serve.mjs does the sending.

export const API_PREFIX = '/api';

/** The page names its tenant here; the server turns it into a token. */
export const TENANT_HEADER = 'x-ui-tenant';

/** The endpoints of blueprint §8.1, and nothing else (never /_test/*). */
const ENDPOINTS = [
  { methods: ['GET'], path: /^\/health$/, identity: 'none' },
  { methods: ['POST'], path: /^\/plants\/[^/]+\/inverters$/, identity: 'operator' },
  { methods: ['GET'], path: /^\/inverters\/[^/]+(\/(latest|history))?$/, identity: 'operator' },
  { methods: ['POST'], path: /^\/inverters\/[^/]+\/replace$/, identity: 'operator' },
  { methods: ['POST'], path: /^\/telemetry\/readings$/, identity: 'gateway' },
];

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * True when the Host header names this machine. A page on another site that
 * resolves its own name to 127.0.0.1 (DNS rebinding) sends its own name.
 */
export function isLocalHost(hostHeader) {
  if (typeof hostHeader !== 'string') {
    return false;
  }
  try {
    return LOCAL_HOSTNAMES.has(new URL(`http://${hostHeader}`).hostname);
  } catch {
    return false;
  }
}

function refuse(status, code, message) {
  return { forward: false, status, body: { code, message } };
}

/**
 * @param {{ method: string, url: string, headers: Record<string, string | string[] | undefined> }} request
 * @param {{ appOrigin: string, tenantTokens: Record<string, string>, gatewayToken: string }} config
 * @returns {{ forward: true, target: string, token: string | null }
 *   | { forward: false, status: number, body: { code: string, message: string } }}
 */
export function planProxy(request, config) {
  // Required on every call. A custom header makes a cross-site request need a
  // CORS preflight, which this server never grants.
  const tenant = request.headers[TENANT_HEADER];
  if (typeof tenant !== 'string' || !Object.hasOwn(config.tenantTokens, tenant)) {
    return refuse(400, 'UI_BAD_REQUEST', `The ${TENANT_HEADER} header must name a tenant.`);
  }

  let target;
  try {
    target = new URL(request.url.slice(API_PREFIX.length), config.appOrigin);
  } catch {
    return refuse(400, 'UI_BAD_REQUEST', 'The request path is not a valid URL.');
  }
  // The path is checked after URL normalisation, so "/inverters/../_test/reset"
  // and "//other-host/" are judged by where they would really go.
  const endpoint =
    target.origin === config.appOrigin
      ? ENDPOINTS.find((candidate) => candidate.path.test(target.pathname))
      : undefined;
  if (endpoint === undefined) {
    return refuse(404, 'UI_NOT_PROXIED', 'The UI server does not forward this path.');
  }
  if (!endpoint.methods.includes(request.method)) {
    return refuse(405, 'UI_NOT_PROXIED', 'The UI server does not forward this method.');
  }

  const token =
    endpoint.identity === 'operator'
      ? config.tenantTokens[tenant]
      : endpoint.identity === 'gateway'
        ? config.gatewayToken
        : null;
  return { forward: true, target: target.href, token };
}
