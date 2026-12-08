// Compose mode cannot run on a machine without Docker, so compose.yaml and the
// two Dockerfiles are checked here against blueprint §9 by parsing them.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { ROOT } from './lib/run.mjs';

const compose = parse(readFileSync(path.join(ROOT, 'compose.yaml'), 'utf8'));
const appDockerfile = readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
const runnerDockerfile = readFileSync(path.join(ROOT, 'acceptance', 'Dockerfile'), 'utf8');
const dockerignore = readFileSync(path.join(ROOT, '.dockerignore'), 'utf8').split(/\r?\n/);

describe('compose.yaml (blueprint §9.1, §9.5 contract 1)', () => {
  it('has exactly the services db, app and acceptance', () => {
    expect(Object.keys(compose.services).sort()).toEqual(['acceptance', 'app', 'db']);
  });

  it('runs PostgreSQL 16 on a named volume, healthy when it accepts connections, not published', () => {
    const db = compose.services.db;
    expect(db.image).toBe('postgres:16');
    expect(db.volumes).toEqual(['db-data:/var/lib/postgresql/data']);
    expect(Object.keys(compose.volumes)).toEqual(['db-data']);
    expect(db.healthcheck.test.join(' ')).toMatch(/pg_isready/);
    expect(db.ports).toBeUndefined();
  });

  it('builds the app from the repository root, test profile, after db is healthy, healthy on GET /health 200, port 8080 only', () => {
    const app = compose.services.app;
    expect(app.build).toEqual({ context: '.', dockerfile: 'Dockerfile' });
    expect(app.environment).toMatchObject({
      APP_PROFILE: 'test',
      DATABASE_URL: 'postgres://postgres:postgres@db:5432/inverter_monitoring',
      PORT: '8080',
      TENANT_A_TOKEN: 'tenant-a-token',
      TENANT_B_TOKEN: 'tenant-b-token',
      GATEWAY_TOKEN: 'telemetry-gateway-token',
      FRESHNESS_WINDOW: 'PT5M',
      MAX_FUTURE_SKEW: 'PT30S',
    });
    expect(app.depends_on).toEqual({ db: { condition: 'service_healthy' } });
    expect(app.ports).toEqual(['8080:8080']);
    expect(app.healthcheck.test.join(' ')).toMatch(/\/health'\)[\s\S]*status === 200/);
  });

  it('runs the acceptance runner only on demand (profile verify), against the app, with reports bind-mounted', () => {
    const acceptance = compose.services.acceptance;
    expect(acceptance.build).toEqual({ context: '.', dockerfile: 'acceptance/Dockerfile' });
    expect(acceptance.profiles).toEqual(['verify']);
    expect(acceptance.environment).toEqual({ APP_BASE_URL: 'http://app:8080' });
    expect(acceptance.depends_on).toEqual({ app: { condition: 'service_healthy' } });
    expect(acceptance.volumes).toEqual(['./acceptance/reports:/work/acceptance/reports']);
    expect(acceptance.ports).toBeUndefined();
  });
});

describe('Dockerfiles (docs/agents/run-modes.md "Install")', () => {
  it('the app image installs only the root package from the shared lock file and ships dist and db', () => {
    expect(appDockerfile).toMatch(/^FROM node:22-/m);
    expect(appDockerfile).toMatch(/COPY package\.json package-lock\.json/);
    expect(appDockerfile).toMatch(/npm ci --omit=dev --workspaces=false/);
    expect(appDockerfile).toMatch(/COPY db \.\/db/);
    expect(appDockerfile).toMatch(/CMD \["node", "dist\/main\.js"\]/);
  });

  it('the runner image installs only the acceptance workspace and runs run.mjs with the given argument', () => {
    expect(runnerDockerfile).toMatch(/^FROM node:22-/m);
    expect(runnerDockerfile).toMatch(/COPY package\.json package-lock\.json/);
    expect(runnerDockerfile).toMatch(/npm ci --workspace acceptance/);
    expect(runnerDockerfile).toMatch(/ENTRYPOINT \["node", "run\.mjs"\]/);
  });

  it('the build context leaves out local state, dependencies and reports', () => {
    for (const entry of ['**/node_modules', 'dist', '.local', 'acceptance/reports', '.git']) {
      expect(dockerignore).toContain(entry);
    }
  });
});
