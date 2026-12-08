// Command-line options and environment of the UI server.

export const USAGE = `Usage: node ui/serve.mjs [options]

Serves the web UI and proxies its API calls to a running app.

Options:
  --port <port>     Port of the UI server (default: UI_PORT or 8081).
  --app-url <url>   Where the app is (default: APP_BASE_URL or http://localhost:8080).
  --help            Show this help.

Tokens come from the environment, with the defaults of blueprint §9.3:
  TENANT_A_TOKEN, TENANT_B_TOKEN, GATEWAY_TOKEN`;

export class UsageError extends Error {}

function parsePort(text) {
  const port = Number(text);
  if (!/^\d{1,5}$/.test(text) || port < 1 || port > 65535) {
    throw new UsageError(`Invalid port: ${text}`);
  }
  return port;
}

function parseAppUrl(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new UsageError(`Invalid app URL: ${text}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UsageError(`The app URL must start with http:// or https://: ${text}`);
  }
  return url.origin;
}

/**
 * @param {string[]} argv arguments after the script name
 * @param {Record<string, string | undefined>} env
 */
export function parseConfig(argv, env) {
  let port = env.UI_PORT ?? '8081';
  let appUrl = env.APP_BASE_URL ?? 'http://localhost:8080';
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const [flag, inline] = argv[i].split(/=(.*)/s, 2);
    const value = () => {
      const next = inline ?? argv[(i += 1)];
      if (next === undefined) {
        throw new UsageError(`${flag} needs a value.`);
      }
      return next;
    };
    if (flag === '--help' || flag === '-h') {
      help = true;
    } else if (flag === '--port') {
      port = value();
    } else if (flag === '--app-url') {
      appUrl = value();
    } else {
      throw new UsageError(`Unknown option: ${argv[i]}`);
    }
  }

  return {
    help,
    port: parsePort(port),
    appOrigin: parseAppUrl(appUrl),
    tenantTokens: {
      'tenant-a': env.TENANT_A_TOKEN ?? 'tenant-a-token',
      'tenant-b': env.TENANT_B_TOKEN ?? 'tenant-b-token',
    },
    gatewayToken: env.GATEWAY_TOKEN ?? 'telemetry-gateway-token',
  };
}
