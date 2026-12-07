// Runner settings (blueprint §9.3) and the identities of acceptance/README.md.

/** Where the runner finds the app: `http://app:8080` in Compose mode, `http://localhost:8080` in local mode. */
export function appBaseUrl(env = process.env) {
  const value = env.APP_BASE_URL;
  return value !== undefined && value !== '' ? value : 'http://localhost:8080';
}

/** Tenant A and Tenant B use their operator tokens; readings use the gateway token (README "Identities"). */
export const TOKENS = Object.freeze({
  'Tenant A': 'tenant-a-token',
  'Tenant B': 'tenant-b-token',
  gateway: 'telemetry-gateway-token',
});

/** Each tenant's seeded plant (README "Start state"). */
export const SEEDED_PLANT = Object.freeze({
  'Tenant A': 'P-A',
  'Tenant B': 'P-B',
});

/** The fault point of blueprint §8.4. */
export const REPLACEMENT_FAULT = 'replacement.after-close-old';

export function tokenOf(identity) {
  const token = TOKENS[identity];
  if (token === undefined) {
    throw new Error(`Unknown identity "${identity}".`);
  }
  return token;
}

export function seededPlantOf(tenant) {
  const plant = SEEDED_PLANT[tenant];
  if (plant === undefined) {
    throw new Error(`"${tenant}" has no seeded plant.`);
  }
  return plant;
}
