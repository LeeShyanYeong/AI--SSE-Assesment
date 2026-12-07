// The World: one per scenario. It holds the HTTP client and what the outcome
// steps inspect: the last single exchange, the exchanges of the last
// concurrent step, and the durations of the last timed step.
import { World, setDefaultTimeout, setWorldConstructor } from '@cucumber/cucumber';
import { check, expectStatus } from './lib/assert.mjs';
import { createClient, describe } from './lib/http.mjs';
import { REPLACEMENT_FAULT, appBaseUrl, seededPlantOf, tokenOf } from './lib/settings.mjs';
import { fixtureInstant, fixtureSeconds } from './lib/time.mjs';

// Concurrent and timed steps send hundreds of requests; one step may take a while.
setDefaultTimeout(120_000);

function segment(id) {
  return encodeURIComponent(id);
}

export class AppWorld extends World {
  constructor(options) {
    super(options);
    this.client = createClient(appBaseUrl());
    /** The last single request: what `the response is ...` and friends inspect. */
    this.last = undefined;
    /** The requests of the last "at once" step. */
    this.concurrent = [];
    /** Durations (ms) of the requests of the last timed step. */
    this.timings = [];
    /** The pinned clock, as seconds since midnight of the fixture day; undefined while released. */
    this.clockSeconds = undefined;
  }

  /** Sends a request and records it as the last one. `as` is an identity name; `token` a raw token. */
  async call(method, path, { as, token, body } = {}) {
    const exchange = await this.client.request(method, path, {
      token: as !== undefined ? tokenOf(as) : token,
      body,
    });
    this.last = exchange;
    return exchange;
  }

  /** PUT /_test/clock (blueprint §8.4). Does not replace the last response. */
  async pinClock(time) {
    const seconds = fixtureSeconds(time);
    const exchange = await this.client.request('PUT', '/_test/clock', { body: { now: fixtureInstant(time) } });
    expectStatus(exchange, 200, `pinning the clock at ${time}`);
    this.clockSeconds = seconds;
  }

  /** POST /_test/faults (blueprint §8.4). */
  async armReplacementFault() {
    const exchange = await this.client.request('POST', '/_test/faults', { body: { point: REPLACEMENT_FAULT } });
    check(
      exchange.status >= 200 && exchange.status <= 299,
      `Arming the fault ${REPLACEMENT_FAULT} failed: ${describe(exchange)}`,
    );
  }

  registerRequest(tenant, plant, asset, source) {
    return this.client.request('POST', `/plants/${segment(plant)}/inverters`, {
      token: tokenOf(tenant),
      body: { assetId: asset, telemetrySourceId: source },
    });
  }

  /** Register under a plant; the action under test (recorded as the last request). */
  async register(tenant, asset, source, plant = seededPlantOf(tenant)) {
    this.last = await this.registerRequest(tenant, plant, asset, source);
    return this.last;
  }

  /** A precondition registration under the tenant's seeded plant: must be 201. */
  async registered(tenant, asset, source) {
    const exchange = await this.registerRequest(tenant, seededPlantOf(tenant), asset, source);
    expectStatus(exchange, 201, `${tenant} registering ${asset} with source ${source}`);
    return exchange;
  }

  replaceRequest(tenant, asset, newSource) {
    return this.client.request('POST', `/inverters/${segment(asset)}/replace`, {
      token: tokenOf(tenant),
      body: { newTelemetrySourceId: newSource },
    });
  }

  /** POST /telemetry/readings. `measuredAt` is sent exactly as given. */
  readingRequest({ source, event, measuredAt, watts, as = 'gateway' }) {
    return this.client.request('POST', '/telemetry/readings', {
      token: tokenOf(as),
      body: { telemetrySourceId: source, eventId: event, measuredAt, powerWatts: watts },
    });
  }

  /** GET /inverters/{asset}, /latest or /history as a tenant (Tenant A unless named). */
  view(asset, view, tenant = 'Tenant A') {
    const suffix = view === 'details' ? '' : `/${view}`;
    return this.client.request('GET', `/inverters/${segment(asset)}${suffix}`, { token: tokenOf(tenant) });
  }
}

setWorldConstructor(AppWorld);
