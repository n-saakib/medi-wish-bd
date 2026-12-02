import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import path from 'node:path';
import { expect, type APIRequestContext, type APIResponse, type Locator, type Page } from '@playwright/test';
import { activeProduct, medicineDraft, type ApiActor, type Product } from './catalogSupport';
import { allDiscounts, assertAwayFromDhakaMidnight, dateOffset, dhakaToday, discountApi, type Discount } from './discountSupport';
import { expectPublicCard, expectPublicJson, paisa, type PublicCard, type PublicPriceView } from './storefrontSupport';
import { apiUrl, checkedTarget, psql } from './testApi';

/**
 * Ticket 18 (homepage Offers) end-to-end helpers: the test-owned contract of `GET /api/discounted-products`, a reset to
 * zero active Discounts through the Admin API, Offers locators and card facts, and a controlled API adapter with a
 * second `next start` for the failure cases. No price calculator: specs hold expected prices as literals. Not a spec.
 */

export const offersPath = '/api/discounted-products';
/** U-1: at most five cards. */
const offersLimit = 5;
const offersHeading = 'Offers';
export type DiscountedProducts = { items: PublicCard[] };

/** Negative when `a` saves the bigger share of its selling price (D-5); exact integer cross-multiplication. */
export function savingCompare(a: PublicPriceView, b: PublicPriceView): number {
  const left = paisa(b.saving) * paisa(a.sellingPrice);
  const right = paisa(a.saving) * paisa(b.sellingPrice);
  return left < right ? -1 : left > right ? 1 : 0;
}

/** U-2 without the id key: every neighbour pair by saving share, then by lower-case name (equal names count as ordered). */
export function inOffersOrder(items: PublicCard[]): boolean {
  return items.every((item, index) => {
    if (index === 0) return true;
    const previous = items[index - 1];
    const share = savingCompare(previous.price, item.price);
    return share < 0 || (share === 0 && previous.name.toLowerCase() <= item.name.toLowerCase());
  });
}

/** The raw offers read, without assertions; `suffix` is appended to the path (query strings). */
export function offersRead(http: APIRequestContext, suffix = '', headers: Record<string, string> = {}): Promise<APIResponse> {
  return http.get(offersPath + suffix, { headers });
}

/** A validated offers read: public headers, `{items}` only, at most five public cards, all discounted, unique, in order. */
export async function discountedProducts(http: APIRequestContext): Promise<PublicCard[]> {
  const body = await expectPublicJson<DiscountedProducts>(await offersRead(http));
  expect(Object.keys(body)).toEqual(['items']);
  expect(Array.isArray(body.items)).toBe(true);
  expect(body.items.length).toBeLessThanOrEqual(offersLimit);
  body.items.forEach(expectPublicCard);
  for (const item of body.items) expect(item.price.discount, `a discount on ${item.id}`).not.toBeNull();
  expect(new Set(body.items.map((item) => item.id)).size).toBe(body.items.length);
  expect(inOffersOrder(body.items), 'offers in saving-share, then name order').toBe(true);
  return body.items;
}

/**
 * Starts a test from zero active offers: ends every date-active Discount through the Admin API (the real "End now").
 * Does not read the offers route, so it works before the feature exists.
 */
export async function resetOffers(admin: ApiActor): Promise<void> {
  assertAwayFromDhakaMidnight();
  for (const discount of await allDiscounts(admin, 'ACTIVE')) await discountApi(admin).end(discount);
  expect((await discountApi(admin).list('ACTIVE', 0, 1)).counts.active, 'no active Discount after the reset').toBe(0);
}

/** Moves a Discount to yesterday only (expired), which the API refuses; checked SQL in this run's schema. */
export function backdateDiscount(discount: Discount): void {
  const schema = checkedTarget('backdateDiscount');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(discount.id)) {
    throw new Error('backdateDiscount accepts only a lower-case UUID');
  }
  const yesterday = dateOffset(dhakaToday(), -1);
  psql(`UPDATE ${schema}.discounts SET starts_on = '${yesterday}', ends_on = '${yesterday}' WHERE id = '${discount.id}';`);
}

/** An active, priced Medicine (generic `Paracetamol`, Sale Unit `Strip of 10 tablets`) named `name`. */
export function offerProduct(admin: ApiActor, categoryId: string, name: string, sellingPrice: string,
                             mrp: string | null = null): Promise<Product> {
  return activeProduct(admin, medicineDraft(categoryId, { name }), sellingPrice, mrp);
}

/** The homepage Offers section (contract: `section#offers` named by its "Offers" h2). */
export function homeOffers(page: Page) {
  const section = page.locator('main section#offers');
  const cards = section.getByRole('article');
  return {
    section,
    region: page.getByRole('main').getByRole('region', { name: offersHeading, exact: true }),
    heading: section.getByRole('heading', { level: 2, name: offersHeading, exact: true }),
    cards,
    card: (name: string) => cards.filter({ has: page.getByRole('link', { name, exact: true }) }),
    nameLinks: section.locator('article a.name'),
    imageLinks: section.locator('article a.product-card-image-link'),
  };
}

/** What a Customer reads on one product card; `null` where the element is absent. */
export type CardFacts = {
  name: string; href: string; generic: string | null; unit: string; price: string; was: string | null;
  badge: string | null; mrp: string | null;
};

/** The facts of one card (home or category page); whitespace collapsed, the struck price without its sr-only prefix. */
export function cardFacts(card: Locator): Promise<CardFacts> {
  return card.evaluate((article) => {
    const text = (selector: string) => {
      const element = article.querySelector(selector);
      return element ? (element.textContent ?? '').replace(/\s+/g, ' ').trim() : null;
    };
    return {
      name: text('a.name') ?? '',
      href: article.querySelector('a.name')?.getAttribute('href') ?? '',
      generic: text('.generic'),
      unit: text('.unit') ?? '',
      price: text('.price') ?? '',
      was: /৳[\d,.]+$/.exec(text('s.price-was') ?? '')?.[0] ?? null,
      badge: text('.badge-sale'),
      mrp: text('.mrp-label'),
    };
  });
}

/** Exactly `expected.length` Offers cards with these facts, in DOM order. */
export async function expectOffers(page: Page, expected: CardFacts[]): Promise<void> {
  const { cards } = homeOffers(page);
  await expect(cards).toHaveCount(expected.length);
  const facts: CardFacts[] = [];
  for (let index = 0; index < expected.length; index += 1) facts.push(await cardFacts(cards.nth(index)));
  expect(facts).toEqual(expected);
}

export type OffersMode = 'pass' | '500' | '404' | 'malformed' | 'wrong-shape' | 'down';

/**
 * A loopback stand-in for the API: every path is forwarded to the run's API, except that `mode` can fail only the
 * offers read (`500`, correlated `404`, malformed JSON, wrong shape) or the whole API (`down` drops every connection).
 */
export async function startOffersAdapter() {
  let mode: OffersMode = 'pass';
  let reads = 0;
  const requestId = '18000000-0000-4000-8000-000000000019';
  const server = createServer((request, response) => {
    if (mode === 'down') {
      request.socket.destroy();
      return;
    }
    const url = request.url ?? '/';
    const isOffers = new URL(url, apiUrl).pathname === offersPath;
    if (isOffers) reads += 1;
    const json = (status: number, body: string) => {
      response.writeHead(status, { 'Content-Type': 'application/json', 'X-Request-ID': requestId, 'Cache-Control': 'no-store' });
      response.end(body);
    };
    if (isOffers && mode === '500') return json(500, JSON.stringify({ code: 'INTERNAL_ERROR', message: 'x', requestId }));
    if (isOffers && mode === '404') {
      return json(404, JSON.stringify({ code: 'NOT_FOUND', message: 'The requested resource was not found.', requestId }));
    }
    if (isOffers && mode === 'malformed') return json(200, 'not json');
    if (isOffers && mode === 'wrong-shape') return json(200, JSON.stringify({ items: 'nope' }));
    void (async () => {
      try {
        const upstream = await fetch(apiUrl + url, { method: request.method, headers: { Accept: request.headers.accept ?? '*/*' } });
        const headers: Record<string, string> = {};
        for (const name of ['content-type', 'x-request-id', 'cache-control']) {
          const value = upstream.headers.get(name);
          if (value !== null) headers[name] = value;
        }
        response.writeHead(upstream.status, headers);
        response.end(Buffer.from(await upstream.arrayBuffer()));
      } catch {
        request.socket.destroy();
      }
    })();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The offers API adapter did not bind a TCP port');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    mode: (next: OffersMode) => { mode = next; },
    offersReads: () => reads,
    close: () => new Promise<void>((resolve, reject) => {
      server.closeAllConnections();
      server.close((error) => (error ? reject(error) : resolve()));
    }),
  };
}

/** Whether something accepts TCP connections on 127.0.0.1:`port`. */
function listening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.setTimeout(2_000);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
    socket.once('error', () => { socket.destroy(); resolve(false); });
  });
}

/**
 * A second `next start` from the main run's production build on `port`, reading the API at `apiOrigin`. Refuses a busy
 * port; `stop` ends the process tree and waits until the port is free. If the server never answers, the tree is ended
 * before the error is rethrown, so no `next start` is left holding the port.
 */
export async function startStorefront(port: number, apiOrigin: string) {
  const origin = `http://127.0.0.1:${port}`;
  if (await listening(port)) throw new Error(`Port ${port} is already in use; another run or process holds it`);
  let output = '';
  const child = spawn(process.execPath,
    ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
      cwd: path.join(import.meta.dirname, '../..'),
      env: { ...process.env, MEDI_WISH_SERVER_API_URL: apiOrigin, MEDI_WISH_SITE_URL: origin },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  const collect = (chunk: Buffer) => { output = (output + chunk.toString('utf8')).slice(-8_192); };
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);
  const exited = once(child, 'exit').then(([code]) => {
    throw new Error(`The storefront on ${origin} exited early (code ${String(code)}): ${output}`);
  });
  exited.catch(() => undefined);
  const answers = async () => {
    try {
      await fetch(`${origin}/`, { redirect: 'manual', signal: AbortSignal.timeout(5_000) });
      return true;
    } catch {
      return false;
    }
  };
  const stop = async () => {
    if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, 'exit');
      if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(child.pid, 'SIGTERM');
      await stopped;
    }
    await expect.poll(() => listening(port), { message: `port ${port} is free again`, timeout: 15_000 }).toBe(false);
  };
  try {
    await Promise.race([
      expect.poll(answers, { message: `the storefront answers on ${origin}`, timeout: 60_000, intervals: [250, 500, 1_000] })
        .toBe(true),
      exited,
    ]);
  } catch (error) {
    await stop();
    throw error;
  }
  return { origin, stop };
}
