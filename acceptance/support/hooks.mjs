// Hooks (blueprint §9.5 contracts 5 and 6): the app is reset before each
// scenario and never after, so the last scenario's state can be inspected by
// hand. There is deliberately no After hook that touches the app.
import { Before, BeforeAll } from '@cucumber/cucumber';
import { createClient, describe } from './lib/http.mjs';
import { appBaseUrl } from './lib/settings.mjs';

BeforeAll(async function () {
  const client = createClient(appBaseUrl());
  const health = await client.request('GET', '/health');
  if (health.status !== 200) {
    throw new Error(`The app at ${client.baseUrl} is not ready: ${describe(health)}`);
  }
});

Before(async function () {
  const reset = await this.client.request('POST', '/_test/reset');
  if (reset.status < 200 || reset.status > 299) {
    throw new Error(`POST /_test/reset failed, so the scenario cannot start from the seeded state: ${describe(reset)}`);
  }
  this.last = undefined;
  this.concurrent = [];
  this.timings = [];
  this.clockSeconds = undefined;
});
