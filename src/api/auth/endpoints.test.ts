import { describe, expect, it } from 'vitest';
import { ENDPOINT_IDENTITY, endpointIdentity, isOpenPath, routeAccess, routedPath } from './index.js';

describe('ENDPOINT_IDENTITY (blueprint §8.1)', () => {
  it('lists exactly the six business endpoints with the identity kind each accepts', () => {
    expect([...ENDPOINT_IDENTITY.entries()]).toEqual([
      ['POST /plants/:plantId/inverters', 'operator'],
      ['GET /inverters/:assetId', 'operator'],
      ['GET /inverters/:assetId/latest', 'operator'],
      ['GET /inverters/:assetId/history', 'operator'],
      ['POST /inverters/:assetId/replace', 'operator'],
      ['POST /telemetry/readings', 'gateway'],
    ]);
  });
});

describe('isOpenPath (§4.5 contract 4: /health and /_test/* need no token)', () => {
  it.each(['/health', '/_test/reset', '/_test/clock', '/_test/faults', '/_test/'])('%s is open', (url) => {
    expect(isOpenPath(url)).toBe(true);
  });

  it.each([
    '/healthz',
    '/health/',
    '/Health',
    '/x/health',
    '/_test',
    '/_testing/reset',
    '/x/_test/reset',
    '/inverters/:assetId',
    '/telemetry/readings',
    '',
    '/',
  ])('%j is not open', (url) => {
    expect(isOpenPath(url)).toBe(false);
  });
});

describe('endpointIdentity (the endpoint a request line the router refused would reach)', () => {
  it.each([
    ['POST', '/plants/P1/inverters', 'operator'],
    ['GET', '/inverters/%ZZ', 'operator'],
    ['GET', '/inverters/x', 'operator'],
    ['GET', '/inverters/%ZZ/latest', 'operator'],
    ['GET', '/inverters/A1/history', 'operator'],
    ['POST', '/inverters/%ZZ/replace', 'operator'],
    ['POST', '/telemetry/readings', 'gateway'],
    ['HEAD', '/inverters/%ZZ', 'operator'],
    ['HEAD', '/inverters/%ZZ/latest', 'operator'],
    ['GET', '/inverters/%ZZ?x=1', 'operator'],
    ['GET', '/inverters/%ZZ/latest?', 'operator'],
    ['POST', '/telemetry/readings?a=b?c', 'gateway'],
  ] as const)('%s %s reaches an endpoint of the %s', (method, url, kind) => {
    expect(endpointIdentity(method, url)).toBe(kind);
  });

  it.each([
    ['POST', '/inverters/%ZZ'],
    ['GET', '/inverters/%ZZ/replace'],
    ['DELETE', '/inverters/%ZZ'],
    ['HEAD', '/inverters/%ZZ/replace'],
    ['GET', '/telemetry/readings'],
    ['GET', '/inverters/'],
    ['GET', '/inverters//latest'],
    ['GET', '/inverters/%ZZ/extra'],
    ['GET', '/inverters/%ZZ/latest/extra'],
    ['GET', '/inverters'],
    ['GET', '/foo/%ZZ'],
    ['GET', '/%ZZ'],
    ['GET', 'inverters/%ZZ'],
    ['GET', '/Inverters/%ZZ'],
    ['GET', '/inverters/%ZZ/latest/'],
    ['POST', '/telemetry/readings/'],
    ['POST', '/telemetry/%ZZ'],
    ['GET', '/health'],
    ['GET', '/_test/%ZZ'],
    ['GET', ''],
    ['GET', '?/inverters/A1'],
  ])('%s %j reaches no endpoint', (method, url) => {
    expect(endpointIdentity(method, url)).toBeUndefined();
  });

  it('matches against the table it is given', () => {
    const table = new Map([['PUT /a/:id', 'gateway' as const]]);
    expect(endpointIdentity('PUT', '/a/%ZZ', table)).toBe('gateway');
    expect(endpointIdentity('GET', '/inverters/%ZZ', table)).toBeUndefined();
  });

  // X-1: every request-target form the router serves names its endpoint too.
  it.each([
    ['GET', '/inverters/%zz/latest#x', 'operator'],
    ['GET', '/inverters/%ZZ#frag?x', 'operator'],
    ['GET', '/inverters/%ZZ?a#b', 'operator'],
    ['GET', '/inverters/%ZZ/history#', 'operator'],
    ['POST', '/telemetry/readings#x', 'gateway'],
    ['GET', 'http://localhost:8184/inverters/%zz', 'operator'],
    ['GET', 'HTTP://localhost/inverters/%zz/history', 'operator'],
    ['GET', 'https://h/inverters/%zz/latest?z', 'operator'],
    ['POST', 'http://localhost:8184/plants/%zz/inverters', 'operator'],
    ['POST', 'http://localhost:8184/inverters/%zz/replace', 'operator'],
    ['HEAD', 'http://localhost:8184/inverters/%zz', 'operator'],
    ['GET', 'http://u:p@h:80/inverters/%zz', 'operator'],
    ['GET', 'http://[::1]/inverters/%zz', 'operator'],
    ['POST', 'http://h/telemetry/readings', 'gateway'],
  ] as const)('%s %s (fragment or absolute form) reaches an endpoint of the %s', (method, url, kind) => {
    expect(endpointIdentity(method, url)).toBe(kind);
  });

  it.each([
    ['GET', 'http://h/inverters/%zz#x'],
    ['GET', 'http://h/inverters/A1#x'],
    ['GET', 'ftp://h/inverters/%zz'],
    ['GET', 'http:///inverters/%zz'],
    ['GET', 'http:/h/inverters/%zz'],
    ['GET', 'http://[::1/inverters/%zz'],
    ['GET', 'http://h:99999/inverters/%zz'],
    ['GET', 'xhttp://h/inverters/%zz'],
    ['GET', 'http://h?/inverters/%zz'],
    ['GET', 'http://h//inverters/%zz'],
    ['GET', '/#/inverters/%zz'],
    ['GET', '#/inverters/%zz'],
  ])('%s %j reaches no endpoint: the router serves no such target', (method, url) => {
    expect(endpointIdentity(method, url)).toBeUndefined();
  });
});

describe('routedPath (the path the router matches a request target by, X-1)', () => {
  it.each([
    ['/inverters/A1', '/inverters/A1'],
    ['/inverters/A1?x#y', '/inverters/A1'],
    ['/inverters/A1#y?x', '/inverters/A1'],
    ['/inverters/A1?', '/inverters/A1'],
    ['/inverters/A1#', '/inverters/A1'],
    ['/', '/'],
    ['/?x', '/'],
    ['/#x', '/'],
    ['http://h/inverters/A1', '/inverters/A1'],
    ['http://localhost/inverters/A1/latest', '/inverters/A1/latest'],
    ['https://h/inverters/A1', '/inverters/A1'],
    ['HtTpS://h/inverters/A1?z', '/inverters/A1'],
    ['http://h:8080/a', '/a'],
    ['http://u:p@h:80/a/b', '/a/b'],
    ['http://h', '/'],
    ['http://h?x', '/'],
    ['http://h?/inverters/A1', '/'],
    ['http://h//a', '//a'],
  ])('%j is routed by %j', (target, path) => {
    expect(routedPath(target)).toBe(path);
  });

  it.each([
    'http://h/inverters/A1#x',
    'http://h#/inverters/A1',
    'http://h?x#y',
    'ftp://h/a',
    'http:///a',
    'http://?a',
    'http:/h/a',
    'xhttp://h/a',
    ' http://h/a',
    'http://[::1/a',
    'http://h:99999/a',
    'inverters/A1',
    '?/a',
    '#/a',
    '*',
    '',
  ])('%j is routed by no path', (target) => {
    expect(routedPath(target)).toBeUndefined();
  });
});

describe('routeAccess', () => {
  describe('a business endpoint of §8.1 takes its kind from the table', () => {
    it.each([...ENDPOINT_IDENTITY.entries()])('%s needs the %s', (key, kind) => {
      const [method = '', url = ''] = key.split(' ');
      expect(routeAccess(method, url, undefined)).toBe(kind);
      expect(routeAccess(method, url, kind)).toBe(kind);
    });

    it('gates HEAD like GET on the same path', () => {
      expect(routeAccess('HEAD', '/inverters/:assetId', undefined)).toBe('operator');
      expect(routeAccess('HEAD', '/inverters/:assetId/latest', undefined)).toBe('operator');
      expect(routeAccess('HEAD', '/inverters/:assetId/history', undefined)).toBe('operator');
    });

    it('does not take a kind from another method on the same path', () => {
      expect(() => routeAccess('GET', '/telemetry/readings', undefined)).toThrow(
        'Route GET /telemetry/readings declares no identity kind',
      );
      expect(() => routeAccess('HEAD', '/telemetry/readings', undefined)).toThrow(
        'Route HEAD /telemetry/readings declares no identity kind',
      );
      expect(() => routeAccess('PUT', '/inverters/:assetId', undefined)).toThrow(
        'Route PUT /inverters/:assetId declares no identity kind',
      );
    });

    it.each([
      ['POST', '/telemetry/readings', 'operator', 'gateway'],
      ['POST', '/inverters/:assetId/replace', 'gateway', 'operator'],
      ['HEAD', '/inverters/:assetId', 'gateway', 'operator'],
    ] as const)('refuses %s %s declared for the %s against the table', (method, url, declared, listed) => {
      expect(() => routeAccess(method, url, declared)).toThrow(
        `Route ${method} ${url} declares the ${declared}, but blueprint §8.1 gives it to the ${listed}.`,
      );
    });
  });

  describe('an open path', () => {
    it.each([
      ['GET', '/health'],
      ['HEAD', '/health'],
      ['POST', '/_test/reset'],
      ['PUT', '/_test/clock'],
      ['POST', '/_test/faults'],
    ])('%s %s is open', (method, url) => {
      expect(routeAccess(method, url, undefined)).toBe('open');
    });

    it.each(['operator', 'gateway'] as const)('refuses /health declared for the %s', (declared) => {
      expect(() => routeAccess('GET', '/health', declared)).toThrow(
        `Route GET /health is open and must not declare an identity kind (${declared}).`,
      );
    });
  });

  describe('a route that serves several methods', () => {
    it('needs the one access all its methods share', () => {
      expect(routeAccess(['GET', 'HEAD'], '/inverters/:assetId', undefined)).toBe('operator');
      expect(routeAccess(['GET', 'HEAD'], '/health', undefined)).toBe('open');
      expect(routeAccess(['GET'], '/telemetry/readings', 'gateway')).toBe('gateway');
    });

    it('refuses methods that need different access', () => {
      const mixed = new Map([
        ['GET /mixed', 'operator'],
        ['POST /mixed', 'gateway'],
      ] as const);
      expect(routeAccess('GET', '/mixed', undefined, mixed)).toBe('operator');
      expect(routeAccess('POST', '/mixed', undefined, mixed)).toBe('gateway');
      expect(() => routeAccess(['GET', 'POST'], '/mixed', undefined, mixed)).toThrow(
        'Route GET,POST /mixed must need exactly one kind of access.',
      );
      expect(() => routeAccess(['GET', 'POST'], '/mixed', undefined)).toThrow(
        'Route GET /mixed declares no identity kind',
      );
    });

    it('refuses a route with no method', () => {
      expect(() => routeAccess([], '/health', undefined)).toThrow(
        'Route  /health must need exactly one kind of access.',
      );
    });

    it('applies every check to every method', () => {
      expect(() => routeAccess(['POST', 'GET'], '/telemetry/readings', undefined)).toThrow(
        'Route GET /telemetry/readings declares no identity kind',
      );
    });
  });

  describe('any other route (fail closed)', () => {
    it.each(['operator', 'gateway'] as const)('needs the kind it declares: %s', (declared) => {
      expect(routeAccess('POST', '/probe', declared)).toBe(declared);
      expect(routeAccess('HEAD', '/probe', declared)).toBe(declared);
    });

    it('refuses a route that declares no identity kind', () => {
      expect(() => routeAccess('GET', '/inverters', undefined)).toThrow(
        'Route GET /inverters declares no identity kind; every endpoint except /health and /_test/* needs one (§4.5 contract 4).',
      );
    });
  });
});
