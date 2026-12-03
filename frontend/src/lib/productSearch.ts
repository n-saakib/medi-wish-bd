import { apiRequest, boundedError, endpoint, invalidResponse, isRecord, readJsonResponse, type ApiClientOptions } from './api';
import { nonNegativeInteger, projectCard, publicCatalogMaxJsonBytes, type PublicCard } from './publicCards';

export const searchPrices = ['ANY', 'UNDER_100', 'FROM_100_TO_500', 'OVER_500'] as const;
export const searchSorts = ['BEST_MATCH', 'PRICE_ASC', 'PRICE_DESC'] as const;
export type SearchPrice = typeof searchPrices[number];
export type SearchSort = typeof searchSorts[number];
export type SearchRequest = { q: string; categoryId: string | null; price: SearchPrice; sort: SearchSort; page: number };
export type SearchPage = { items: PublicCard[]; page: number; size: 24; totalItems: number };

export const searchPageSize = 24;
export const searchMinLength = 2;
export const searchMaxLength = 100;
export const searchMaxPages = 10;
export const suggestionCount = 5;

/** Trim and collapse whitespace; the API lower-cases. */
export function normalizeQuery(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

/**
 * A search page for the requested page: at most 24 public cards with distinct ids, `size` 24 and a total no smaller than
 * the item count.
 */
export function projectSearchPage(value: unknown, page: number): SearchPage | undefined {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > searchPageSize || value.page !== page
    || value.size !== searchPageSize || !nonNegativeInteger(value.totalItems) || value.totalItems < value.items.length) return undefined;
  const items = value.items.map(projectCard);
  if (items.some((item) => !item)) return undefined;
  if (new Set(items.map((item) => item!.id)).size !== items.length) return undefined;
  return { items: items as PublicCard[], page, size: 24, totalItems: value.totalItems };
}

/**
 * Public Product search from the browser: the text goes only in the JSON body of an anonymous `POST`, never in the URL,
 * and no cookie or `Authorization` header is sent. Errors keep only the API's code and status.
 */
export function searchProducts(request: SearchRequest, signal: AbortSignal, options: ApiClientOptions = {}): Promise<SearchPage> {
  const fetcher = options.fetch ?? ((input, init) => fetch(input, init));
  return apiRequest(fetcher, endpoint('/api/products/search', options.baseUrl), {
    method: 'POST',
    credentials: 'omit',
    signal,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    // Exactly the five contract fields: the API rejects any other key.
    body: JSON.stringify({
      q: normalizeQuery(request.q), categoryId: request.categoryId, price: request.price, sort: request.sort, page: request.page,
    }),
  }, async (response) => {
    if (response.status !== 200) throw await boundedError(response);
    const result = projectSearchPage(await readJsonResponse(response, publicCatalogMaxJsonBytes), request.page);
    if (!result) throw invalidResponse(response.status);
    return result;
  });
}
