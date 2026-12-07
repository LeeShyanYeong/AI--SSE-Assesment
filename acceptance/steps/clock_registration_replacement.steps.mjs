// acceptance/README.md "Clock, registration, replacement".
import { Given, When } from '@cucumber/cucumber';
import { expectStatus } from '../support/lib/assert.mjs';
import { rowsOf } from '../support/lib/tables.mjs';

const TENANT = '(Tenant [AB])';
const ID = '(\\S+)';
const TIME = '(\\d{2}:\\d{2}(?::\\d{2})?)';

// `the clock is 10:21`: pin the app's test clock (blueprint §8.4).
Given(new RegExp(`^the clock is ${TIME}$`), async function (time) {
  await this.pinClock(time);
});

// `Tenant A registered A1 with source S1`: register under the seeded plant; must be 201.
Given(new RegExp(`^${TENANT} registered ${ID} with source ${ID}$`), async function (tenant, asset, source) {
  await this.registered(tenant, asset, source);
});

// `Tenant A registered:` with columns asset and source; each must be 201.
Given(new RegExp(`^${TENANT} registered:$`), async function (tenant, table) {
  for (const row of rowsOf(table, { required: ['asset', 'source'] })) {
    await this.registered(tenant, row.asset, row.source);
  }
});

// `Tenant A registers A1 with source S1`: the action under test, under the seeded plant.
When(new RegExp(`^${TENANT} registers ${ID} with source ${ID}$`), async function (tenant, asset, source) {
  await this.register(tenant, asset, source);
});

// `Tenant A registers A1 under plant P-B with source S1`: the same, under the named plant.
When(
  new RegExp(`^${TENANT} registers ${ID} under plant ${ID} with source ${ID}$`),
  async function (tenant, asset, plant, source) {
    await this.register(tenant, asset, source, plant);
  },
);

// `Tenant A replaces the source of A1 with S4`: the action under test.
When(new RegExp(`^${TENANT} replaces the source of ${ID} with ${ID}$`), async function (tenant, asset, source) {
  this.last = await this.replaceRequest(tenant, asset, source);
});

// `Tenant A replaced the source of A1 with S4 at 10:21`: pin the clock, then replace; must be 200.
Given(
  new RegExp(`^${TENANT} replaced the source of ${ID} with ${ID} at ${TIME}$`),
  async function (tenant, asset, source, time) {
    await this.pinClock(time);
    const exchange = await this.replaceRequest(tenant, asset, source);
    expectStatus(exchange, 200, `${tenant} replacing the source of ${asset} with ${source} at ${time}`);
  },
);

// `Tenant A replaces the source of A1 with S4 and S5 at once`: two replacement requests sent concurrently.
When(
  new RegExp(`^${TENANT} replaces the source of ${ID} with ${ID} and ${ID} at once$`),
  async function (tenant, asset, first, second) {
    this.concurrent = await Promise.all([
      this.replaceRequest(tenant, asset, first),
      this.replaceRequest(tenant, asset, second),
    ]);
    this.last = undefined;
  },
);

// `the next replacement fails after closing the old assignment`: arm the fault (blueprint §8.4).
Given(/^the next replacement fails after closing the old assignment$/, async function () {
  await this.armReplacementFault();
});
