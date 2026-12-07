import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { UsageError, parseOffset, parseOptions } from './options.mjs';

describe('parseOptions', () => {
  it('uses the local-mode defaults of blueprint §9.3', () => {
    const options = parseOptions([], {}, 480);
    assert.equal(options.baseUrl, 'http://localhost:8080');
    assert.equal(options.gatewayToken, 'telemetry-gateway-token');
    assert.equal(options.operatorToken, 'tenant-a-token');
    assert.equal(options.plantId, 'P-A');
    assert.deepEqual(options.inverters, [{ assetId: 'SIM-INV-1', sourceId: 'SIM-SRC-1' }]);
    assert.equal(options.register, true);
    assert.equal(options.intervalMs, 10_000);
    assert.equal(options.rounds, null);
    assert.equal(options.profile, 'solar');
    assert.equal(options.peakKw, 50);
    assert.equal(options.noise, 0.05);
    assert.equal(options.utcOffsetMinutes, 480);
    assert.equal(options.writeOffset, false);
    assert.equal(options.duplicateRate, 0);
    assert.equal(options.lateRate, 0);
    assert.equal(options.seed, null);
    assert.equal(options.reset, false);
    assert.equal(options.dryRun, false);
    assert.equal(options.help, false);
  });

  it('takes the target and tokens from the environment, and flags over the environment', () => {
    const env = { APP_BASE_URL: 'http://app:8080/', GATEWAY_TOKEN: 'gw', TENANT_A_TOKEN: 'op' };
    const fromEnv = parseOptions([], env);
    assert.equal(fromEnv.baseUrl, 'http://app:8080');
    assert.equal(fromEnv.gatewayToken, 'gw');
    assert.equal(fromEnv.operatorToken, 'op');
    const fromFlags = parseOptions(['--base-url', 'http://x:1', '--gateway-token', 'g2', '--operator-token', 'tenant-b-token'], env);
    assert.equal(fromFlags.baseUrl, 'http://x:1');
    assert.equal(fromFlags.gatewayToken, 'g2');
    assert.equal(fromFlags.operatorToken, 'tenant-b-token');
  });

  it('reads every option', () => {
    const options = parseOptions([
      '--plant', 'P-B',
      '--inverter', 'A1:S1',
      '--inverter', 'A2:S2',
      '--skip-register',
      '--interval', '0.5',
      '--rounds', '3',
      '--profile', 'flat',
      '--peak-kw', '12.5',
      '--noise', '0',
      '--utc-offset=-05:30',
      '--write-offset',
      '--duplicate-rate', '0.2',
      '--late-rate', '1',
      '--seed', '42',
      '--reset',
      '--dry-run',
    ]);
    assert.equal(options.plantId, 'P-B');
    assert.deepEqual(options.inverters, [
      { assetId: 'A1', sourceId: 'S1' },
      { assetId: 'A2', sourceId: 'S2' },
    ]);
    assert.equal(options.register, false);
    assert.equal(options.intervalMs, 500);
    assert.equal(options.rounds, 3);
    assert.equal(options.profile, 'flat');
    assert.equal(options.peakKw, 12.5);
    assert.equal(options.noise, 0);
    assert.equal(options.utcOffsetMinutes, -330);
    assert.equal(options.writeOffset, true);
    assert.equal(options.duplicateRate, 0.2);
    assert.equal(options.lateRate, 1);
    assert.equal(options.seed, 42);
    assert.equal(options.reset, true);
    assert.equal(options.dryRun, true);
  });

  it('accepts --help', () => {
    assert.equal(parseOptions(['--help']).help, true);
  });

  const bad = [
    [['--unknown']],
    [['extra-positional']],
    [['--profile', 'wind']],
    [['--base-url', 'not a url']],
    [['--base-url', 'ftp://host']],
    [['--gateway-token', '']],
    [['--plant', 'bad plant']],
    [['--plant', 'x'.repeat(65)]],
    [['--inverter', 'A1']],
    [['--inverter', 'A1:S1:X']],
    [['--inverter', 'A 1:S1']],
    [['--inverter', 'A1:S1', '--inverter', 'A1:S2']],
    [['--inverter', 'A1:S1', '--inverter', 'A2:S1']],
    [['--interval', '0']],
    [['--interval', '']],
    [['--interval', 'ten']],
    [['--rounds', '0']],
    [['--rounds', '1.5']],
    [['--peak-kw', '-1']],
    [['--noise', '1.5']],
    [['--duplicate-rate', '2']],
    [['--late-rate', '-0.1']],
    [['--seed', '-1']],
    [['--utc-offset', '+0800']],
  ];
  for (const [argv] of bad) {
    it(`refuses ${argv.join(' ')}`, () => {
      assert.throws(() => parseOptions(argv), UsageError);
    });
  }
});

describe('parseOffset', () => {
  it('reads +hh:mm and -hh:mm', () => {
    assert.equal(parseOffset('+08:00'), 480);
    assert.equal(parseOffset('-05:30'), -330);
    assert.equal(parseOffset('+00:00'), 0);
    assert.equal(parseOffset('+23:59'), 1439);
  });

  it('refuses other forms and out-of-range fields', () => {
    for (const text of ['+08', '+0800', '08:00', '+24:00', '+08:60', 'Z']) {
      assert.throws(() => parseOffset(text), UsageError, text);
    }
  });
});
