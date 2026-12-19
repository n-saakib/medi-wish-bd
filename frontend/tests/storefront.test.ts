import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { ApiError, apiRequest, type ApiFetch } from '../src/lib/api';
import { searchProducts } from '../src/lib/productSearch';
import {
  assertPublicCatalogRead,
  catalogVersionTimeoutMs,
  createStorefrontClient,
  projectCatalogKey,
  projectPublicCategories,
  projectPublicCategoryPage,
  projectPublicDiscountedProducts,
  projectPublicMostSoldProducts,
  projectPublicProduct,
  publicCatalogMaxJsonBytes,
  serverApiBaseUrl,
} from '../src/lib/storefront';

const categoryId = '5f0e1b7a-9a7d-4f0f-8c33-2a7f6c9d2b02';
const productId = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01';
const imageId = '2e7a9c11-5b3d-4f8e-a0c2-9d8e7f6a5b01';
const category = { id: categoryId, name: 'Fever & pain' };
const price = {
  sellingPrice: '12.00', mrp: '12.00', price: '10.80', saving: '1.20',
  discount: { targetType: 'CATEGORY', kind: 'PERCENTAGE', value: '10' },
};
const card = {
  id: productId,
  name: 'Paracetin 500',
  genericName: 'Paracetamol 500 mg',
  saleUnit: 'Strip of 10 tablets',
  image: { url: `/api/public/product-images/${imageId}.jpg`, altText: null, width: 800, height: 800 },
  price,
};
const categoryPage = { category, items: [card], page: 0, size: 24, totalItems: 25 };
const productDetails = {
  id: productId,
  name: 'Amoxil-D 500',
  brandName: 'Amoxil-D',
  genericName: 'Amoxicillin 500 mg',
  dosageForm: 'Capsule',
  manufacturer: 'Meghna Labs',
  saleUnit: 'Strip of 10 capsules',
  description: 'A penicillin antibiotic for bacterial infections.\nIt does not work for colds or flu.',
  requireValidation: true,
  category: { id: '0b9c2f2e-4a51-4d1e-9a65-3f1e2d7c1a01', name: 'Antibiotics' },
  images: [
    { url: `/api/public/product-images/${imageId}.jpg`, altText: 'Front of the box', width: 800, height: 800 },
    { url: '/api/public/product-images/4c5d6e7f-8091-4a2b-9c3d-4e5f6a7b8c02.png', altText: null, width: 600, height: 600 },
  ],
  price: { sellingPrice: '150.00', mrp: '160.00', price: '135.00', saving: '15.00', discount: { targetType: 'CATEGORY', kind: 'PERCENTAGE', value: '10' } },
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('public catalog projections', () => {
  it('projects each accepted API example into public fields only', () => {
    expect(projectPublicCategories({ categories: [category] })).toEqual([category]);
    expect(projectPublicCategoryPage(categoryPage)).toEqual(categoryPage);
    expect(projectPublicProduct(productDetails)).toEqual(productDetails);
  });

  it('drops staff and unknown fields at every response boundary', () => {
    expect(projectPublicCategories({ categories: [{ ...category, active: true, version: 3, actor: 'staff' }] }))
      .toEqual([category]);
    expect(projectPublicCategoryPage({
      ...categoryPage,
      updatedBy: 'staff',
      category: { ...category, active: true, version: 3 },
      items: [{ ...card, status: 'ACTIVE', active: true, version: 4, updatedBy: 'staff' }],
    })).toEqual(categoryPage);
    expect(projectPublicProduct({ ...productDetails, status: 'ACTIVE', active: true, version: 4, updatedBy: 'staff' }))
      .toEqual(productDetails);
  });

  it.each([
    ['non-UUID id', { items: [{ ...card, id: 'not-a-uuid' }] }],
    ['money without two decimal places', { items: [{ ...card, price: { ...price, price: '10.8' } }] }],
    ['unexpected page size', { size: 20 }],
    ['more than 24 cards', { items: Array.from({ length: 25 }, () => card) }],
    ['total below the returned count', { totalItems: 0 }],
    ['zero percentage discount', { items: [{ ...card, price: { ...price, discount: { ...price.discount, value: '0' } } }] }],
    ['untrusted image origin', { items: [{ ...card, image: { ...card.image, url: 'https://evil.example/x.jpg' } }] }],
    ['unsupported public image extension', { items: [{ ...card, image: { ...card.image, url: '/api/public/product-images/x.gif' } }] }],
    ['uppercase category id', { category: { ...category, id: categoryId.toUpperCase() } }],
  ])('rejects a malformed category page: %s', (_name, change) => {
    expect(projectPublicCategoryPage({ ...categoryPage, ...change })).toBeUndefined();
  });

  it('rejects details with more than eight images or an oversized description', () => {
    expect(projectPublicProduct({ ...productDetails, images: Array.from({ length: 9 }, () => productDetails.images[0]) }))
      .toBeUndefined();
    expect(projectPublicProduct({ ...productDetails, description: 'x'.repeat(4001) })).toBeUndefined();
  });

  it('rejects malformed public image metadata using the inherited image limits', () => {
    expect(projectPublicProduct({ ...productDetails, images: [{ ...productDetails.images[0], altText: '' }] })).toBeUndefined();
    expect(projectPublicProduct({ ...productDetails, images: [{ ...productDetails.images[0], altText: 'Front\nlabel' }] })).toBeUndefined();
    expect(projectPublicProduct({ ...productDetails, images: [{ ...productDetails.images[0], width: 4097 }] })).toBeUndefined();
  });
});

describe('public catalog client', () => {
  it('maps only the correlated NOT_FOUND response to null for all three reads', async () => {
    const fetcher: ApiFetch = async () => Response.json(
      { code: 'NOT_FOUND', message: 'bounded', requestId: productId },
      { status: 404, headers: { 'X-Request-ID': productId } },
    );
    const client = createStorefrontClient({ baseUrl: 'https://api.example.test', fetch: fetcher });
    await expect(client.categories()).resolves.toBeNull();
    await expect(client.categoryPage(categoryId, 0)).resolves.toBeNull();
    await expect(client.product(productId)).resolves.toBeNull();
  });

  it('throws bounded API errors for other 404 codes and server failures', async () => {
    for (const status of [404, 500, 503]) {
      const code = status === 404 ? 'ACCESS_DENIED' : 'REQUEST_FAILED';
      const client = createStorefrontClient({
        baseUrl: 'https://api.example.test',
        fetch: async () => Response.json({ code, message: 'not surfaced' }, { status }),
      });
      await expect(client.categories()).rejects.toMatchObject({ name: 'ApiError', status, code });
    }
  });

  it('does not turn an uncorrelated not-found error into a page 404', async () => {
    const client = createStorefrontClient({
      baseUrl: 'https://api.example.test',
      fetch: async () => Response.json(
        { code: 'NOT_FOUND', message: 'bounded', requestId: productId },
        { status: 404, headers: { 'X-Request-ID': '2e7a9c11-5b3d-4f8e-a0c2-9d8e7f6a5b01' } },
      ),
    });
    await expect(client.product(productId)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('turns network and abort errors into ApiError instead of not-found', async () => {
    for (const reason of [new TypeError('offline'), new DOMException('aborted', 'AbortError')]) {
      const client = createStorefrontClient({ baseUrl: 'https://api.example.test', fetch: async () => { throw reason; } });
      await expect(client.categories()).rejects.toBeInstanceOf(ApiError);
      await expect(client.categories()).rejects.toMatchObject({ status: 0 });
    }
  });

  it('requests the selected zero-based category page without cookies or credentials', async () => {
    let requestUrl: URL | undefined;
    let requestInit: RequestInit | undefined;
    const client = createStorefrontClient({
      baseUrl: 'https://api.example.test',
      fetch: async (url, init) => {
        requestUrl = url;
        requestInit = init;
        return Response.json({ ...categoryPage, page: 1 });
      },
    });
    await client.categoryPage(categoryId, 1);
    expect(requestUrl?.toString()).toBe(`https://api.example.test/api/categories/${categoryId}/products?page=1`);
    expect(requestInit).toMatchObject({ method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error' });
    expect(new Headers(requestInit?.headers).has('Authorization')).toBe(false);
    expect(new Headers(requestInit?.headers).has('Cookie')).toBe(false);
  });

  it('rejects a category page whose projected category does not match the requested ID', async () => {
    const client = createStorefrontClient({
      baseUrl: 'https://api.example.test',
      fetch: async () => Response.json({ ...categoryPage, category: { ...category, id: productId } }),
    });
    await expect(client.categoryPage(categoryId, 0)).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
  });

  it('rejects Product details whose projected ID does not match the requested ID', async () => {
    const client = createStorefrontClient({
      baseUrl: 'https://api.example.test',
      fetch: async () => Response.json({ ...productDetails, id: categoryId }),
    });
    await expect(client.product(productId)).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
  });

  it('rejects a body one byte over the public JSON limit', async () => {
    const oversized = new Response(new Uint8Array(publicCatalogMaxJsonBytes + 1), { status: 200 });
    const client = createStorefrontClient({ baseUrl: 'https://api.example.test', fetch: async () => oversized });
    await expect(client.categories()).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
  });

  it('selects the server-only API URL at request time with public and local fallbacks', () => {
    vi.stubEnv('MEDI_WISH_SERVER_API_URL', 'http://catalog.internal:8080');
    vi.stubEnv('NEXT_PUBLIC_MEDI_WISH_API_URL', 'https://public.example.test');
    expect(serverApiBaseUrl()).toBe('http://catalog.internal:8080');
    vi.stubEnv('MEDI_WISH_SERVER_API_URL', undefined);
    expect(serverApiBaseUrl()).toBe('https://public.example.test');
    vi.stubEnv('NEXT_PUBLIC_MEDI_WISH_API_URL', undefined);
    expect(serverApiBaseUrl()).toBe('http://127.0.0.1:8080');
  });
});

/** A valid discounted public card; `n` (1–9) makes its id and name unique. */
const offerCard = (n: number) => ({ ...card, id: `${productId.slice(0, -1)}${n}`, name: `Offer ${n}` });

describe('discounted Products (Ticket 18)', () => {
  // FU-01
  it('projects up to five discounted cards in API order', () => {
    const apiOrder = [offerCard(3), offerCard(1), offerCard(2)];
    expect(projectPublicDiscountedProducts({ items: apiOrder })).toEqual(apiOrder);
  });

  // FU-02
  it('projects an empty offers list to an empty array', () => {
    expect(projectPublicDiscountedProducts({ items: [] })).toEqual([]);
  });

  // FU-03
  it('drops unknown card and top-level keys', () => {
    expect(projectPublicDiscountedProducts({ items: [{ ...offerCard(1), costPrice: '1.00' }], total: 9 }))
      .toEqual([offerCard(1)]);
  });

  // FU-04
  it.each([
    ['null', null],
    ['an array', []],
    ['an object without items', {}],
    ['non-array items', { items: 'x' }],
    ['a card without a name', { items: [{ ...offerCard(1), name: undefined }] }],
  ])('rejects a malformed offers body: %s', (_name, body) => {
    expect(projectPublicDiscountedProducts(body)).toBeUndefined();
  });

  // FU-05
  it('accepts exactly five offers and rejects six instead of trimming them', () => {
    expect(projectPublicDiscountedProducts({ items: [1, 2, 3, 4, 5].map(offerCard) })).toHaveLength(5);
    expect(projectPublicDiscountedProducts({ items: [1, 2, 3, 4, 5, 6].map(offerCard) })).toBeUndefined();
  });

  // FU-06
  it('rejects an offer card without an applied discount', () => {
    expect(projectPublicDiscountedProducts({ items: [{ ...offerCard(1), price: { ...price, discount: null } }] }))
      .toBeUndefined();
  });

  // FU-07
  it('reads the offers route anonymously and rejects failures like the other public reads', async () => {
    const fetcher = vi.fn<ApiFetch>(async () => Response.json({ items: [offerCard(1)] }));
    const client = createStorefrontClient({ baseUrl: 'https://api.example.test', fetch: fetcher });
    await expect(client.discountedProducts()).resolves.toEqual([offerCard(1)]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0];
    expect(url.toString()).toBe('https://api.example.test/api/discounted-products');
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', cache: 'no-store' });
    expect(new Headers(init?.headers).has('Authorization')).toBe(false);

    const failing = createStorefrontClient({
      baseUrl: 'https://api.example.test',
      fetch: async () => Response.json({ code: 'REQUEST_FAILED', message: 'not surfaced' }, { status: 500 }),
    });
    await expect(failing.discountedProducts()).rejects.toMatchObject({ name: 'ApiError', status: 500, code: 'REQUEST_FAILED' });
    const malformed = createStorefrontClient({
      baseUrl: 'https://api.example.test',
      fetch: async () => Response.json({ items: 'x' }),
    });
    await expect(malformed.discountedProducts()).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
  });
});

describe('most sold Products (Ticket 49 U-F1)', () => {
  const mostSold = (count: number) => Array.from({ length: count }, (_, index) => offerCard((index % 9) + 1))
    .map((item, index) => ({ ...item, id: `${productId.slice(0, -2)}${String(index).padStart(2, '0')}`, name: `Seller ${index}` }));

  it('projects 0, 1 and 10 cards in API order, with and without a discount', () => {
    expect(projectPublicMostSoldProducts({ items: [] })).toEqual([]);
    const plain = { ...card, price: { ...price, discount: null } };
    expect(projectPublicMostSoldProducts({ items: [plain] })).toEqual([plain]);
    expect(projectPublicMostSoldProducts({ items: [card] })).toEqual([card]);
    expect(projectPublicMostSoldProducts({ items: mostSold(10) })).toEqual(mostSold(10));
  });

  it('accepts ten cards and twelve at most, and refuses 13 instead of trimming them', () => {
    expect(projectPublicMostSoldProducts({ items: mostSold(12) })).toHaveLength(12);
    expect(projectPublicMostSoldProducts({ items: mostSold(13) })).toBeUndefined();
  });

  it.each([
    ['null', null],
    ['an array', []],
    ['an object without items', {}],
    ['non-array items', { items: 'x' }],
    ['a card without a name', { items: [{ ...card, name: undefined }] }],
    ['an incomplete price', { items: [{ ...card, price: { sellingPrice: '12.00' } }] }],
    ['a card that is not an object', { items: ['x'] }],
  ])('refuses a malformed most-sold body: %s', (_name, body) => {
    expect(projectPublicMostSoldProducts(body)).toBeUndefined();
  });

  it('drops an extra key on a card (units, an Order, a tracking number or a User) instead of refusing it', () => {
    const extra = { ...card, units: 42, orderId: 'o', trackingNumber: 'MW-XXXX-XXXX', userId: 'u' };
    const projected = projectPublicMostSoldProducts({ items: [extra], units: 1 });
    expect(projected).toEqual([card]);
    expect(Object.keys(projected![0]).sort()).toEqual(Object.keys(card).sort());
  });

  it('reads the route anonymously and rejects failures like the other public reads', async () => {
    const fetcher = vi.fn<ApiFetch>(async () => Response.json({ items: [card] }));
    const client = createStorefrontClient({ baseUrl: 'https://api.example.test', fetch: fetcher });
    await expect(client.mostSoldProducts()).resolves.toEqual([card]);
    const [url, init] = fetcher.mock.calls[0];
    expect(url.toString()).toBe('https://api.example.test/api/most-sold-products');
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', cache: 'no-store' });
    expect(new Headers(init?.headers).has('Authorization')).toBe(false);
    const failing = createStorefrontClient({
      baseUrl: 'https://api.example.test',
      fetch: async () => Response.json({ code: 'REQUEST_FAILED', message: 'not surfaced' }, { status: 500 }),
    });
    await expect(failing.mostSoldProducts()).rejects.toMatchObject({ name: 'ApiError', status: 500 });
    const malformed = createStorefrontClient({
      baseUrl: 'https://api.example.test', fetch: async () => Response.json({ items: 'x' }),
    });
    await expect(malformed.mostSoldProducts()).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
  });
});

const generation = '7c0e6a52-3f0b-4d55-9a51-1b2f0c3d4e5f';
const versionBody = { generation, version: '42', businessDate: '2026-12-04' };
const catalogKey = `${generation}.42.2026-12-04`;
const baseUrl = 'https://api.example.test';

/** A fetch that answers each path from `answers` (a body for 200, or a function), recording every call. */
function recordingFetch(answer: (url: URL) => Response) {
  return vi.fn<ApiFetch>(async (url) => answer(url));
}

/** Answers every public read with a valid body for its path. */
function catalogAnswer(url: URL): Response {
  if (url.pathname === '/api/catalog/version') return Response.json(versionBody);
  if (url.pathname === '/api/categories') return Response.json({ categories: [category] });
  if (url.pathname.endsWith('/products')) return Response.json({ ...categoryPage, page: Number(url.searchParams.get('page')) });
  if (url.pathname === '/api/discounted-products') return Response.json({ items: [offerCard(1)] });
  if (url.pathname === '/api/most-sold-products') return Response.json({ items: [offerCard(1)] });
  return Response.json(productDetails);
}

/** A fetch that never answers until its signal aborts. */
const hangingFetch = vi.fn<ApiFetch>((_url, init) => new Promise((_resolve, reject) => {
  init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
}));

describe('catalog cache classification (Ticket 20 U1)', () => {
  const cachedReads = [
    ['categories', (c: ReturnType<typeof createStorefrontClient>) => c.categories(), `/api/categories?cv=${catalogKey}`],
    ['category page', (c: ReturnType<typeof createStorefrontClient>) => c.categoryPage(categoryId, 2),
      `/api/categories/${categoryId}/products?page=2&cv=${catalogKey}`],
    ['Product details', (c: ReturnType<typeof createStorefrontClient>) => c.product(productDetails.id),
      `/api/products/${productDetails.id}?cv=${catalogKey}`],
    ['homepage offers', (c: ReturnType<typeof createStorefrontClient>) => c.discountedProducts(),
      `/api/discounted-products?cv=${catalogKey}`],
    ['homepage most sold', (c: ReturnType<typeof createStorefrontClient>) => c.mostSoldProducts(),
      `/api/most-sold-products?cv=${catalogKey}`],
  ] as const;

  it.each(cachedReads)('keys and caches %s with exactly the fixed init and no cache option', async (_name, read, path) => {
    const fetcher = recordingFetch(catalogAnswer);
    await read(createStorefrontClient({ baseUrl, fetch: fetcher, cacheKey: catalogKey }));
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0];
    expect(url.toString()).toBe(`${baseUrl}${path}`);
    expect(init).toStrictEqual({
      method: 'GET', credentials: 'omit', headers: { Accept: 'application/json' }, redirect: 'error',
      next: { revalidate: 600 }, signal: expect.any(AbortSignal),
    });
    expect('cache' in init).toBe(false);
  });

  it.each(cachedReads)('reads %s uncached, without cv, when there is no catalog key', async (_name, read, path) => {
    const fetcher = recordingFetch(catalogAnswer);
    await read(createStorefrontClient({ baseUrl, fetch: fetcher }));
    const [url, init] = fetcher.mock.calls[0];
    expect(url.searchParams.has('cv')).toBe(false);
    expect(url.toString()).toBe(`${baseUrl}${path.replace(/[?&]cv=.*$/, '')}`);
    expect(init).toMatchObject({ cache: 'no-store', redirect: 'error', credentials: 'omit' });
    expect('next' in init).toBe(false);
  });

  it('reads the catalog version uncached and without credentials', async () => {
    const fetcher = recordingFetch(catalogAnswer);
    await expect(createStorefrontClient({ baseUrl, fetch: fetcher, cacheKey: catalogKey }).catalogVersion())
      .resolves.toBe(catalogKey);
    const [url, init] = fetcher.mock.calls[0];
    expect(url.toString()).toBe(`${baseUrl}/api/catalog/version`);
    expect(init).toStrictEqual({
      method: 'GET', credentials: 'omit', headers: { Accept: 'application/json' }, redirect: 'error', cache: 'no-store',
      signal: expect.any(AbortSignal),
    });
  });

  it('keeps search and every apiRequest caller without a cache option on no-store, never next', async () => {
    const fetcher = recordingFetch(() => Response.json({ items: [], page: 0, size: 24, totalItems: 0 }));
    await searchProducts({ q: 'para', categoryId: null, price: 'ANY', sort: 'BEST_MATCH', page: 0 },
      new AbortController().signal, { baseUrl, fetch: fetcher });
    // Session, account and staff clients call apiRequest without options; a caller-supplied cache or next is replaced.
    await apiRequest(fetcher, new URL('/api/user/me', baseUrl),
      { method: 'GET', credentials: 'include', cache: 'force-cache', next: { revalidate: 600 } }, async () => null);
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [, init] of fetcher.mock.calls) {
      expect(init.cache).toBe('no-store');
      expect('next' in init).toBe(false);
    }
  });

  it.each([
    ['generation', { ...versionBody, generation: '8d1f7b63-4a1c-4e66-8b62-2c3d4e5f6a7b' }],
    ['version', { ...versionBody, version: '43' }],
    ['business date', { ...versionBody, businessDate: '2026-12-05' }],
  ])('a different %s gives a different cached URL; the same version gives the same URL', async (_name, changed) => {
    const urlFor = async (body: object) => {
      const fetcher = recordingFetch((url) => url.pathname === '/api/catalog/version' ? Response.json(body) : catalogAnswer(url));
      const cacheKey = await createStorefrontClient({ baseUrl, fetch: fetcher }).catalogVersion();
      await createStorefrontClient({ baseUrl, fetch: fetcher, cacheKey }).product(productDetails.id);
      return fetcher.mock.calls[1][0].toString();
    };
    expect(await urlFor(versionBody)).toBe(await urlFor({ ...versionBody }));
    expect(await urlFor(changed)).not.toBe(await urlFor(versionBody));
  });

  it.each([
    ['missing generation', { ...versionBody, generation: undefined }],
    ['upper-case generation', { ...versionBody, generation: generation.toUpperCase() }],
    ['non-UUID generation', { ...versionBody, generation: 'gen-1' }],
    ['numeric version', { ...versionBody, version: 42 }],
    ['negative version', { ...versionBody, version: '-1' }],
    ['20-digit version', { ...versionBody, version: '1'.repeat(20) }],
    ['empty version', { ...versionBody, version: '' }],
    ['non-ISO date', { ...versionBody, businessDate: '04/12/2026' }],
    ['impossible date', { ...versionBody, businessDate: '2026-02-30' }],
    ['date with time', { ...versionBody, businessDate: '2026-12-04T00:00:00Z' }],
    ['not an object', 'version'],
  ])('projects no catalog key from a malformed version body: %s', (_name, body) => {
    expect(projectCatalogKey(body)).toBeUndefined();
  });

  it('projects the frozen contract example and accepts a 19-digit version', () => {
    expect(projectCatalogKey(versionBody)).toBe(catalogKey);
    expect(projectCatalogKey({ ...versionBody, version: '9'.repeat(19) })).toBe(`${generation}.${'9'.repeat(19)}.2026-12-04`);
  });

  it.each([
    ['a malformed body', () => Response.json({ ...versionBody, version: 'x' })],
    ['a non-JSON body', () => new Response('<html>proxy</html>', { status: 200 })],
    ['a 404', () => Response.json({ code: 'NOT_FOUND', message: 'x', requestId: generation }, { status: 404 })],
    ['a 500', () => Response.json({ code: 'INTERNAL_ERROR', message: 'x' }, { status: 500 })],
    ['a 503', () => new Response('down', { status: 503 })],
    ['a 204', () => new Response(null, { status: 204 })],
    ['a network error', () => { throw new TypeError('offline'); }],
  ])('rejects the version read on %s', async (_name, answer) => {
    const client = createStorefrontClient({ baseUrl, fetch: recordingFetch(answer) });
    await expect(client.catalogVersion()).rejects.toBeInstanceOf(ApiError);
  });

  it('aborts a version read after 2 s while data reads keep the 10 s timeout', async () => {
    vi.useFakeTimers();
    const client = createStorefrontClient({ baseUrl, fetch: hangingFetch });
    expect(catalogVersionTimeoutMs).toBe(2_000);
    const version = client.catalogVersion().then(() => 'answered', (reason: ApiError) => reason.code);
    const data = client.categories().then(() => 'answered', (reason: ApiError) => reason.code);
    let versionResult: string | undefined;
    let dataResult: string | undefined;
    void version.then((value) => { versionResult = value; });
    void data.then((value) => { dataResult = value; });
    await vi.advanceTimersByTimeAsync(1_999);
    expect(versionResult).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(versionResult).toBe('REQUEST_FAILED');
    await vi.advanceTimersByTimeAsync(7_999);
    expect(dataResult).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(dataResult).toBe('REQUEST_FAILED');
  });

  const publicInit: RequestInit = { method: 'GET', credentials: 'omit', headers: { Accept: 'application/json' } };
  it.each([
    ['credentials include', new URL('/api/categories', baseUrl), { ...publicInit, credentials: 'include' }],
    ['credentials same-origin', new URL('/api/categories', baseUrl), { ...publicInit, credentials: 'same-origin' }],
    ['default credentials', new URL('/api/categories', baseUrl), { ...publicInit, credentials: undefined }],
    ['an Authorization header', new URL('/api/categories', baseUrl), { ...publicInit, headers: { Authorization: 'Bearer x' } }],
    ['a Cookie header', new URL('/api/categories', baseUrl), { ...publicInit, headers: { Cookie: 'refresh=x' } }],
    ['a private path', new URL('/api/user/me', baseUrl), publicInit],
    ['the price path', new URL(`/api/products/${productId}/price`, baseUrl), publicInit],
    ['the search path', new URL('/api/products/search', baseUrl), publicInit],
    ['a non-UUID Product id', new URL('/api/products/abc', baseUrl), publicInit],
    ['a staff path', new URL('/api/staff/products', baseUrl), publicInit],
    ['the staff most-sold path', new URL('/api/staff/most-sold', baseUrl), publicInit],
    ['a segment after the most-sold path', new URL('/api/most-sold-products/x', baseUrl), publicInit],
    ['a trailing slash on the most-sold path', new URL('/api/most-sold-products/', baseUrl), publicInit],
  ] as const)('the private-exclusion guard throws for %s', (_name, url, init) => {
    expect(() => assertPublicCatalogRead(url, init as RequestInit)).toThrow(Error);
  });

  it('the guard accepts the five public catalog reads', () => {
    for (const path of ['/api/categories', `/api/categories/${categoryId}/products`, `/api/products/${productId}`,
      '/api/discounted-products', '/api/most-sold-products']) {
      expect(() => assertPublicCatalogRead(new URL(`${path}?cv=${catalogKey}`, baseUrl), publicInit)).not.toThrow();
    }
  });

  it('a keyed read of a non-UUID id is refused by the guard before any fetch', async () => {
    const fetcher = recordingFetch(catalogAnswer);
    await expect(createStorefrontClient({ baseUrl, fetch: fetcher, cacheKey: catalogKey }).product('abc')).rejects.toThrow(Error);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-JSON body', () => new Response('not json', { status: 200 })],
    ['a wrong-shape body', () => Response.json({ ...productDetails, id: categoryId })],
  ])('retries a cached read that returned %s once with no-store and uses the retry', async (_name, bad) => {
    const answers = [bad, () => Response.json(productDetails)];
    const fetcher = recordingFetch(() => answers.shift()!());
    const client = createStorefrontClient({ baseUrl, fetch: fetcher, cacheKey: catalogKey });
    await expect(client.product(productDetails.id)).resolves.toEqual(productDetails);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0][1]).toMatchObject({ next: { revalidate: 600 } });
    expect(fetcher.mock.calls[1][0].toString()).toBe(fetcher.mock.calls[0][0].toString());
    expect(fetcher.mock.calls[1][1]).toMatchObject({ cache: 'no-store' });
    expect('next' in fetcher.mock.calls[1][1]).toBe(false);
  });

  it('fails with INVALID_RESPONSE when the no-store retry is invalid too', async () => {
    const fetcher = recordingFetch(() => new Response('not json', { status: 200 }));
    const client = createStorefrontClient({ baseUrl, fetch: fetcher, cacheKey: catalogKey });
    await expect(client.categories()).rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('does not retry a cached read that failed for another reason', async () => {
    for (const answer of [
      () => Response.json({ code: 'INTERNAL_ERROR', message: 'x' }, { status: 500 }),
      () => { throw new TypeError('offline'); },
    ]) {
      const fetcher = recordingFetch(answer);
      await expect(createStorefrontClient({ baseUrl, fetch: fetcher, cacheKey: catalogKey }).categories())
        .rejects.toBeInstanceOf(ApiError);
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it.each([
    ['a 204', () => new Response(null, { status: 204 })],
    ['a 500 whose body carries INVALID_RESPONSE', () => Response.json({ code: 'INVALID_RESPONSE', message: 'x' }, { status: 500 })],
    ['a 503 whose body carries INVALID_RESPONSE', () => Response.json({ code: 'INVALID_RESPONSE', message: 'x' }, { status: 503 })],
  ])('does not retry a cached read that answered %s, because Next caches only 200s', async (_name, answer) => {
    const fetcher = recordingFetch(answer);
    await expect(createStorefrontClient({ baseUrl, fetch: fetcher, cacheKey: catalogKey }).categories())
      .rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('gives the no-store retry only the time left from the first attempt, so one read stays within 10 s', async () => {
    vi.useFakeTimers();
    let attempts = 0;
    const fetcher = vi.fn<ApiFetch>((url, init) => (attempts += 1) === 1
      ? new Promise((resolve) => { setTimeout(() => resolve(new Response('not json', { status: 200 })), 9_000); })
      : hangingFetch(url, init));
    let result: string | undefined;
    void createStorefrontClient({ baseUrl, fetch: fetcher, cacheKey: catalogKey }).categories()
      .then(() => 'answered', (reason: ApiError) => `${reason.code} ${reason.status}`)
      .then((value) => { result = value; });
    await vi.advanceTimersByTimeAsync(9_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(999);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toBe('REQUEST_FAILED 0');
  });

  it('fails with the bounded timeout error, without a retry, when the first attempt used the whole 10 s', async () => {
    vi.useFakeTimers();
    const answers = [() => new Response('not json', { status: 200 }), () => Response.json({ categories: [category] })];
    const fetcher = recordingFetch(() => {
      vi.setSystemTime(Date.now() + 10_000);
      return answers.shift()!();
    });
    await expect(createStorefrontClient({ baseUrl, fetch: fetcher, cacheKey: catalogKey }).categories())
      .rejects.toMatchObject({ code: 'REQUEST_FAILED', status: 0 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('returns null for a correlated 404 of a keyed read without retrying', async () => {
    const fetcher = recordingFetch(() => Response.json(
      { code: 'NOT_FOUND', message: 'bounded', requestId: productId }, { status: 404, headers: { 'X-Request-ID': productId } },
    ));
    await expect(createStorefrontClient({ baseUrl, fetch: fetcher, cacheKey: catalogKey }).product(productId)).resolves.toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
