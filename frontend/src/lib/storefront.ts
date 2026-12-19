import 'server-only';
import {
  ApiError, boundedError, boundedText, invalidResponse, isRecord, readJsonResponse, apiRequest, endpoint, operationTimeoutMs,
  requestFailure, type ApiCache, type ApiFetch,
} from './api';
import {
  nonNegativeInteger, nullableText, projectCard, projectImage, projectPrice, publicCatalogMaxJsonBytes, publicIdPattern,
  type PublicCard, type PublicImage, type PublicPrice,
} from './publicCards';

export type { PublicCard, PublicImage, PublicPrice } from './publicCards';
export { publicCatalogMaxJsonBytes } from './publicCards';

export type PublicCategory = { id: string; name: string };
export type PublicCategoryPage = {
  category: PublicCategory; items: PublicCard[]; page: number; size: 24; totalItems: number;
};
export type PublicProductDetails = {
  id: string; name: string; brandName: string | null; genericName: string | null; dosageForm: string | null;
  manufacturer: string | null; saleUnit: string; description: string | null; requireValidation: boolean;
  category: PublicCategory | null; images: PublicImage[]; price: PublicPrice;
};

const defaultApiUrl = 'http://127.0.0.1:8080';

/** The catalog version read gives up after 2 s, so a hung API delays a page by at most that before it renders uncached. */
export const catalogVersionTimeoutMs = 2_000;
/** Backstop lifetime of a cached public catalog read; the catalog key, not this, makes edits visible at once. */
export const catalogRevalidateSeconds = 600;

const isoDatePattern = /^(\d{4})-(\d{2})-(\d{2})$/;

function isIsoDate(value: unknown): value is string {
  const match = typeof value === 'string' ? isoDatePattern.exec(value) : null;
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

/**
 * The catalog key `{generation}.{version}.{businessDate}` from a `GET /api/catalog/version` body, or undefined when any
 * field is missing or malformed: `generation` a lower-case UUID, `version` 1–19 digits, `businessDate` an ISO date.
 */
export function projectCatalogKey(value: unknown): string | undefined {
  if (!isRecord(value) || typeof value.generation !== 'string' || !publicIdPattern.test(value.generation)
    || typeof value.version !== 'string' || !/^\d{1,19}$/.test(value.version) || !isIsoDate(value.businessDate)) {
    return undefined;
  }
  return `${value.generation}.${value.version}.${value.businessDate}`;
}

const idSegment = publicIdPattern.source.slice(1, -1);
const cachedReadPaths = [
  /^\/api\/categories$/,
  new RegExp(`^/api/categories/${idSegment}/products$`),
  new RegExp(`^/api/products/${idSegment}$`),
  /^\/api\/discounted-products$/,
  /^\/api\/most-sold-products$/,
];

/**
 * Keeps anything private out of the shared server data cache: a cached read must be one of the five public catalog
 * paths, without credentials, `Authorization` or `Cookie`. Throws in every environment; it is a programming error.
 */
export function assertPublicCatalogRead(url: URL, init: RequestInit): void {
  const headers = new Headers(init.headers);
  if (init.credentials !== 'omit' || headers.has('Authorization') || headers.has('Cookie')
    || !cachedReadPaths.some((path) => path.test(url.pathname))) {
    throw new Error('Only anonymous public catalog reads may use the shared data cache');
  }
}

function projectCategory(value: unknown): PublicCategory | undefined {
  if (!isRecord(value) || typeof value.id !== 'string' || !publicIdPattern.test(value.id) || !boundedText(value.name, 80)) return undefined;
  return { id: value.id, name: value.name };
}

export function projectPublicCategories(value: unknown): PublicCategory[] | undefined {
  if (!isRecord(value) || !Array.isArray(value.categories)) return undefined;
  const categories = value.categories.map(projectCategory);
  return categories.some((category) => !category) ? undefined : categories as PublicCategory[];
}

export function projectPublicCategoryPage(value: unknown): PublicCategoryPage | undefined {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 24
    || !nonNegativeInteger(value.page) || value.size !== 24 || !nonNegativeInteger(value.totalItems)
    || value.totalItems < value.items.length) return undefined;
  const category = projectCategory(value.category);
  const items = value.items.map(projectCard);
  if (!category || items.some((item) => !item)) return undefined;
  return { category, items: items as PublicCard[], page: value.page, size: 24, totalItems: value.totalItems };
}

/** Ticket 18 offers: at most five public cards, each with an applied discount; a longer list is invalid, not trimmed. */
export function projectPublicDiscountedProducts(value: unknown): PublicCard[] | undefined {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 5) return undefined;
  const items = value.items.map(projectCard);
  return items.every((item) => item !== undefined && item.price.discount !== null) ? items as PublicCard[] : undefined;
}

/**
 * Ticket 49 Most Sold: at most twelve public cards in rank order; a longer list is invalid, not trimmed. Unknown keys on a
 * card are dropped by `projectCard`; the body's privacy is proved at the API.
 */
export function projectPublicMostSoldProducts(value: unknown): PublicCard[] | undefined {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 12) return undefined;
  const items = value.items.map(projectCard);
  return items.every((item) => item !== undefined) ? items as PublicCard[] : undefined;
}

export function projectPublicProduct(value: unknown): PublicProductDetails | undefined {
  if (!isRecord(value) || typeof value.id !== 'string' || !publicIdPattern.test(value.id) || !boundedText(value.name, 160)
    || !nullableText(value.brandName, 120) || !nullableText(value.genericName, 200)
    || !nullableText(value.dosageForm, 120) || !nullableText(value.manufacturer, 120)
    || !boundedText(value.saleUnit, 80) || !nullableText(value.description, 4000)
    || typeof value.requireValidation !== 'boolean' || !Array.isArray(value.images) || value.images.length > 8) return undefined;
  const category = value.category === null ? null : projectCategory(value.category);
  const images = value.images.map(projectImage);
  const price = projectPrice(value.price);
  if (category === undefined || images.some((image) => !image) || !price) return undefined;
  return {
    id: value.id,
    name: value.name,
    brandName: value.brandName,
    genericName: value.genericName,
    dosageForm: value.dosageForm,
    manufacturer: value.manufacturer,
    saleUnit: value.saleUnit,
    description: value.description,
    requireValidation: value.requireValidation,
    category,
    images: images as PublicImage[],
    price,
  };
}

/** Resolves the private API origin per invocation so deployments can use an internal runtime URL. */
export function serverApiBaseUrl(): string {
  return process.env.MEDI_WISH_SERVER_API_URL
    ?? process.env.NEXT_PUBLIC_MEDI_WISH_API_URL
    ?? defaultApiUrl;
}

async function readPublicResponse<T>(response: Response, project: (body: unknown) => T | undefined): Promise<T | null> {
  if (response.status === 404) {
    try {
      const body = await readJsonResponse(response.clone());
      const requestId = response.headers.get('X-Request-ID');
      if (isRecord(body) && body.code === 'NOT_FOUND' && typeof body.requestId === 'string'
        && publicIdPattern.test(body.requestId) && body.requestId === requestId) return null;
    } catch {
      // Keep malformed, oversized and unreadable error responses on the bounded error path below.
    }
    throw await boundedError(response);
  }
  if (response.status !== 200) {
    if (!response.ok) throw await boundedError(response);
    throw invalidResponse(response.status);
  }
  const result = project(await readJsonResponse(response, publicCatalogMaxJsonBytes));
  if (result === undefined) throw invalidResponse(response.status);
  return result;
}

/**
 * The public catalog reads. With a `cacheKey` (from `GET /api/catalog/version`) the four reads are kept in Next's
 * server data cache under a URL carrying `cv={cacheKey}`; without one they are uncached, as are all other calls.
 * (Five reads: categories, a category page, a Product, the offers and Most Sold.)
 */
export function createStorefrontClient(options: { baseUrl?: string; fetch?: ApiFetch; cacheKey?: string } = {}) {
  const baseUrl = options.baseUrl ?? serverApiBaseUrl();
  const fetcher = options.fetch ?? fetch;
  const { cacheKey } = options;
  const init = (): RequestInit => ({ method: 'GET', credentials: 'omit', headers: { Accept: 'application/json' } });
  const request = <T>(
    url: URL, requestInit: RequestInit, project: (body: unknown) => T | undefined, cache: ApiCache, timeoutMs?: number,
  ) => apiRequest(fetcher, url, requestInit, (response) => readPublicResponse(response, project), { cache, timeoutMs });
  const get = async <T>(path: string, project: (body: unknown) => T | undefined) => {
    const url = endpoint(path, baseUrl);
    const requestInit = init();
    if (cacheKey === undefined) return request(url, requestInit, project, 'no-store');
    url.searchParams.set('cv', cacheKey);
    // The guard checks the very init both attempts send.
    assertPublicCatalogRead(url, requestInit);
    const deadline = Date.now() + operationTimeoutMs;
    try {
      return await request(url, requestInit, project, { revalidate: catalogRevalidateSeconds }, operationTimeoutMs);
    } catch (reason) {
      // Next stores every 200 before it is validated; a bad one is never shown, and this request reads around it.
      // Only a 200 can have come from the cache, so other statuses, even with an INVALID_RESPONSE body, are final.
      if (!(reason instanceof ApiError) || reason.code !== 'INVALID_RESPONSE' || reason.status !== 200) throw reason;
      // The retry gets only what is left of the one 10 s operation timeout, so a read never blocks for longer.
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) throw requestFailure();
      return request(url, requestInit, project, 'no-store', remainingMs);
    }
  };
  return {
    /** The current catalog key, read uncached within 2 s; rejects on any non-200 or malformed body. */
    catalogVersion: () => apiRequest(fetcher, endpoint('/api/catalog/version', baseUrl), init(), async (response) => {
      if (response.status !== 200) {
        if (!response.ok) throw await boundedError(response);
        throw invalidResponse(response.status);
      }
      const key = projectCatalogKey(await readJsonResponse(response));
      if (key === undefined) throw invalidResponse(response.status);
      return key;
    }, { timeoutMs: catalogVersionTimeoutMs }),
    categories: () => get('/api/categories', projectPublicCategories),
    categoryPage: (id: string, apiPage: number) => get(
      `/api/categories/${encodeURIComponent(id)}/products?page=${apiPage}`,
      (body) => {
        const page = projectPublicCategoryPage(body);
        return page?.page === apiPage && page.category.id === id ? page : undefined;
      },
    ),
    product: (id: string) => get(`/api/products/${encodeURIComponent(id)}`, (body) => {
      const product = projectPublicProduct(body);
      return product?.id === id ? product : undefined;
    }),
    discountedProducts: () => get('/api/discounted-products', projectPublicDiscountedProducts),
    mostSoldProducts: () => get('/api/most-sold-products', projectPublicMostSoldProducts),
  };
}
