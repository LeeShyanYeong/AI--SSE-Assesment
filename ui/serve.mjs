#!/usr/bin/env node
// UI server: serves the static page in ui/public and forwards its API calls
// to a running app, adding the token. Standalone: it shares no code with the
// app, the acceptance runner or the simulator. See ui/README.md.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { USAGE, UsageError, parseConfig } from './lib/config.mjs';
import { API_PREFIX, isLocalHost, planProxy } from './lib/proxy.mjs';

const BIND_ADDRESS = '127.0.0.1';
const MAX_BODY_BYTES = 64 * 1024;
const APP_TIMEOUT_MS = 10_000;

const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
]);

let config;
try {
  config = parseConfig(process.argv.slice(2), process.env);
} catch (error) {
  if (error instanceof UsageError) {
    console.error(`${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
  throw error;
}
if (config.help) {
  console.log(USAGE);
  process.exit(0);
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      return null;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function serveStatic(request, response) {
  const entry = STATIC_FILES.get(new URL(request.url, 'http://localhost').pathname);
  if (entry === undefined || (request.method !== 'GET' && request.method !== 'HEAD')) {
    sendJson(response, 404, { code: 'UI_NOT_FOUND', message: 'No such page.' });
    return;
  }
  const [file, contentType] = entry;
  const content = await readFile(new URL(`./public/${file}`, import.meta.url));
  response.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(request.method === 'HEAD' ? undefined : content);
}

async function proxy(request, response) {
  const plan = planProxy(request, config);
  if (!plan.forward) {
    sendJson(response, plan.status, plan.body);
    return;
  }
  const body = await readBody(request);
  if (body === null) {
    sendJson(response, 413, { code: 'UI_BAD_REQUEST', message: 'The request body is too large.' });
    return;
  }

  const headers = {};
  if (plan.token !== null) {
    headers.Authorization = `Bearer ${plan.token}`;
  }
  if (typeof request.headers['content-type'] === 'string') {
    headers['Content-Type'] = request.headers['content-type'];
  }

  let answer;
  let payload;
  try {
    answer = await fetch(plan.target, {
      method: request.method,
      headers,
      body: body.length > 0 ? body : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(APP_TIMEOUT_MS),
    });
    payload = Buffer.from(await answer.arrayBuffer());
  } catch {
    sendJson(response, 502, {
      code: 'UI_APP_UNREACHABLE',
      message: `The app at ${config.appOrigin} did not answer. Is it running?`,
    });
    return;
  }

  const answerHeaders = { 'Cache-Control': 'no-store' };
  for (const name of ['content-type', 'x-request-id', 'location']) {
    const value = answer.headers.get(name);
    if (value !== null) {
      answerHeaders[name] = value;
    }
  }
  response.writeHead(answer.status, answerHeaders);
  response.end(payload);
}

const server = createServer((request, response) => {
  const handle = async () => {
    if (!isLocalHost(request.headers.host)) {
      sendJson(response, 403, { code: 'UI_FORBIDDEN', message: 'Open the UI at localhost.' });
    } else if (request.url === API_PREFIX || request.url.startsWith(`${API_PREFIX}/`)) {
      await proxy(request, response);
    } else {
      await serveStatic(request, response);
    }
  };
  handle().catch((error) => {
    console.error(error);
    if (response.headersSent) {
      response.destroy();
    } else {
      sendJson(response, 500, { code: 'UI_ERROR', message: 'The UI server failed.' });
    }
  });
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${config.port} is already in use. Choose another with --port.`);
    process.exit(1);
  }
  throw error;
});

server.listen(config.port, BIND_ADDRESS, () => {
  console.log(`Inverter monitoring UI: http://localhost:${config.port}`);
  console.log(`Forwarding API calls to ${config.appOrigin}. Stop with Ctrl+C.`);
});

function stop() {
  server.close();
  server.closeAllConnections();
}
for (const signalName of ['SIGINT', 'SIGTERM']) {
  process.on(signalName, stop);
}
// Started by `npm run start:all` with an IPC channel: stop when that launcher goes away.
if (process.connected) {
  process.once('disconnect', stop);
}
