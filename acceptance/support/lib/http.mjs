// The runner reaches the app over HTTP only (blueprint §9.5 contract 4).
import { performance } from 'node:perf_hooks';

const REQUEST_TIMEOUT_MS = 30_000;

/**
 * One HTTP exchange, recorded for the outcome steps:
 * { method, path, status, headers, body, text, durationMs }.
 * `body` is the parsed JSON when the response is JSON, else undefined.
 */
export function createClient(baseUrl) {
  const base = baseUrl.replace(/\/+$/, '');
  return {
    baseUrl: base,
    async request(method, path, { token, body } = {}) {
      const headers = { accept: 'application/json' };
      if (token !== undefined) {
        headers.authorization = `Bearer ${token}`;
      }
      let payload;
      if (body !== undefined) {
        headers['content-type'] = 'application/json';
        payload = JSON.stringify(body);
      }
      const started = performance.now();
      let response;
      try {
        response = await fetch(`${base}${path}`, {
          method,
          headers,
          body: payload,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (error) {
        const reason = error instanceof Error ? (error.cause?.message ?? error.message) : String(error);
        throw new Error(`${method} ${path} could not reach the app at ${base}: ${reason}`, { cause: error });
      }
      const text = await response.text();
      const durationMs = performance.now() - started;
      let parsed;
      if ((response.headers.get('content-type') ?? '').includes('json') && text !== '') {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = undefined;
        }
      }
      return { method, path, status: response.status, headers: response.headers, body: parsed, text, durationMs };
    },
  };
}

/** A short description of an exchange for assertion messages. */
export function describe(exchange) {
  if (exchange === undefined) {
    return '(no request was sent)';
  }
  const shown = exchange.text.length > 400 ? `${exchange.text.slice(0, 400)}...` : exchange.text;
  return `${exchange.method} ${exchange.path} -> ${exchange.status} ${shown}`;
}
