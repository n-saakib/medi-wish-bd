import { createServer } from 'node:http';
import { once } from 'node:events';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  expect, type APIRequestContext, type APIResponse, type Browser, type BrowserContext, type Page, type Response,
} from '@playwright/test';
import { apiLog, expectPublicJson, lowerUuid } from './storefrontSupport';
import { assertAwayFromDhakaMidnight, dateOffset, dhakaToday } from './discountSupport';
import { apiUrl, cachedSitePort, checkedTarget, psql } from './testApi';
import { startStorefront } from './storefrontServer';

/**
 * Ticket 20 (cached catalog views) end-to-end helpers: the test-owned contract of `GET /api/catalog/version`, version
 * bump assertions, a counting API adapter with failure modes, the cached second site on port 3118, header and log
 * checks, and the fetch-cache location check. Not a spec. The pure helpers are unit-tested in
 * `tests/catalogCacheSupport.test.ts`.
 */

export const versionPath = '/api/catalog/version';
export type CatalogVersion = { generation: string; version: string; businessDate: string };
/** Sorted, as `Object.keys(body).sort()` is compared. */
const catalogVersionKeys = ['businessDate', 'generation', 'version'];
const versionDigits = /^(0|[1-9][0-9]{0,18})$/;

/** The validated anonymous version read: public JSON headers, exactly three fields, today's Dhaka date. */
export async function catalogVersion(http: APIRequestContext): Promise<CatalogVersion> {
  assertAwayFromDhakaMidnight();
  const body = await expectPublicJson<CatalogVersion>(await http.get(versionPath));
  expect(Object.keys(body).sort(), 'catalog version keys').toEqual(catalogVersionKeys);
  expect(body.generation, 'generation is a lower-case UUID').toMatch(lowerUuid);
  expect(body.version, 'version is a decimal string').toMatch(versionDigits);
  expect(body.businessDate, 'businessDate is the Dhaka date').toBe(dhakaToday());
  return body;
}

export function versionNumber(view: CatalogVersion): bigint {
  return BigInt(view.version);
}

/** Reads the version, runs `action`, reads again: same generation, and the version moved by exactly `by`. */
export async function expectBump(http: APIRequestContext, action: () => Promise<unknown>, by: 0 | 1 | 2,
                                 label: string): Promise<void> {
  const before = await catalogVersion(http);
  await action();
  const after = await catalogVersion(http);
  expect(after.generation, `${label}: same generation`).toBe(before.generation);
  expect(versionNumber(after) - versionNumber(before), label).toBe(BigInt(by));
}

/** The existing 500 envelope (`apiMessages` has no `INTERNAL_ERROR`, so `expectApiError` cannot check it). */
export async function expectInternalError(response: APIResponse): Promise<void> {
  expect(response.status(), await response.text()).toBe(500);
  const body = await response.json() as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(['code', 'message', 'requestId']);
  expect(body.code).toBe('INTERNAL_ERROR');
  expect(body.message).toBe('The request could not be completed.');
  expect(body.requestId).toBe(response.headers()['x-request-id']);
  expect(response.headers()['cache-control']).toBe('no-store');
}

/**
 * Bumps the catalog version after a test helper wrote catalog rows with SQL, which bypasses the services' own bump
 * (for example `seedSearchCatalog` inserting Products, `backdateDiscount` moving a Discount). Returns `false` and does nothing while `catalog_version` does not exist (before Ticket 20), so existing
 * suites stay green; otherwise bumps the single row and throws unless exactly one row was updated.
 */
export function bumpCatalogVersion(): boolean {
  const schema = checkedTarget('bumpCatalogVersion');
  if (psql(`SELECT to_regclass('${schema}.catalog_version') IS NOT NULL;`) !== 't') return false;
  const updated = psql(`UPDATE ${schema}.catalog_version SET version = version + 1, updated_at = now() WHERE id = 1`
    + ' RETURNING version;').split(/\r?\n/).filter((line) => line.trim() !== '');
  if (updated.length !== 1) throw new Error(`bumpCatalogVersion updated ${updated.length} rows, expected 1`);
  return true;
}

/** A position in the API log (it only grows during a run). */
export function apiLogMark(): number {
  return apiLog().length;
}

const correlationFields = ['requestId', 'traceId', 'spanId', 'trace', 'span'];

/** The API log lines written since `mark`: ECS JSON objects without correlation fields, or the raw text. */
export function apiLogEntriesSince(mark: number): Array<Record<string, unknown> | string> {
  return apiLog().slice(mark).split(/\r?\n/).filter((line) => line.trim() !== '').map((line) => {
    try {
      const entry = JSON.parse(line) as unknown;
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return line;
      const record = { ...(entry as Record<string, unknown>) };
      for (const field of correlationFields) delete record[field];
      return record;
    } catch {
      return line;
    }
  });
}

/**
 * The window holds at least one log entry (so an empty or unread log cannot pass), and no entry names this test's ids
 * or names, a cache key, an API path, a token, or (in `message`) the catalog.
 */
export function expectNoCatalogLeak(entries: Array<Record<string, unknown> | string>,
                                    forbidden: { ids: string[]; names: string[] }, label: string): void {
  expect(entries.length, `${label}: the window holds at least one log entry`).toBeGreaterThan(0);
  entries.forEach((entry, index) => {
    const text = typeof entry === 'string' ? entry : JSON.stringify(entry);
    for (const id of forbidden.ids) expect(text.includes(id), `${label} line ${index}: an id`).toBe(false);
    for (const name of forbidden.names) expect(text.includes(name), `${label} line ${index}: a name`).toBe(false);
    for (const marker of ['cv=', '/api/', 'Bearer']) {
      expect(text.includes(marker), `${label} line ${index}: ${marker}`).toBe(false);
    }
    const message = typeof entry === 'string' ? entry : String(entry.message ?? '');
    expect(/catalog/i.test(message), `${label} line ${index}: catalog text in the message`).toBe(false);
  });
}

/** The one log line the site's own code writes (E9). */
const versionWarn = 'catalog version unavailable; serving uncached';

/**
 * Exactly `warnings` lines of site output mention the catalog version, each exactly the E9 WARN. Next's own
 * `Failed to set fetch cache` line is outside the rule (it prints the fetch URL) and does not fail the check.
 */
export function expectSiteLog(output: string, warnings: 0 | 1, label: string): void {
  const lines = output.split(/\r?\n/).filter((line) => line.includes('catalog version'));
  expect(lines.length, `${label}: catalog version log lines`).toBe(warnings);
  for (const line of lines) expect(line.trim(), `${label}: the WARN has nothing appended`).toBe(versionWarn);
}

/** A lower-case canonical UUID path segment (`lowerUuid` without its anchors). */
const idSegment = lowerUuid.source.slice(1, -1);

/** The five cached reads (Ticket 49 adds Most Sold to the four of Tickets 17 and 18), by pathname. */
const cachedReadPatterns = {
  categories: /^\/api\/categories$/,
  categoryPage: new RegExp(`^/api/categories/${idSegment}/products$`),
  product: new RegExp(`^/api/products/${idSegment}$`),
  offers: /^\/api\/discounted-products$/,
  mostSold: /^\/api\/most-sold-products$/,
} as const;

/**
 * Whether a `Cache-Control` value keeps a response out of shared caches: a `no-store` or `private` directive and no
 * `public`, `s-maxage` or `immutable`. Directives are compared case-insensitively.
 */
export function isPrivateCacheControl(value: string | null): boolean {
  if (value === null) return false;
  const directives = value.split(',').map((part) => part.trim().toLowerCase().split('=')[0].trim())
    .filter((part) => part !== '');
  if (directives.some((name) => name === 'public' || name === 's-maxage' || name === 'immutable')) return false;
  return directives.includes('no-store') || directives.includes('private');
}

export function expectPrivate(response: APIResponse | Response, label: string): void {
  const value = response.headers()['cache-control'] ?? null;
  expect(isPrivateCacheControl(value), `${label}: ${value}`).toBe(true);
}

export type ApiPathKind = 'version' | 'categories' | 'categoryPage' | 'product' | 'offers' | 'mostSold' | 'price' | 'search'
  | 'image' | 'other';

/** The kind of an API pathname, as the adapter counts it. Upper-case ids are `other` (the site never sends them). */
export function classifyApiPath(pathname: string): ApiPathKind {
  if (pathname === versionPath) return 'version';
  if (pathname === '/api/products/search') return 'search';
  for (const [kind, pattern] of Object.entries(cachedReadPatterns)) {
    if (pattern.test(pathname)) return kind as ApiPathKind;
  }
  if (new RegExp(`^/api/products/${idSegment}/price$`).test(pathname)) return 'price';
  if (/^\/api\/public\/product-images\//.test(pathname)) return 'image';
  return 'other';
}

/** The `cv` key of a query string (`generation.version.businessDate`), or null when absent or malformed. */
export function parseCv(search: string): CatalogVersion | null {
  const value = new URLSearchParams(search).get('cv');
  if (value === null) return null;
  const match = /^([0-9a-f-]{36})\.(\d{1,19})\.(\d{4}-\d{2}-\d{2})$/.exec(value);
  return match ? { generation: match[1], version: match[2], businessDate: match[3] } : null;
}

/** p50 (lower median of the sorted samples), max and count; throws on no samples. */
export function summarize(samples: number[]): { p50: number; max: number; n: number } {
  if (samples.length === 0) throw new Error('summarize needs at least one sample');
  const sorted = [...samples].sort((a, b) => a - b);
  return { p50: sorted[Math.floor((sorted.length - 1) / 2)], max: sorted[sorted.length - 1], n: sorted.length };
}

export type CatalogAdapterMode = 'pass' | 'version-500' | 'version-malformed' | 'version-down' | 'version-slow'
  | 'date-shift' | 'product-malformed' | 'down';
export type SeenRequest = {
  method: string; kind: ApiPathKind;
  /** The request path without its query (synthetic ids only), so a case can count one Product's reads. */
  path: string;
  cv: ReturnType<typeof parseCv>;
  /** Whether the query had a `cv` parameter at all, well-formed or not (`cv` is null for a malformed one). */
  cvPresent: boolean;
  authorization: boolean; cookie: boolean;
};
export const adapterRequestId = '20000000-0000-4000-8000-000000000020';

/**
 * A loopback stand-in for the API that records every request (method, path and its kind, `cv`, and only whether an
 * `Authorization` or `Cookie` header was present) before acting on its mode, then forwards a GET to `upstream` or fails
 * the version read, a Product read, or everything. Forwarding sends only the method and `Accept` (no request body: the
 * site's catalog reads are GETs). Each request uses the mode and `version-slow` delay current when it arrived. A
 * delayed `version-slow` read is not forwarded, and no answer is written, once its client has disconnected or the
 * adapter is closing.
 */
export async function startCatalogAdapter(options: { upstream?: string; slowMs?: number } = {}) {
  const upstream = options.upstream ?? apiUrl;
  let slowMs = options.slowMs ?? 5_000;
  let mode: CatalogAdapterMode = 'pass';
  let seen: SeenRequest[] = [];
  // Aborted by `close()`, so a delayed `version-slow` forward never fetches after teardown.
  const closing = new AbortController();
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', upstream);
    const kind = classifyApiPath(url.pathname);
    seen.push({
      method: request.method ?? 'GET', kind, path: url.pathname, cv: parseCv(url.search), cvPresent: url.searchParams.has('cv'),
      authorization: request.headers.authorization !== undefined, cookie: request.headers.cookie !== undefined,
    });
    const current = mode;
    const delay = slowMs;
    // 'close' before the answer is written means the client went away (for example, the site's version timeout).
    let clientGone = false;
    response.on('close', () => { clientGone = true; });
    if (current === 'down') {
      request.socket.destroy();
      return;
    }
    const json = (status: number, body: string) => {
      response.writeHead(status, { 'Content-Type': 'application/json', 'X-Request-ID': adapterRequestId,
        'Cache-Control': 'no-store' });
      response.end(body);
    };
    if (kind === 'version' && current === 'version-500') {
      return json(500, JSON.stringify({ code: 'INTERNAL_ERROR', message: 'x', requestId: adapterRequestId }));
    }
    if (kind === 'version' && current === 'version-malformed') return json(200, JSON.stringify({ version: 'x' }));
    if (kind === 'version' && current === 'version-down') {
      request.socket.destroy();
      return;
    }
    if (kind === 'product' && current === 'product-malformed') return json(200, 'not json');
    void (async () => {
      try {
        if (kind === 'version' && current === 'version-slow') {
          await new Promise((resolve) => setTimeout(resolve, delay));
          if (closing.signal.aborted || clientGone || response.destroyed) {
            request.socket.destroy();
            return;
          }
        }
        const answer = await fetch(upstream + (request.url ?? '/'),
          { method: request.method, headers: { Accept: request.headers.accept ?? '*/*' }, signal: closing.signal });
        const headers: Record<string, string> = {};
        for (const name of ['content-type', 'x-request-id', 'cache-control']) {
          const value = answer.headers.get(name);
          if (value !== null) headers[name] = value;
        }
        let body = Buffer.from(await answer.arrayBuffer());
        if (kind === 'version' && current === 'date-shift' && answer.status === 200) {
          const view = JSON.parse(body.toString('utf8')) as Record<string, unknown>;
          if (typeof view.businessDate === 'string') view.businessDate = dateOffset(view.businessDate, 1);
          body = Buffer.from(JSON.stringify(view), 'utf8');
        }
        if (clientGone || response.destroyed) return;
        response.writeHead(answer.status, headers);
        response.end(body);
      } catch {
        request.socket.destroy();
      }
    })();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The catalog API adapter did not bind a TCP port');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    mode: (next: CatalogAdapterMode) => { mode = next; },
    /** Sets how long `version-slow` holds a version read from now on (the default is `slowMs`, 5 s). */
    versionDelay: (ms: number) => { slowMs = ms; },
    seen: () => [...seen],
    reads: (kind: ApiPathKind) => seen.filter((entry) => entry.kind === kind).length,
    reset: () => { seen = []; },
    close: () => new Promise<void>((resolve, reject) => {
      closing.abort();
      server.closeAllConnections();
      server.close((error) => (error ? reject(error) : resolve()));
    }),
  };
}
export type CatalogAdapter = Awaited<ReturnType<typeof startCatalogAdapter>>;

/**
 * The cached second site: `next start` from the main run's build on 3118, reading the API through `adapterOrigin`.
 * The browser still calls the real API (build-time `NEXT_PUBLIC_MEDI_WISH_API_URL`); sign-in and search work on 3118
 * only because the test API's CORS list includes it (`testApi.ts`).
 */
export function startCachedSite(adapterOrigin: string) {
  return startStorefront(cachedSitePort, adapterOrigin);
}
export type CachedSite = Awaited<ReturnType<typeof startCachedSite>>;

/** A browser context whose relative URLs resolve on `site` (sign-in helpers open `/sign-in` there); caller closes it. */
export function siteContext(browser: Browser, site: { origin: string }) {
  return browser.newContext({ baseURL: site.origin });
}

/** The synthetic credentials `probeSiteCredentials` makes a browser send to the cached site. */
export const credentialProbe = { cookie: 'mw_t20_probe', authorization: 'Bearer probe' } as const;

/**
 * Makes `context` send a synthetic cookie and `Authorization: Bearer probe` with every site request under `/products/`
 * (Product pages and their RSC requests), and records the headers each such request actually carried once it finished.
 * Both are scoped to that path: the cookie by its `path` (so the API, under `/api`, never receives it and the session
 * cookies are untouched), the header by a route (so the app's own Bearer calls to the API keep their token).
 * `sent()` counts those requests and the ones that carried both, so a "the adapter saw no credentials" check cannot
 * pass because the browser never sent any.
 */
export async function probeSiteCredentials(context: BrowserContext, site: { origin: string }) {
  const probed = (url: URL) => url.origin === site.origin && url.pathname.startsWith('/products/');
  await context.addCookies([{
    name: credentialProbe.cookie, value: 'synthetic', domain: new URL(site.origin).hostname, path: '/products',
  }]);
  await context.route(probed, (route) => route.continue({
    headers: { ...route.request().headers(), authorization: credentialProbe.authorization },
  }));
  const carried: Promise<boolean>[] = [];
  context.on('requestfinished', (request) => {
    if (!probed(new URL(request.url()))) return;
    carried.push(request.allHeaders().then((headers) => headers.authorization === credentialProbe.authorization
      && (headers.cookie ?? '').split(/;\s*/).some((pair) => pair.startsWith(`${credentialProbe.cookie}=`)))
      .catch(() => false));
  });
  return {
    sent: async () => {
      const results = await Promise.all(carried);
      return { requests: results.length, withBoth: results.filter(Boolean).length };
    },
  };
}

/** Asserts the browser really sent the probe credentials to the site, and the adapter saw no credentials at all. */
export async function expectCredentialsStopAtSite(probe: Awaited<ReturnType<typeof probeSiteCredentials>>,
                                                  adapter: Pick<CatalogAdapter, 'seen'>, label: string): Promise<void> {
  const sent = await probe.sent();
  expect(sent.withBoth, `${label}: the browser sent the probe cookie and Authorization to the site`).toBeGreaterThan(0);
  for (const request of adapter.seen()) {
    expect([request.authorization, request.cookie], `${label}: ${request.kind} from the site carries no credentials`)
      .toEqual([false, false]);
  }
}

/** The header shows `username` linking to `/account`, so a step cannot silently run as a guest. */
export async function expectSignedIn(page: Page, username: string): Promise<void> {
  await expect(page.getByRole('banner').getByRole('link', { name: username, exact: true })).toHaveAttribute('href', '/account');
}

/**
 * Waits for network idle, then for a 2 s window with no new adapter request: catches late reads (prefetch, metadata)
 * and lets Next's background fetch-cache write finish before the next load.
 */
export async function settleSite(page: Page, adapter: Pick<CatalogAdapter, 'seen'>): Promise<void> {
  await page.waitForLoadState('networkidle');
  let previous = -1;
  await expect.poll(() => {
    const now = adapter.seen().length;
    const quiet = now === previous;
    previous = now;
    return quiet;
  }, { message: 'the site stopped reading the API', intervals: [2_000], timeout: 10_000 }).toBe(true);
}

/** How many reads of `kind` the adapter saw for `open()` followed by `settleSite`. */
export async function loadCount(page: Page, open: () => Promise<unknown>,
                                adapter: Pick<CatalogAdapter, 'seen' | 'reads'>, kind: ApiPathKind): Promise<number> {
  return (await loadCounts(page, open, adapter, [kind]))[kind];
}

/** `loadCount` for several kinds at once: the read delta of each kind around `open()` and `settleSite`. */
export async function loadCounts<K extends ApiPathKind>(page: Page, open: () => Promise<unknown>,
                                                        adapter: Pick<CatalogAdapter, 'seen' | 'reads'>,
                                                        kinds: readonly K[]): Promise<Record<K, number>> {
  const before = kinds.map((kind) => adapter.reads(kind));
  await open();
  await settleSite(page, adapter);
  return Object.fromEntries(kinds.map((kind, index) => [kind, adapter.reads(kind) - before[index]])) as Record<K, number>;
}

/** Where `next start` would write the fetch cache to disk (U5 says it never does). */
const fetchCacheDirectory = path.join(import.meta.dirname, '../../.next/cache/fetch-cache');

/** Files under the fetch-cache directory modified at or after `sinceMs`; `[]` when the directory does not exist. */
export function fetchCacheFilesSince(sinceMs: number): string[] {
  if (!existsSync(fetchCacheDirectory)) return [];
  const files: string[] = [];
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (statSync(full).mtimeMs >= sinceMs) files.push(full);
    }
  };
  walk(fetchCacheDirectory);
  return files;
}
