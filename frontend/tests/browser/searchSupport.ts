import { randomInt } from 'node:crypto';
import {
  expect, type APIRequestContext, type APIResponse, type Locator, type Page, type Request, type Response,
} from '@playwright/test';
import { bumpCatalogVersion } from './catalogCacheSupport';
import { activeProduct, apiMessages, medicineDraft, sendJson, type ApiActor, type Product } from './catalogSupport';
import {
  copyPattern, expectPublicCard, expectPublicJson, lowerUuid, storefront, storefrontPageSize, type PublicCard,
} from './storefrontSupport';
import { apiUrl, checkedTarget, psql } from './testApi';

/**
 * Ticket 19 (public typo-tolerant search) end-to-end helpers: the test-owned search contract (E2E plan §6), its response
 * guards, a raw anonymous search client, synthetic fixtures, request recorders and barriers, and page locators for the
 * header search box and `/search`. Independent of production code, so a drift fails here. Not a spec.
 *
 * Privacy: search text is synthetic and never goes into a title, screenshot name, log line or URL built here.
 */

export const searchRoute = '/api/products/search';
export const searchStorageKey = 'mediwish.search';
const searchPageKeys = ['items', 'page', 'size', 'totalItems'];
export type PriceBucket = 'ANY' | 'UNDER_100' | 'FROM_100_TO_500' | 'OVER_500';
export type SearchSort = 'BEST_MATCH' | 'PRICE_ASC' | 'PRICE_DESC';
export type SearchRequest = { q: string; categoryId?: string | null; price?: PriceBucket; sort?: SearchSort; page?: number };
export type SearchPage = { items: PublicCard[]; page: number; size: number; totalItems: number };
export type StoredSearch = { q: string; categoryId: string | null; price: PriceBucket; sort: SearchSort; page: number };

/** The request body the pages send for a query with every default (E2E-19-09). */
export function defaultSearch(q: string, changes: Partial<StoredSearch> = {}): StoredSearch {
  return { q, categoryId: null, price: 'ANY', sort: 'BEST_MATCH', page: 0, ...changes };
}

/**
 * The English copy of namespace `search` in `messages/en.json` (E2E plan §6.2, equal to the implementation plan's
 * namespace). Apostrophes are the repository's typographic `’`; match them with `copyPattern`/`copyText`.
 */
export const searchCopy = {
  inputLabel: 'Search products',
  submit: 'Search',
  suggestions: 'Suggestions',
  seeAll: 'See all results',
  title: 'Search',
  heading: (q: string) => `“${q}”`,
  resultCount: (count: number) => (count === 1 ? '1 result' : `${count} results`),
  results: 'Search results',
  prompt: 'Type at least 2 characters to search.',
  loading: 'Searching…',
  emptyTitle: (q: string) => `No results for “${q}”`,
  browseCategories: 'Browse categories',
  errorTitle: 'Search couldn’t load',
  tryAgain: 'Try again',
  category: 'Category',
  allCategories: 'All categories',
  price: 'Price range',
  priceOptions: { ANY: 'Any price', UNDER_100: 'Under ৳100', FROM_100_TO_500: '৳100 – 500', OVER_500: 'Over ৳500' },
  sort: 'Sort by',
  sortOptions: { BEST_MATCH: 'Best match', PRICE_ASC: 'Price: low to high', PRICE_DESC: 'Price: high to low' },
  pagination: 'Pagination',
  previous: 'Previous',
  next: 'Next',
} as const;

/** `copyPattern` without its anchors: a copy string anywhere in a longer text, with either apostrophe. */
export function copyText(text: string): RegExp {
  return new RegExp(copyPattern(text).source.slice(1, -1));
}

const wordLetters = 'abcdefghijklmnoprstuvwy';

/** Ten random letters without `q`, `x` or `z`, unique to one test: the only kind of text a browser test searches for. */
export function word(): string {
  return Array.from({ length: 10 }, () => wordLetters[randomInt(wordLetters.length)]).join('');
}

/** `text` with its 5th letter replaced by `x` (`z` if it already is `x`): exactly one wrong letter. */
export function typo(text: string): string {
  if (text.length < 5) throw new Error('typo needs at least 5 characters');
  return `${text.slice(0, 4)}${text[4] === 'x' ? 'z' : 'x'}${text.slice(5)}`;
}

/**
 * Asserts a successful search page: public headers (`expectPublicJson`), exact keys, `size` 24, the requested `page`,
 * a non-negative integer `totalItems`, at most 24 public cards with unique ids. Returns the body.
 */
async function expectSearchPage(response: APIResponse, page = 0): Promise<SearchPage> {
  const body = await expectPublicJson<SearchPage>(response);
  expect(Object.keys(body).sort(), 'search page keys').toEqual(searchPageKeys);
  expect(body.size).toBe(storefrontPageSize);
  expect(body.page).toBe(page);
  expect(Number.isInteger(body.totalItems) && body.totalItems >= 0, 'totalItems is a non-negative integer').toBe(true);
  expect(Array.isArray(body.items)).toBe(true);
  expect(body.items.length).toBeLessThanOrEqual(storefrontPageSize);
  expect(body.totalItems).toBeGreaterThanOrEqual(body.items.length);
  body.items.forEach(expectPublicCard);
  expect(new Set(body.items.map((item) => item.id)).size, 'unique card ids').toBe(body.items.length);
  return body;
}

/**
 * Asserts the bounded `400 INVALID_REQUEST` envelope with exactly `code`, `message`, `requestId` (P16: no field detail),
 * the header's request id, no-store, no cookie, a short body, and none of `secrets` in the body or headers. Messages
 * never print the body, so a leaked secret is not copied into the test output.
 */
export async function expectSearchRejected(response: APIResponse, secrets: string[] = []): Promise<void> {
  expect(response.status(), 'a rejected search answers 400').toBe(400);
  const headers = response.headers();
  const text = await response.text();
  expect(text.length, 'the error body stays short').toBeLessThan(512);
  const body = JSON.parse(text) as Record<string, unknown>;
  expect(Object.keys(body).sort(), 'error keys').toEqual(['code', 'message', 'requestId']);
  expect(body.code).toBe('INVALID_REQUEST');
  expect(body.message).toBe(apiMessages.INVALID_REQUEST);
  expect(headers['x-request-id'], 'X-Request-ID').toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  expect(body.requestId).toBe(headers['x-request-id']);
  expect(headers['cache-control'], 'Cache-Control').toBe('no-store');
  expect(headers['set-cookie'], 'a rejected search never sets a cookie').toBeUndefined();
  const headerText = JSON.stringify(headers);
  for (const [index, secret] of secrets.entries()) {
    expect(text.includes(secret), `secret ${index} is not echoed in the body`).toBe(false);
    expect(headerText.includes(secret), `secret ${index} is not echoed in a header`).toBe(false);
  }
}

/** Raw and validated anonymous search calls; a string body is sent exactly as written (for malformed JSON). */
export function searchApi(http: APIRequestContext) {
  const raw = (body: unknown, headers: Record<string, string> = {}) => sendJson(http, 'POST', searchRoute, body, headers);
  const search = async (request: SearchRequest) => expectSearchPage(await raw(request), request.page ?? 0);
  return {
    raw,
    search,
    names: async (request: SearchRequest) => (await search(request)).items.map((item) => item.name),
    ids: async (request: SearchRequest) => (await search(request)).items.map((item) => item.id),
  };
}

/** One active, priced Medicine in `categoryId` through the real staff routes; always pass `name` in `fields`. */
export function seedSearchProduct(admin: ApiActor, categoryId: string, fields: Record<string, unknown>,
                                  sellingPrice = '120.00', mrp: string | null = null): Promise<Product> {
  if (typeof fields.name !== 'string') throw new Error('seedSearchProduct needs a name');
  return activeProduct(admin, medicineDraft(categoryId, fields), sellingPrice, mrp);
}

/**
 * The SQL that inserts `count` filler Medicines into `categoryId` (E2E plan §6.4) and prints the category's Product
 * count. The inputs are checked before the schema is read and before any SQL is built; the mark appears only inside
 * the `md5` calls. Filler words use only the letters `g`–`v`.
 */
function searchCatalogSql(categoryId: string, mark: string, count: number): string {
  if (!/^[a-z]{10}$/.test(mark)) throw new Error('seedSearchCatalog accepts only a mark of 10 lower-case letters');
  if (!lowerUuid.test(categoryId)) throw new Error('seedSearchCatalog accepts only a lower-case category UUID');
  if (!Number.isInteger(count) || count < 1 || count > 2000) throw new Error('seedSearchCatalog inserts 1 to 2000 rows');
  const schema = checkedTarget('seedSearchCatalog');
  const filler = (suffix: string) =>
    `translate(substr(md5('${mark}${suffix}' || n), 1, 10), '0123456789abcdef', 'ghijklmnopqrstuv') AS ${suffix}`;
  return `INSERT INTO ${schema}.products (id, kind, name, brand_name, generic_name, manufacturer, dosage_form, sale_unit,`
    + ' description, category_id, selling_price, active, created_at, updated_at)\n'
    + "SELECT gen_random_uuid(), 'MEDICINE', initcap(w.a) || ' ' || (50 * (1 + n % 10)), initcap(w.a), w.b,\n"
    + `       initcap(w.c) || ' Pharma', 'Tablet', 'Strip of 10 tablets', NULL, '${categoryId}', 20 + n, true, now(), now()\n`
    + `FROM generate_series(1, ${count}) AS s(n)\n`
    + `CROSS JOIN LATERAL (SELECT\n    ${filler('a')},\n    ${filler('b')},\n    ${filler('c')}) w;\n`
    + `SELECT count(*) FROM ${schema}.products WHERE category_id = '${categoryId}';`;
}

/**
 * Inserts the filler Products by SQL as the cluster administrator, then bumps the catalog version; returns the
 * category's Product count afterwards.
 */
export function seedSearchCatalog(categoryId: string, mark: string, count = 480): number {
  const output = psql(searchCatalogSql(categoryId, mark, count));
  // SQL writes skip the services' catalog version bump; bump it so no cached store page keeps the old catalog (Ticket 20).
  bumpCatalogVersion();
  return Number(output.split(/\r?\n/).at(-1));
}

/** Header search box, suggestion list and `/search` page locators (E2E plan §6.5). */
export function searchUi(page: Page) {
  const form = page.getByRole('search');
  const list = page.getByRole('listbox', { name: searchCopy.suggestions, exact: true });
  const main = page.getByRole('main');
  const pagination = main.getByRole('navigation', { name: searchCopy.pagination, exact: true });
  const store = storefront(page);
  return {
    form,
    input: form.getByRole('combobox', { name: searchCopy.inputLabel, exact: true }),
    submit: form.getByRole('button', { name: searchCopy.submit, exact: true }),
    list,
    allOptions: list.getByRole('option'),
    options: list.getByRole('option').filter({ hasNotText: searchCopy.seeAll }),
    option: (name: string) => list.getByRole('option').filter({ hasText: name }),
    seeAll: list.getByRole('option', { name: searchCopy.seeAll, exact: true }),
    main,
    heading: main.getByRole('heading', { level: 1 }),
    results: main.getByRole('region', { name: searchCopy.results, exact: true }),
    cards: main.getByRole('article'),
    card: store.card,
    cardLink: store.cardLink,
    /** The card name links in DOM order (the image link is `aria-hidden`). */
    cardNames: main.getByRole('article').getByRole('link'),
    count: main.getByText(/^\d+ results?$/),
    status: main.getByRole('status'),
    alert: main.getByRole('alert'),
    category: main.getByLabel(searchCopy.category, { exact: true }),
    price: main.getByLabel(searchCopy.price, { exact: true }),
    sort: main.getByLabel(searchCopy.sort, { exact: true }),
    pagination,
    previous: pagination.getByRole('button', { name: searchCopy.previous, exact: true }),
    next: pagination.getByRole('button', { name: searchCopy.next, exact: true }),
    pageStatus: pagination.getByText(/^Page \d+ of \d+$/),
    prompt: main.getByText(searchCopy.prompt, { exact: true }),
    emptyTitle: (q: string) => main.getByText(searchCopy.emptyTitle(q), { exact: true }),
    browse: main.getByRole('link', { name: searchCopy.browseCategories, exact: true }),
    tryAgain: main.getByRole('button', { name: searchCopy.tryAgain, exact: true }),
  };
}
export type SearchUi = ReturnType<typeof searchUi>;

/**
 * Opens `path`, asserts the header search box is visible (E2E plan §2 rule 5: the predictable red reason), then the
 * document status. Returns the document response.
 */
export async function openSearch(page: Page, path = '/', status = 200) {
  const response = await page.goto(path);
  await expect(searchUi(page).input, `the header search box on ${path}`).toBeVisible();
  expect(response, `a response for ${path}`).not.toBeNull();
  expect(response!.status(), `HTTP status of ${path}`).toBe(status);
  return response!;
}

/** Clicks the header input, selects its text and types `text` key by key. */
export async function typeQuery(page: Page, text: string): Promise<void> {
  const { input } = searchUi(page);
  await input.click();
  await input.press('ControlOrMeta+a');
  if (text === '') await input.press('Backspace');
  else await input.pressSequentially(text);
}

function isSearchPost(request: Request): boolean {
  return request.method() === 'POST' && new URL(request.url()).pathname === searchRoute
    && request.url().startsWith(apiUrl);
}

/** The JSON body of a search request, or `null` when it has none or it is not JSON. */
export function searchBody(request: Request): Record<string, unknown> | null {
  try {
    const body: unknown = request.postDataJSON();
    return body !== null && typeof body === 'object' ? body as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** Waits for the response to a search POST whose body satisfies `match`. Start it before the action that sends it. */
export function searchResponseWhere(page: Page, match: (body: Record<string, unknown>) => boolean): Promise<Response> {
  return page.waitForResponse((response) => {
    const request = response.request();
    const body = isSearchPost(request) ? searchBody(request) : null;
    return body !== null && match(body);
  });
}

/** Waits for the response to the search POST whose body `q` is `q`. Start it before typing. */
export function searchResponse(page: Page, q: string): Promise<Response> {
  return searchResponseWhere(page, (body) => body.q === q);
}

export type RecordedSearch = { url: string; body: Record<string, unknown> | null; headers: Record<string, string> };

/** Records every search POST the page sends (preflights excluded). */
export function recordSearches(page: Page): { requests: RecordedSearch[]; bodies: () => (Record<string, unknown> | null)[] } {
  const requests: RecordedSearch[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith(searchRoute)) {
      requests.push({ url: request.url(), body: searchBody(request), headers: request.headers() });
    }
  });
  return { requests, bodies: () => requests.map((request) => request.body) };
}

export type SearchBarrier = { held: Promise<void>; release: () => void; settled: Promise<void> };

/**
 * Holds every search POST whose body `q` is `q` until `release()`, then forwards it and fulfils the page with the real
 * response if the page still wants it. `held` resolves when such a request reached the barrier, `settled` when its
 * handler finished. Other requests continue untouched. Call `release()` in `finally`.
 */
export async function holdSearch(page: Page, q: string): Promise<SearchBarrier> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let reached!: () => void;
  const held = new Promise<void>((resolve) => { reached = resolve; });
  let finished!: () => void;
  const settled = new Promise<void>((resolve) => { finished = resolve; });
  await page.route(apiUrl + searchRoute, async (route) => {
    const request = route.request();
    if (request.method() !== 'POST' || searchBody(request)?.q !== q) {
      await route.continue();
      return;
    }
    reached();
    await gate;
    try {
      const response = await route.fetch();
      await route.fulfill({ response });
    } catch {
      // The page cancelled the request while it was held.
    }
    finished();
  });
  return { held, release, settled };
}

/**
 * Fails the next `times` search POSTs as a network error, then lets later ones through. With `q`, only POSTs whose body
 * `q` is `q` count, so a debounced partial query cannot use up the failure.
 */
export async function failSearch(page: Page, times: number, q?: string): Promise<void> {
  let remaining = times;
  await page.route(apiUrl + searchRoute, async (route) => {
    const request = route.request();
    if (request.method() === 'POST' && remaining > 0 && (q === undefined || searchBody(request)?.q === q)) {
      remaining -= 1;
      await route.abort('failed');
      return;
    }
    await route.continue();
  });
}

/** The parsed `sessionStorage['mediwish.search']` entry, or `null` when absent. */
export function storedSearch(page: Page): Promise<StoredSearch | null> {
  return page.evaluate((key) => {
    const raw = sessionStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw) as StoredSearch;
  }, searchStorageKey);
}

/** Resolves after two animation frames, so React has painted a response already delivered. Not a timed wait. */
export function settle(page: Page): Promise<void> {
  return page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
}

/** Every visible link, button, input and select inside `scopes` is at least 44 px tall. */
export async function expectTallTargets(scopes: Locator[]): Promise<void> {
  for (const scope of scopes) {
    for (const control of await scope.locator('a[href], button, input, select').all()) {
      if (!await control.isVisible()) continue;
      const box = await control.boundingBox();
      const name = (await control.getAttribute('aria-label')) ?? (await control.getAttribute('id'))
        ?? (await control.innerText()).trim();
      expect(box, `a measurable target for "${name}"`).not.toBeNull();
      expect(box!.height, `44 px minimum height for "${name}"`).toBeGreaterThanOrEqual(44);
    }
  }
}

/** Whether the element shows the designed focus ring: a solid outline of at least 3 px in `rgb(227, 155, 46)`. */
export function hasFocusRing(locator: Locator): Promise<boolean> {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element);
    return style.outlineStyle === 'solid' && Number.parseFloat(style.outlineWidth) >= 3
      && style.outlineColor === 'rgb(227, 155, 46)';
  });
}

/** Regex-escapes text. */
export function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The text a suggestion row for `card` starts with: the name, then the generic name and Sale Unit joined by " · " (the
 * Sale Unit alone for Equipment). Used to compare suggestion rows with an API page in order.
 */
export function suggestionPattern(card: Pick<PublicCard, 'name' | 'genericName' | 'saleUnit'>): RegExp {
  const meta = card.genericName ? `${card.genericName} · ${card.saleUnit}` : card.saleUnit;
  return new RegExp(`^\\s*${escaped(card.name)}\\s*${escaped(meta)}`);
}

/** The URL is exactly `frontendUrl + path`, with no query or fragment. */
export function expectExactPath(page: Page, path: string): void {
  const url = new URL(page.url());
  expect(url.pathname, 'path').toBe(path);
  expect(url.search, 'no query string').toBe('');
  expect(url.hash, 'no fragment').toBe('');
}

/** The selected option's visible label of a native select. */
export function selectedLabel(select: Locator): Promise<string | null> {
  return select.evaluate((element) => (element as HTMLSelectElement).selectedOptions[0]?.label ?? null);
}
