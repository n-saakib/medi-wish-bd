import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { ApiError } from '../src/lib/api';
import { searchPrices, searchProducts, searchSorts, type SearchRequest } from '../src/lib/productSearch';

function apiBase(): string {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return baseUrl;
}

/** A query no seeded Product can match: random hex letters outside every fixture word. */
function unmatched(): string {
  return `zq${randomUUID().replace(/-/g, '').slice(0, 10)}`;
}

function request(changes: Partial<SearchRequest> = {}): SearchRequest {
  return { q: unmatched(), categoryId: null, price: 'ANY', sort: 'BEST_MATCH', page: 0, ...changes };
}

it('ticket 19: the real search client reads a valid page for every price bucket, sort and an unknown category', async () => {
  const options = { baseUrl: apiBase() };
  for (const price of searchPrices) {
    for (const sort of searchSorts) {
      await expect(searchProducts(request({ price, sort }), new AbortController().signal, options))
        .resolves.toEqual({ items: [], page: 0, size: 24, totalItems: 0 });
    }
  }
  await expect(searchProducts(request({ categoryId: randomUUID(), page: 9 }), new AbortController().signal, options))
    .resolves.toEqual({ items: [], page: 9, size: 24, totalItems: 0 });
});

it('ticket 19: the real API rejections reach the client as bounded errors without the query', async () => {
  const options = { baseUrl: apiBase() };
  for (const invalid of [request({ q: 'x' }), request({ q: 'y'.repeat(101) }), request({ page: 10 })]) {
    const failure = await searchProducts(invalid, new AbortController().signal, options).catch((reason: unknown) => reason);
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ code: 'INVALID_REQUEST', status: 400 });
    expect(String((failure as Error).message)).not.toContain(invalid.q);
  }
});

it('ticket 19: a caller abort cancels the real request with REQUEST_FAILED', async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(searchProducts(request(), controller.signal, { baseUrl: apiBase() }))
    .rejects.toMatchObject({ code: 'REQUEST_FAILED', status: 0 });
});
