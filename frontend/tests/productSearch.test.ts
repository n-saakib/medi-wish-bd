import { describe, expect, it } from 'vitest';
import { ApiError, type ApiFetch } from '../src/lib/api';
import { publicCatalogMaxJsonBytes } from '../src/lib/publicCards';
import {
  normalizeQuery, projectSearchPage, searchMaxLength, searchMaxPages, searchMinLength, searchProducts, suggestionCount,
  type SearchRequest,
} from '../src/lib/productSearch';

const card = {
  id: '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01',
  name: 'Paracetin 500',
  genericName: 'Paracetamol 500 mg',
  saleUnit: 'Strip of 10 tablets',
  image: null,
  price: { sellingPrice: '12.00', mrp: null, price: '12.00', saving: '0.00', discount: null },
};
const page = { items: [card], page: 0, size: 24, totalItems: 1 };
const request: SearchRequest = { q: '  para   cetin ', categoryId: null, price: 'ANY', sort: 'BEST_MATCH', page: 0 };
const baseUrl = 'https://api.example.test';

function recording(answer: () => Response) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fetch: ApiFetch = async (url, init) => {
    calls.push({ url, init });
    return answer();
  };
  return { calls, fetch };
}

describe('searchProducts', () => {
  it('posts the normalized request as JSON to the exact path without credentials or a query string', async () => {
    const api = recording(() => Response.json(page));
    const categoryId = '5f0e1b7a-9a7d-4f0f-8c33-2a7f6c9d2b02';
    await searchProducts({ ...request, categoryId, price: 'UNDER_100', sort: 'PRICE_ASC' }, new AbortController().signal,
      { baseUrl, fetch: api.fetch });
    const [{ url, init }] = api.calls;
    expect(url.origin).toBe(baseUrl);
    expect(url.pathname).toBe('/api/products/search');
    expect(url.search).toBe('');
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error' });
    const headers = new Headers(init.headers);
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(headers.get('Accept')).toBe('application/json');
    expect(headers.has('Authorization')).toBe(false);
    expect(JSON.parse(init.body as string)).toEqual({
      q: 'para cetin', categoryId, price: 'UNDER_100', sort: 'PRICE_ASC', page: 0,
    });
  });

  it('maps a valid page', async () => {
    const api = recording(() => Response.json({ ...page, page: 2, totalItems: 60, extra: true }));
    await expect(searchProducts({ ...request, page: 2 }, new AbortController().signal, { baseUrl, fetch: api.fetch }))
      .resolves.toEqual({ ...page, page: 2, totalItems: 60 });
  });

  it.each([
    ['a wrong size', { ...page, size: 20 }],
    ['a different page', { ...page, page: 1 }],
    ['25 items', {
      ...page, items: Array.from({ length: 25 }, (_, index) => ({ ...card, id: card.id.slice(0, -2) + String(index).padStart(2, '0') })),
      totalItems: 25,
    }],
    ['duplicate card ids', { ...page, items: [card, { ...card, name: 'Copy' }], totalItems: 2 }],
    ['a broken card', { ...page, items: [{ ...card, id: 'x' }] }],
    ['totalItems below the item count', { ...page, totalItems: 0 }],
    ['a negative totalItems', { ...page, items: [], totalItems: -1 }],
    ['items that are not a list', { ...page, items: {} }],
  ])('rejects %s as INVALID_RESPONSE', async (_name, body) => {
    const api = recording(() => Response.json(body));
    await expect(searchProducts(request, new AbortController().signal, { baseUrl, fetch: api.fetch }))
      .rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
  });

  it('rejects a body over 256 KiB', async () => {
    const api = recording(() => new Response(new Uint8Array(publicCatalogMaxJsonBytes + 1), { status: 200 }));
    await expect(searchProducts(request, new AbortController().signal, { baseUrl, fetch: api.fetch }))
      .rejects.toMatchObject({ code: 'INVALID_RESPONSE', status: 200 });
  });

  it('turns a 400 into a bounded ApiError without message text', async () => {
    const api = recording(() => Response.json(
      { code: 'INVALID_REQUEST', message: 'secret para cetin', requestId: 'r1' }, { status: 400 }));
    const failure = await searchProducts(request, new AbortController().signal, { baseUrl, fetch: api.fetch })
      .catch((reason: unknown) => reason);
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ code: 'INVALID_REQUEST', status: 400, message: '' });
    expect(JSON.stringify(failure)).not.toContain('para');
  });

  it('rejects with REQUEST_FAILED when cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetch: ApiFetch = async (_url, init) => {
      if (init.signal?.aborted) throw new DOMException('aborted', 'AbortError');
      return Response.json(page);
    };
    await expect(searchProducts(request, controller.signal, { baseUrl, fetch }))
      .rejects.toMatchObject({ code: 'REQUEST_FAILED', status: 0 });
  });
});

describe('projectSearchPage', () => {
  it('accepts an empty page past the last match', () => {
    expect(projectSearchPage({ items: [], page: 3, size: 24, totalItems: 30 }, 3))
      .toEqual({ items: [], page: 3, size: 24, totalItems: 30 });
    expect(projectSearchPage(null, 0)).toBeUndefined();
  });
});

describe('normalizeQuery and limits', () => {
  it.each([
    ['napa', 'napa'],
    ['  napa  ', 'napa'],
    ['napa \t  500\n', 'napa 500'],
    ['Napa', 'Napa'],
    ['   ', ''],
  ])('normalizes %j to %j', (text, expected) => {
    expect(normalizeQuery(text)).toBe(expected);
  });

  it('exposes the contract limits', () => {
    expect([searchMinLength, searchMaxLength, searchMaxPages, suggestionCount]).toEqual([2, 100, 10, 5]);
  });
});
