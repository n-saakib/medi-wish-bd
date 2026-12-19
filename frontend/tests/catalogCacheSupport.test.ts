import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adapterRequestId, bumpCatalogVersion, classifyApiPath, isPrivateCacheControl, parseCv, startCatalogAdapter, summarize,
  versionPath, type CatalogAdapter,
} from './browser/catalogCacheSupport';
import { testSchemaVariable } from './browser/testApi';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const uuid = '0f1e2d3c-4b5a-4687-9a0b-1c2d3e4f5a6b';
const generation = '7c0e6a52-3f0b-4d55-9a51-1b2f0c3d4e5f';

describe('isPrivateCacheControl', () => {
  it('accepts no-store and the Next dynamic header, case-insensitively', () => {
    expect(isPrivateCacheControl('no-store')).toBe(true);
    expect(isPrivateCacheControl('private, no-cache, no-store, max-age=0, must-revalidate')).toBe(true);
    expect(isPrivateCacheControl('NO-STORE')).toBe(true);
  });

  it('rejects shareable values, null and an empty value', () => {
    expect(isPrivateCacheControl('public, max-age=60')).toBe(false);
    expect(isPrivateCacheControl('no-store, public')).toBe(false);
    expect(isPrivateCacheControl('private, s-maxage=10')).toBe(false);
    expect(isPrivateCacheControl('no-store, immutable')).toBe(false);
    expect(isPrivateCacheControl('no-cache')).toBe(false);
    expect(isPrivateCacheControl(null)).toBe(false);
    expect(isPrivateCacheControl('')).toBe(false);
  });
});

describe('classifyApiPath', () => {
  it('names each kind once', () => {
    expect(classifyApiPath(versionPath)).toBe('version');
    expect(classifyApiPath('/api/categories')).toBe('categories');
    expect(classifyApiPath(`/api/categories/${uuid}/products`)).toBe('categoryPage');
    expect(classifyApiPath(`/api/products/${uuid}`)).toBe('product');
    expect(classifyApiPath('/api/discounted-products')).toBe('offers');
    expect(classifyApiPath('/api/most-sold-products')).toBe('mostSold');
    expect(classifyApiPath('/api/most-sold-products/x')).toBe('other');
    expect(classifyApiPath('/api/staff/most-sold')).toBe('other');
    expect(classifyApiPath(`/api/products/${uuid}/price`)).toBe('price');
    expect(classifyApiPath('/api/products/search')).toBe('search');
    expect(classifyApiPath(`/api/public/product-images/${uuid}.png`)).toBe('image');
    expect(classifyApiPath('/api/user/me')).toBe('other');
  });

  it('keeps search apart from a Product and treats an upper-case id as other', () => {
    expect(classifyApiPath('/api/products/search')).not.toBe('product');
    expect(classifyApiPath(`/api/products/${uuid.toUpperCase()}`)).toBe('other');
  });
});

describe('parseCv', () => {
  it('reads a valid key', () => {
    expect(parseCv(`?page=0&cv=${generation}.42.2026-12-04`))
      .toEqual({ generation, version: '42', businessDate: '2026-12-04' });
  });

  it('returns null for a missing, two-part, too long or padded key', () => {
    expect(parseCv('?page=0')).toBeNull();
    expect(parseCv('?cv=42.2026-12-04')).toBeNull();
    expect(parseCv(`?cv=${generation}.${'1'.repeat(20)}.2026-12-04`)).toBeNull();
    expect(parseCv(`?cv=${generation}.42.2026-12-04x`)).toBeNull();
  });
});

describe('summarize', () => {
  it('reports one sample, lower medians and the max of unsorted input', () => {
    expect(summarize([7])).toEqual({ p50: 7, max: 7, n: 1 });
    expect(summarize([3, 1, 2])).toEqual({ p50: 2, max: 3, n: 3 });
    expect(summarize([40, 10, 30, 20])).toEqual({ p50: 20, max: 40, n: 4 });
  });

  it('throws on no samples', () => {
    expect(() => summarize([])).toThrow();
  });
});

describe('bumpCatalogVersion', () => {
  const psql = vi.mocked(execFileSync);
  const sqlSent = () => psql.mock.calls.map(([, , options]) => String((options as { input: string }).input));
  const schema = 'mw_browser_0123456789ab';

  beforeEach(() => {
    psql.mockReset();
    vi.stubEnv(testSchemaVariable, schema);
    vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
    vi.stubEnv('TEST_DB_PORT', '55433');
  });

  afterEach(() => vi.unstubAllEnvs());

  function answers(table: 't' | 'f', updated: string) {
    psql.mockImplementation((_file, _args, options) =>
      (String((options as { input: string }).input).includes('to_regclass') ? table : updated) as never);
  }

  it('does nothing before the table exists', () => {
    answers('f', '');
    expect(bumpCatalogVersion()).toBe(false);
    expect(sqlSent().some((sql) => sql.includes('UPDATE'))).toBe(false);
  });

  it('bumps the single row of this run', () => {
    answers('t', '8');
    expect(bumpCatalogVersion()).toBe(true);
    const update = sqlSent().find((sql) => sql.includes('UPDATE'));
    expect(update).toContain(`UPDATE ${schema}.catalog_version SET version = version + 1`);
    expect(update).toContain('WHERE id = 1');
  });

  it('throws when no row was bumped', () => {
    answers('t', '');
    expect(() => bumpCatalogVersion()).toThrow(/updated 0 rows/);
  });

  it('throws when more than one row was bumped', () => {
    answers('t', ['8', '9'].join('\n'));
    expect(() => bumpCatalogVersion()).toThrow(/updated 2 rows/);
  });
});

describe('startCatalogAdapter', () => {
  type Received = { method: string; url: string; headers: IncomingHttpHeaders };
  let stub: Server;
  let upstream: string;
  let received: Received[];
  let adapter: CatalogAdapter | undefined;
  const productPath = `/api/products/${uuid}`;
  const failPath = '/api/categories';
  const versionBody = { generation, version: '42', businessDate: '2026-12-04' };

  beforeEach(async () => {
    received = [];
    stub = createServer((request, response) => {
      received.push({ method: request.method ?? '', url: request.url ?? '', headers: request.headers });
      if (request.url === failPath) {
        request.socket.destroy();
        return;
      }
      const body = request.url?.startsWith(versionPath) ? versionBody : { id: uuid };
      response.writeHead(200, { 'Content-Type': 'application/json', 'X-Request-ID': 'upstream-id',
        'Cache-Control': 'no-store', 'X-Other': 'dropped' });
      response.end(JSON.stringify(body));
    });
    stub.listen(0, '127.0.0.1');
    await once(stub, 'listening');
    const address = stub.address();
    if (!address || typeof address === 'string') throw new Error('no stub port');
    upstream = `http://127.0.0.1:${address.port}`;
    adapter = await startCatalogAdapter({ upstream, slowMs: 500 });
  });

  afterEach(async () => {
    await adapter?.close();
    adapter = undefined;
    stub.closeAllConnections();
    await new Promise<void>((resolve) => stub.close(() => resolve()));
  });

  const call = (path: string, init: RequestInit = {}) => fetch(adapter!.origin + path, init);

  it('forwards a GET with only Accept, returns three headers and records header presence only', async () => {
    const response = await call(`${productPath}?cv=${generation}.42.2026-12-04`, {
      headers: { Accept: 'application/json', Authorization: 'Bearer secret', Cookie: 'a=b' },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: uuid });
    expect(response.headers.get('x-request-id')).toBe('upstream-id');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('x-other')).toBeNull();
    expect(received[0]).toMatchObject({ method: 'GET', url: `${productPath}?cv=${generation}.42.2026-12-04` });
    expect(received[0].headers.accept).toBe('application/json');
    expect(received[0].headers.authorization).toBeUndefined();
    expect(received[0].headers.cookie).toBeUndefined();
    expect(adapter!.seen()).toEqual([{ method: 'GET', kind: 'product', path: productPath, authorization: true, cookie: true,
      cvPresent: true,
      cv: { generation, version: '42', businessDate: '2026-12-04' } }]);
    expect(JSON.stringify(adapter!.seen())).not.toContain('secret');
    expect(adapter!.reads('product')).toBe(1);
    adapter!.reset();
    expect(adapter!.seen()).toEqual([]);
  });

  it('records a malformed cv as present but unparsed', async () => {
    expect((await call(`${productPath}?cv=evil`)).status).toBe(200);
    expect(adapter!.seen()[0]).toMatchObject({ kind: 'product', cv: null, cvPresent: true });
  });

  it('destroys the client socket when the upstream fails', async () => {
    await expect(call(failPath)).rejects.toThrow();
    expect(adapter!.reads('categories')).toBe(1);
  });

  it('a mode switched while a request waits does not change that request', async () => {
    // Wide margins (1 000 ms delay vs a 600 ms bound) so a loaded Windows host does not flake.
    adapter!.versionDelay(1_000);
    adapter!.mode('version-slow');
    const slow = call(versionPath);
    await vi.waitFor(() => expect(adapter!.reads('version')).toBe(1));
    adapter!.mode('date-shift');
    expect(await (await slow).json(), 'the captured version-slow mode forwards unchanged').toEqual(versionBody);
    adapter!.mode('version-slow');
    adapter!.versionDelay(0);
    const started = performance.now();
    expect((await call(versionPath)).status).toBe(200);
    expect(performance.now() - started, 'a new delay applies to the next request').toBeLessThan(600);
  });

  it('close() stops a delayed version read before it forwards', async () => {
    adapter!.versionDelay(300);
    adapter!.mode('version-slow');
    const slow = call(versionPath).catch((error: unknown) => error);
    await vi.waitFor(() => expect(adapter!.reads('version')).toBe(1));
    await adapter!.close();
    adapter = undefined;
    expect(await slow).toBeInstanceOf(Error);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(received, 'nothing reached the upstream after teardown').toHaveLength(0);
  });

  it('a delayed version read whose client disconnected is not forwarded', async () => {
    adapter!.versionDelay(300);
    adapter!.mode('version-slow');
    const abort = new AbortController();
    const slow = call(versionPath, { signal: abort.signal }).catch((error: unknown) => error);
    await vi.waitFor(() => expect(adapter!.reads('version')).toBe(1));
    abort.abort();
    expect(await slow).toBeInstanceOf(Error);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(received, 'the abandoned read never reached the upstream').toHaveLength(0);
  });

  it('version-500 answers the envelope with its request id; other paths pass', async () => {
    adapter!.mode('version-500');
    const response = await call(versionPath);
    expect(response.status).toBe(500);
    expect(response.headers.get('x-request-id')).toBe(adapterRequestId);
    expect(await response.json()).toEqual({ code: 'INTERNAL_ERROR', message: 'x', requestId: adapterRequestId });
    expect((await call(productPath)).status).toBe(200);
    expect(adapter!.reads('version')).toBe(1);
  });

  it('version-malformed answers a 200 with a wrong body', async () => {
    adapter!.mode('version-malformed');
    const response = await call(versionPath);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ version: 'x' });
    expect(received).toHaveLength(0);
  });

  it('version-down drops the version connection only', async () => {
    adapter!.mode('version-down');
    await expect(call(versionPath)).rejects.toThrow();
    expect((await call(productPath)).status).toBe(200);
  });

  it('version-slow delays only the version answer', async () => {
    // Wide margins (1 000 ms delay vs a 600 ms bound) so a loaded Windows host does not flake.
    adapter!.versionDelay(1_000);
    adapter!.mode('version-slow');
    let started = performance.now();
    expect((await call(versionPath)).status).toBe(200);
    expect(performance.now() - started).toBeGreaterThanOrEqual(990);
    started = performance.now();
    expect((await call(productPath)).status).toBe(200);
    expect(performance.now() - started).toBeLessThan(600);
  });

  it('date-shift moves only the business date forward one day', async () => {
    adapter!.mode('date-shift');
    expect(await (await call(versionPath)).json()).toEqual({ ...versionBody, businessDate: '2026-12-05' });
    expect(await (await call(productPath)).json()).toEqual({ id: uuid });
  });

  it('product-malformed answers not json for a Product and leaves the version read alone', async () => {
    adapter!.mode('product-malformed');
    const product = await call(productPath);
    expect(product.status).toBe(200);
    expect(product.headers.get('cache-control')).toBe('no-store');
    expect(await product.text()).toBe('not json');
    expect(await (await call(versionPath)).json()).toEqual(versionBody);
  });

  it('down fails every path but still records it', async () => {
    adapter!.mode('down');
    await expect(call(versionPath)).rejects.toThrow();
    await expect(call(productPath)).rejects.toThrow();
    expect(adapter!.seen().map((entry) => entry.kind)).toEqual(['version', 'product']);
    expect(received).toHaveLength(0);
  });
});
