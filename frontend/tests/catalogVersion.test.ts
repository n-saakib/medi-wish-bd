import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
// React `cache()` memoizes per server request only inside a React Server Components render. This stand-in memoizes
// until `nextRequest()` clears it, so one test "request" shares results exactly as one document request does.
const requestCaches = vi.hoisted(() => [] as Map<string, unknown>[]);
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  cache: <A extends unknown[], R>(fn: (...args: A) => R) => {
    const memo = new Map<string, R>();
    requestCaches.push(memo);
    return (...args: A): R => {
      const key = JSON.stringify(args);
      if (!memo.has(key)) memo.set(key, fn(...args));
      return memo.get(key)!;
    };
  },
}));

import { catalogVersionUnavailableWarning } from '../src/storefront/catalogVersion';

// `catalogVersion.ts` keeps its WARN state in a module-level flag, so each test loads fresh module instances, as a
// freshly started server would; the loaders import the same fresh instance.
let loadCatalogKey: typeof import('../src/storefront/catalogVersion').loadCatalogKey;
let categoriesOrNull: typeof import('../src/storefront/loaders').categoriesOrNull;
let discountedProductsOrNull: typeof import('../src/storefront/loaders').discountedProductsOrNull;
let mostSoldProductsOrNull: typeof import('../src/storefront/loaders').mostSoldProductsOrNull;
let loadProduct: typeof import('../src/storefront/loaders').loadProduct;

const generation = '7c0e6a52-3f0b-4d55-9a51-1b2f0c3d4e5f';
const productId = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01';
const versionBody = { generation, version: '42', businessDate: '2026-12-04' };
const product = {
  id: productId, name: 'Paracetin 500', brandName: null, genericName: null, dosageForm: null, manufacturer: null,
  saleUnit: 'Strip of 10 tablets', description: null, requireValidation: false, category: null, images: [],
  price: { sellingPrice: '12.00', mrp: null, price: '12.00', saving: '0.00', discount: null },
};

type VersionAnswer = 'ok' | 'fail' | 'not-found' | 'hang';
let versionAnswer: VersionAnswer = 'ok';
const fetchMock = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>(async (url, init) => {
  if (url.pathname === '/api/catalog/version') {
    if (versionAnswer === 'ok') return Response.json(versionBody);
    if (versionAnswer === 'not-found') return Response.json({ code: 'NOT_FOUND', message: 'x' }, { status: 404 });
    if (versionAnswer === 'hang') {
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
      });
    }
    throw new TypeError('offline');
  }
  if (url.pathname === '/api/categories') return Response.json({ categories: [] });
  if (url.pathname === '/api/discounted-products') return Response.json({ items: [] });
  if (url.pathname === '/api/most-sold-products') return Response.json({ items: [] });
  return Response.json(product);
});
const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
afterAll(() => warn.mockRestore());

function nextRequest() {
  for (const memo of requestCaches) memo.clear();
}
const versionReads = () => fetchMock.mock.calls.filter(([url]) => url.pathname === '/api/catalog/version').length;

beforeEach(async () => {
  vi.resetModules();
  requestCaches.length = 0;
  ({ loadCatalogKey } = await import('../src/storefront/catalogVersion'));
  ({ categoriesOrNull, discountedProductsOrNull, mostSoldProductsOrNull, loadProduct } = await import('../src/storefront/loaders'));
  vi.stubGlobal('fetch', fetchMock);
  nextRequest();
  fetchMock.mockClear();
  warn.mockClear();
  versionAnswer = 'ok';
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('loadCatalogKey', () => {
  it('builds the key from the version response', async () => {
    await expect(loadCatalogKey()).resolves.toBe(`${generation}.42.2026-12-04`);
  });

  it('shares one version read across metadata, layout, page, offers and Most Sold in one document request', async () => {
    // generateMetadata and the page both load the Product; the layout loads categories; the homepage loads offers and Most Sold.
    await Promise.all([loadProduct(productId), categoriesOrNull(), loadProduct(productId), discountedProductsOrNull(),
      mostSoldProductsOrNull()]);
    expect(versionReads()).toBe(1);
    const keyed = fetchMock.mock.calls.filter(([url]) => url.pathname !== '/api/catalog/version');
    expect(keyed.length).toBe(4);
    for (const [url] of keyed) expect(url.searchParams.get('cv')).toBe(`${generation}.42.2026-12-04`);
  });

  it('reads the version once per request, so a second (prefetch) request adds one read', async () => {
    await loadProduct(productId);
    nextRequest();
    await loadProduct(productId);
    expect(versionReads()).toBe(2);
  });

  it.each<VersionAnswer>(['fail', 'not-found'])('serves uncached reads without cv when the version read gives %s', async (answer) => {
    versionAnswer = answer;
    await expect(loadCatalogKey()).resolves.toBeUndefined();
    await loadProduct(productId);
    const [[url, init]] = fetchMock.mock.calls.filter(([url]) => url.pathname.startsWith('/api/products/'));
    expect(url.searchParams.has('cv')).toBe(false);
    expect(init).toMatchObject({ cache: 'no-store' });
  });

  it('logs exactly one WARN for the first failure after start, by itself', async () => {
    versionAnswer = 'fail';
    await expect(loadCatalogKey()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(catalogVersionUnavailableWarning);
  });

  it('returns no key and logs the WARN when the version read times out after 2 s', async () => {
    vi.useFakeTimers();
    versionAnswer = 'hang';
    let key: string | undefined | 'pending' = 'pending';
    void loadCatalogKey().then((value) => { key = value; });
    await vi.advanceTimersByTimeAsync(1_999);
    expect(key).toBe('pending');
    expect(warn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(key).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(catalogVersionUnavailableWarning);
  });

  it('logs one WARN per available-to-unavailable transition, with no URL, key or id', async () => {
    versionAnswer = 'ok';
    await loadCatalogKey();
    versionAnswer = 'fail';
    for (let request = 0; request < 2; request += 1) {
      nextRequest();
      await loadCatalogKey();
    }
    expect(warn).toHaveBeenCalledTimes(1);
    nextRequest();
    versionAnswer = 'ok';
    await loadCatalogKey();
    expect(warn).toHaveBeenCalledTimes(1);
    versionAnswer = 'not-found';
    nextRequest();
    await loadCatalogKey();
    expect(warn).toHaveBeenCalledTimes(2);
    for (const call of warn.mock.calls) expect(call).toEqual([catalogVersionUnavailableWarning]);
    expect(catalogVersionUnavailableWarning).toBe('catalog version unavailable; serving uncached');
  });
});
