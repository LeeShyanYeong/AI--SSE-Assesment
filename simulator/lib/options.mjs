// Command-line options of the telemetry simulator. Pure: no I/O.
import { parseArgs } from 'node:util';

/** A bad command line. The CLI prints the message and the usage, then exits 2. */
export class UsageError extends Error {}

/** Field rule of blueprint §8.2 for assetId, plantId, telemetrySourceId and eventId. */
const ID = /^[A-Za-z0-9._-]{1,64}$/;
const OFFSET = /^([+-])(\d{2}):(\d{2})$/;
const PROFILES = ['solar', 'flat'];

export const USAGE = `Telemetry simulator: posts synthetic inverter readings to a running app.

Usage: node simulator/simulate.mjs [options]

Target and identities
  --base-url <url>          App address (env APP_BASE_URL, default http://localhost:8080)
  --gateway-token <token>   Token used to post readings (env GATEWAY_TOKEN,
                            default telemetry-gateway-token)
  --operator-token <token>  Token used to register inverters (env TENANT_A_TOKEN,
                            default tenant-a-token)
  --plant <plantId>         Plant to register inverters in (default P-A)

Inverters
  --inverter <asset:source> An inverter and its telemetry source, for example A1:S1.
                            Repeat for more inverters (default SIM-INV-1:SIM-SRC-1).
  --skip-register           Do not check or register the inverters; only post readings.

Schedule
  --interval <seconds>      Time between rounds; one reading per inverter per round
                            (default 10)
  --rounds <n>              Stop after n rounds (default: run until Ctrl+C)

Power model
  --profile <solar|flat>    solar follows a daylight curve from 06:00 to 18:00 at
                            --utc-offset; flat stays at the peak (default solar)
  --peak-kw <kW>            Peak power per inverter (default 50)
  --noise <fraction>        Random variation around the curve, 0 to 1 (default 0.05)
  --utc-offset <+hh:mm>     Local time of the plant for the solar curve; write a
                            negative one with =, as --utc-offset=-05:30
                            (default: this machine's offset)
  --write-offset            Write measuredAt with --utc-offset instead of Z

Network faults (IoT networks are inconsistent, blueprint K-2)
  --duplicate-rate <0..1>   Chance to resend a reading with the same eventId (default 0)
  --late-rate <0..1>        Chance to hold a reading back and send it one round later,
                            after a newer one (default 0)
  --seed <integer>          Seed for the random numbers, for repeatable runs

Other
  --reset                   POST /_test/reset first: DELETES ALL DATA in the app and
                            releases its clock (test profile only)
  --dry-run                 Print the readings without sending anything
  --help                    Show this help

Exit code: 0 when every reading was accepted or reported as a duplicate, 1 when a
reading was rejected or failed or the app could not be used, 2 for a bad command line.`;

/**
 * Parses the command line. `env` supplies the defaults that blueprint §9.3 names
 * (APP_BASE_URL, GATEWAY_TOKEN, TENANT_A_TOKEN). `localOffsetMinutes` is this
 * machine's UTC offset, the default for --utc-offset.
 */
export function parseOptions(argv, env = {}, localOffsetMinutes = 0) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        'base-url': { type: 'string' },
        'gateway-token': { type: 'string' },
        'operator-token': { type: 'string' },
        plant: { type: 'string' },
        inverter: { type: 'string', multiple: true },
        'skip-register': { type: 'boolean' },
        interval: { type: 'string' },
        rounds: { type: 'string' },
        profile: { type: 'string' },
        'peak-kw': { type: 'string' },
        noise: { type: 'string' },
        'utc-offset': { type: 'string' },
        'write-offset': { type: 'boolean' },
        'duplicate-rate': { type: 'string' },
        'late-rate': { type: 'string' },
        seed: { type: 'string' },
        reset: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        help: { type: 'boolean' },
      },
    }));
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }

  const profile = values.profile ?? 'solar';
  if (!PROFILES.includes(profile)) {
    throw new UsageError(`--profile must be one of ${PROFILES.join(', ')}, not "${profile}".`);
  }

  return {
    help: values.help === true,
    baseUrl: parseBaseUrl(values['base-url'] ?? env.APP_BASE_URL ?? 'http://localhost:8080'),
    gatewayToken: nonEmpty('--gateway-token', values['gateway-token'] ?? env.GATEWAY_TOKEN ?? 'telemetry-gateway-token'),
    operatorToken: nonEmpty('--operator-token', values['operator-token'] ?? env.TENANT_A_TOKEN ?? 'tenant-a-token'),
    plantId: parseId('--plant', values.plant ?? 'P-A'),
    inverters: parseInverters(values.inverter ?? ['SIM-INV-1:SIM-SRC-1']),
    register: values['skip-register'] !== true,
    intervalMs: Math.round(parseNumber('--interval', values.interval ?? '10', { min: 0.01, max: 86_400 }) * 1000),
    rounds: values.rounds === undefined ? null : parseNumber('--rounds', values.rounds, { min: 1, max: 1e9, integer: true }),
    profile,
    peakKw: parseNumber('--peak-kw', values['peak-kw'] ?? '50', { min: 0, max: 1_000_000 }),
    noise: parseNumber('--noise', values.noise ?? '0.05', { min: 0, max: 1 }),
    utcOffsetMinutes: values['utc-offset'] === undefined ? localOffsetMinutes : parseOffset(values['utc-offset']),
    writeOffset: values['write-offset'] === true,
    duplicateRate: parseNumber('--duplicate-rate', values['duplicate-rate'] ?? '0', { min: 0, max: 1 }),
    lateRate: parseNumber('--late-rate', values['late-rate'] ?? '0', { min: 0, max: 1 }),
    seed: values.seed === undefined ? null : parseNumber('--seed', values.seed, { min: 0, max: 2 ** 32 - 1, integer: true }),
    reset: values.reset === true,
    dryRun: values['dry-run'] === true,
  };
}

function parseBaseUrl(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new UsageError(`--base-url is not a URL: "${text}".`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UsageError(`--base-url must use http or https: "${text}".`);
  }
  return text.replace(/\/+$/, '');
}

function nonEmpty(name, text) {
  if (text === '') {
    throw new UsageError(`${name} must not be empty.`);
  }
  return text;
}

function parseId(name, text) {
  if (!ID.test(text)) {
    throw new UsageError(`${name} must be 1 to 64 characters from A-Z a-z 0-9 . _ - : "${text}".`);
  }
  return text;
}

function parseInverters(list) {
  const inverters = list.map((text) => {
    const parts = text.split(':');
    if (parts.length !== 2) {
      throw new UsageError(`--inverter must be <assetId>:<telemetrySourceId>, for example A1:S1: "${text}".`);
    }
    return { assetId: parseId('--inverter asset', parts[0]), sourceId: parseId('--inverter source', parts[1]) };
  });
  for (const key of ['assetId', 'sourceId']) {
    const seen = new Set();
    for (const inverter of inverters) {
      if (seen.has(inverter[key])) {
        throw new UsageError(`--inverter names ${key === 'assetId' ? 'asset' : 'source'} "${inverter[key]}" twice.`);
      }
      seen.add(inverter[key]);
    }
  }
  return inverters;
}

function parseNumber(name, text, { min, max, integer = false }) {
  const value = text.trim() === '' ? Number.NaN : Number(text);
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new UsageError(`${name} must be ${integer ? 'an integer' : 'a number'} from ${min} to ${max}: "${text}".`);
  }
  return value;
}

/** "+08:00" -> 480, "-05:30" -> -330. */
export function parseOffset(text) {
  const match = OFFSET.exec(text);
  if (match === null || Number(match[2]) > 23 || Number(match[3]) > 59) {
    throw new UsageError(`--utc-offset must be written +hh:mm or -hh:mm: "${text}".`);
  }
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === '-' ? -minutes : minutes;
}
