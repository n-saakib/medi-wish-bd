import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type APIResponse, type Locator, type Page, type Request, type Response } from '@playwright/test';
import {
  activeProduct, apiMessages, getProduct, medicineDraft, priceProduct, sendJson, test as catalogTest, updateProduct,
  type ApiActor, type Product,
} from './catalogSupport';
import { ProfileApi } from './profileSupport';
import { copyText, escaped, word } from './searchSupport';
import {
  expectPublicImage, expectPublicJson, expectPublicPrice, lowerUuid, taka, type PublicCard, type PublicImage,
  type PublicPriceView,
} from './storefrontSupport';
import { signIn, type Customer } from './support';
import { apiUrl, checkedTarget, psql } from './testApi';

/**
 * Ticket 24 (account cart) helpers are in the second half of this file, from `accountCartRoute` on.
 *
 * Ticket 23 (guest cart) end-to-end helpers: the test-owned quote contract of `POST /api/cart/quote` (plan §4.1–4.2), its
 * guards, a raw anonymous quote client, the stored-cart format `mediwish.cart` (E7), quote barriers and recorders, and
 * page locators for the card stepper, the Product page form, the header cart link and `/cart` (plan §4.6–4.7).
 * Independent of production code, so a drift fails here. Not a spec.
 *
 * Privacy: Product ids, names and request bodies never go into a title, log line or URL built here.
 */

export const cartRoute = '/api/cart/quote';
export const cartPath = '/cart';
export const cartStorageKey = 'mediwish.cart';
/** D2: Sale Units per line and lines per cart. */
export const maxQuantity = 99;
export const maxLines = 50;
/** E14: the public JSON body limit the quote shares with search. */
export const bodyLimitBytes = 16 * 1024;

/** The English copy of namespace `cart` in `messages/en.json` (plan §4.7). Match apostrophes with `copyText`. */
export const cartCopy = {
  title: 'Cart',
  add: 'Add',
  addLabel: (name: string) => `Add ${name} to cart`,
  addToCart: 'Add to cart',
  added: 'Added to cart.',
  viewCart: 'View cart',
  quantity: 'Quantity',
  quantityInvalid: 'Enter a quantity from 1 to 99.',
  decrease: (name: string) => `Decrease quantity of ${name}`,
  increase: (name: string) => `Increase quantity of ${name}`,
  remove: (name: string) => `Remove ${name}`,
  capped: (saleUnit: string) => `You can add up to 99 of ${saleUnit}.`,
  full: 'Your cart can have up to 50 different Products.',
  empty: 'Your cart is empty',
  startShopping: 'Start shopping',
  loading: 'Updating prices…',
  quoteFailed: 'We couldn\'t update prices. Try again.',
  retry: 'Try again',
  priceChanged: (name: string, price: string, previous: string) => `${name} is now ${price} (was ${previous}).`,
  unavailable: 'This Product is no longer available. Remove it from your cart.',
  items: 'Items',
  youSave: 'You save',
  unitPrice: (saleUnit: string, price: string) => `${saleUnit} · ${price}`,
  headerLink: 'Cart',
  headerCount: (count: number) => `Cart, ${count === 1 ? '1 Product' : `${count} Products`}`,
  // Ticket 24 (plan §4.8). Match the strings with an apostrophe through `copyText`.
  signInToSave: 'Sign in to save your cart',
  signInLink: 'Sign in',
  loadFailed: 'We couldn\'t load your cart. Try again.',
  updateFailed: 'We couldn\'t update your cart. Try again.',
  mergeFailed: 'We couldn\'t add the Products from this device to your cart. Try again.',
  mergeCapped: (saleUnit: string, name: string) => `You can have up to 99 of ${saleUnit}, so ${name} is now 99.`,
  mergeFull: (name: string) => `Your cart is full, so ${name} was not added.`,
  mergeUnavailable: (name: string) => `${name} is no longer available and was not added.`,
  closing: 'Your account is closing, so your cart can\'t be changed.',
  unknownProduct: 'A Product in your cart',
} as const;

/** Wording the cart must never show (no stock, reservation or holding of Products; U-F46). */
export const reservationWords = /stock|reserve|hold/i;

export type QuoteRequestLine = { productId: string; quantity: number };
export type CartProduct = { name: string; genericName: string | null; saleUnit: string; image: PublicImage | null };
export type CartLine = {
  productId: string; quantity: number; status: 'AVAILABLE' | 'UNAVAILABLE'; product: CartProduct | null;
  price: PublicPriceView | null; lineTotal: string | null; lineSaving: string | null;
};
export type CartSummary = { items: string; saving: string; availableLines: number; unavailableLines: number };
export type CartQuote = { lines: CartLine[]; summary: CartSummary; pricedOn: string };
export type StoredLine = { productId: string; quantity: number; seenPrice: string; name: string; saleUnit: string };
/** Ticket 24 E3: every write is `v: 2` with a `mergeId`; a `v: 1` value (no `mergeId`) is still read. */
export type StoredCart = { v: 1 | 2; mergeId?: string; lines: StoredLine[] };

/** Exact sorted key sets of §4.2; an UNAVAILABLE line keeps every key with an explicit `null`. */
export const cartQuoteKeys = ['lines', 'pricedOn', 'summary'];
export const cartLineKeys = ['lineSaving', 'lineTotal', 'price', 'product', 'productId', 'quantity', 'status'];
export const cartProductKeys = ['genericName', 'image', 'name', 'saleUnit'];
export const cartSummaryKeys = ['availableLines', 'items', 'saving', 'unavailableLines'];
export const storedLineKeys = ['name', 'productId', 'quantity', 'saleUnit', 'seenPrice'];

/** E11: line and summary money may exceed the 7-digit unit-price limit (up to 12 integer digits). */
const wideMoney = /^(?:0|[1-9][0-9]{0,11})\.[0-9]{2}$/;
const unitMoney = /^(?:0|[1-9][0-9]{0,6})\.[0-9]{2}$/;

function widePaisa(value: string | null): bigint {
  expect(value, 'wide canonical money').toMatch(wideMoney);
  return BigInt(value!.replace('.', ''));
}

/**
 * Asserts a quote against §4.2 for the `requested` lines: exact keys, request order with lower-case ids, AVAILABLE lines
 * with a public product (no id) and price and `lineTotal = price × quantity`, `lineSaving = saving × quantity`;
 * UNAVAILABLE lines with explicit nulls; a summary over AVAILABLE lines only; a `YYYY-MM-DD` `pricedOn`.
 */
export function expectCartQuote(quote: CartQuote, requested: QuoteRequestLine[]): void {
  expect(Object.keys(quote).sort(), 'quote keys').toEqual(cartQuoteKeys);
  expect(quote.pricedOn, 'pricedOn').toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(Array.isArray(quote.lines)).toBe(true);
  expect(quote.lines.map((line) => [line.productId, line.quantity]), 'one line per request line, in order')
    .toEqual(requested.map((line) => [line.productId.toLowerCase(), line.quantity]));
  let items = 0n;
  let saving = 0n;
  let available = 0;
  for (const line of quote.lines) {
    expect(Object.keys(line).sort(), 'quote line keys').toEqual(cartLineKeys);
    expect(line.productId).toMatch(lowerUuid);
    if (line.status === 'AVAILABLE') {
      available += 1;
      expect(Object.keys(line.product ?? {}).sort(), 'cart product keys (no id)').toEqual(cartProductKeys);
      const product = line.product!;
      expect(product.name.length).toBeGreaterThan(0);
      expect(product.name.length).toBeLessThanOrEqual(160);
      expect(product.saleUnit.length).toBeGreaterThan(0);
      expect(product.saleUnit.length).toBeLessThanOrEqual(80);
      expect(product.genericName === null || typeof product.genericName === 'string').toBe(true);
      if (product.image !== null) expectPublicImage(product.image);
      expect(line.price).not.toBeNull();
      expectPublicPrice(line.price!);
      expect(line.price!.price).toMatch(unitMoney);
      const quantity = BigInt(line.quantity);
      expect(widePaisa(line.lineTotal), 'lineTotal = price × quantity').toBe(widePaisa(line.price!.price) * quantity);
      expect(widePaisa(line.lineSaving), 'lineSaving = saving × quantity').toBe(widePaisa(line.price!.saving) * quantity);
      items += widePaisa(line.lineTotal);
      saving += widePaisa(line.lineSaving);
    } else {
      expect(line.status, 'status').toBe('UNAVAILABLE');
      expect([line.product, line.price, line.lineTotal, line.lineSaving], 'explicit nulls').toEqual([null, null, null, null]);
    }
  }
  expect(Object.keys(quote.summary).sort(), 'summary keys').toEqual(cartSummaryKeys);
  expect(widePaisa(quote.summary.items), 'items = Σ lineTotal').toBe(items);
  expect(widePaisa(quote.summary.saving), 'saving = Σ lineSaving').toBe(saving);
  expect(quote.summary.availableLines).toBe(available);
  expect(quote.summary.unavailableLines).toBe(quote.lines.length - available);
}

/**
 * Asserts the bounded quote rejection: `status` (400, or 415 for a non-JSON type) with exactly `code`, `message`,
 * `requestId` (equal to the header), `INVALID_REQUEST`, `no-store`, no cookie, a short body and none of `secrets` echoed.
 * Messages never print the body.
 */
export async function expectCartRejected(response: APIResponse, secrets: string[] = [], status = 400): Promise<void> {
  expect(response.status(), `a rejected quote answers ${status}`).toBe(status);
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
  expect(headers['set-cookie'], 'a rejected quote never sets a cookie').toBeUndefined();
  const headerText = JSON.stringify(headers);
  for (const [index, secret] of secrets.entries()) {
    expect(text.includes(secret), `secret ${index} is not echoed in the body`).toBe(false);
    expect(headerText.includes(secret), `secret ${index} is not echoed in a header`).toBe(false);
  }
}

/** Raw and validated anonymous quotes; a string body is sent exactly as written (for malformed JSON). */
export function cartApi(http: APIRequestContext) {
  const raw = (body: unknown, headers: Record<string, string> = {}) => sendJson(http, 'POST', cartRoute, body, headers);
  return {
    raw,
    async quote(lines: QuoteRequestLine[], headers: Record<string, string> = {}): Promise<CartQuote> {
      const body = await expectPublicJson<CartQuote>(await raw({ lines }, headers));
      expectCartQuote(body, lines);
      return body;
    },
  };
}

/** `count` request lines for fresh UUIDs that name nothing (quantity 1). */
export function unknownLines(count: number): QuoteRequestLine[] {
  return Array.from({ length: count }, () => ({ productId: randomUUID(), quantity: 1 }));
}

/**
 * `JSON.stringify(body)` with spaces inserted after the opening brace or bracket until the text is exactly `bytes` UTF-8
 * bytes long: the same JSON value, padded only with whitespace (as `PublicSearchIT` does for the body limit).
 */
export function paddedJson(body: object, bytes: number): string {
  const text = JSON.stringify(body);
  const length = Buffer.byteLength(text, 'utf8');
  if (!Number.isInteger(bytes) || bytes < length) throw new Error('paddedJson cannot shrink a body');
  return text[0] + ' '.repeat(bytes - length) + text.slice(1);
}

/** The stored line the pages write when a visitor adds `card` (E7): the shown current price becomes `seenPrice`. */
export function storedLine(card: Pick<PublicCard, 'id' | 'name' | 'saleUnit' | 'price'>, quantity = 1): StoredLine {
  return { productId: card.id, quantity, seenPrice: card.price.price, name: card.name, saleUnit: card.saleUnit };
}

/** The request lines a stored cart is quoted with: only `productId` and `quantity` (E2). */
export function requestLines(cart: Pick<StoredCart, 'lines'>): QuoteRequestLine[] {
  return cart.lines.map(({ productId, quantity }) => ({ productId, quantity }));
}

/** One active, priced Medicine with neutral brand, generic and manufacturer words, so no other search matches it. */
export function seedCartProduct(admin: ApiActor, categoryId: string, name: string, sellingPrice: string,
                                mrp: string | null = null, fields: Record<string, unknown> = {}): Promise<Product> {
  return activeProduct(admin, medicineDraft(categoryId, {
    name, brandName: `Brand ${word()}`, genericName: `Salt ${word()}`, manufacturer: `Maker ${word()}`, ...fields,
  }), sellingPrice, mrp);
}

/** Staff change a Product's prices through the real pricing route (re-reads its version first). */
export async function repriceProduct(admin: ApiActor, id: string, sellingPrice: string, mrp: string | null = null):
  Promise<Product> {
  return priceProduct(admin, await getProduct(admin, id), sellingPrice, mrp);
}

/** Staff deactivate a Product through the real catalog route (re-reads its version first). */
export async function deactivateProduct(admin: ApiActor, id: string): Promise<Product> {
  return updateProduct(admin, await getProduct(admin, id), { active: false });
}

function isQuotePost(request: Request): boolean {
  return request.method() === 'POST' && request.url() === apiUrl + cartRoute;
}

/** The JSON body of a quote request, or `null` when it has none or it is not JSON. */
export function quoteBody(request: Request): Record<string, unknown> | null {
  try {
    const body: unknown = request.postDataJSON();
    return body !== null && typeof body === 'object' ? body as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** The request lines of a quote request body, or `null` when it has no `lines` array. */
export function quotedLines(body: Record<string, unknown> | null): QuoteRequestLine[] | null {
  return body !== null && Array.isArray(body.lines) ? body.lines as QuoteRequestLine[] : null;
}

/**
 * Waits for the response to a quote POST whose request lines satisfy `match` (any quote by default). Start it before
 * the action that sends it.
 */
export function quoteResponseWhere(page: Page, match: (lines: QuoteRequestLine[]) => boolean = () => true):
  Promise<Response> {
  return page.waitForResponse((response) => {
    const request = response.request();
    const lines = isQuotePost(request) ? quotedLines(quoteBody(request)) : null;
    return lines !== null && match(lines);
  });
}

/** Whether `lines` carries exactly these `productId → quantity` pairs (ids compared in lower case). */
export function hasQuantities(lines: QuoteRequestLine[], expected: Record<string, number>): boolean {
  const actual = Object.fromEntries(lines.map((line) => [String(line.productId).toLowerCase(), line.quantity]));
  const wanted = Object.fromEntries(Object.entries(expected).map(([id, quantity]) => [id.toLowerCase(), quantity]));
  return JSON.stringify(Object.entries(actual).sort()) === JSON.stringify(Object.entries(wanted).sort());
}

export type RecordedQuote = { body: Record<string, unknown> | null };

/** Records every quote POST the page sends (preflights excluded). */
export function recordQuotes(page: Page): RecordedQuote[] {
  const requests: RecordedQuote[] = [];
  page.on('request', (request) => {
    if (isQuotePost(request)) requests.push({ body: quoteBody(request) });
  });
  return requests;
}

export type QuoteBarrier = { held: Promise<void>; release: () => void; settled: Promise<void> };

/**
 * Holds every quote POST until `release()`, then forwards it and fulfils the page with the real response if the page
 * still wants it (copied from `holdSearch`). `held` resolves when a request reached the barrier, `settled` when its
 * handler finished. Call `release()` in `finally`, and `page.unroute(apiUrl + cartRoute)` before another route.
 */
export async function holdQuote(page: Page): Promise<QuoteBarrier> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let reached!: () => void;
  const held = new Promise<void>((resolve) => { reached = resolve; });
  let finished!: () => void;
  const settled = new Promise<void>((resolve) => { finished = resolve; });
  await page.route(apiUrl + cartRoute, async (route) => {
    if (route.request().method() !== 'POST') {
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

/** Fails the next `times` quote POSTs as a network error, then lets later ones through (copied from `failSearch`). */
export async function failQuote(page: Page, times: number): Promise<void> {
  let remaining = times;
  await page.route(apiUrl + cartRoute, async (route) => {
    if (route.request().method() === 'POST' && remaining > 0) {
      remaining -= 1;
      await route.abort('failed');
      return;
    }
    await route.continue();
  });
}

/** The parsed `sessionStorage['mediwish.cart']`, or `null` when absent. The page must be on the site origin. */
export function storedCart(page: Page): Promise<StoredCart | null> {
  return page.evaluate((key) => {
    const raw = sessionStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw) as StoredCart;
  }, cartStorageKey);
}

/** The stored `productId → quantity` pairs; `{}` when nothing is stored. Use with `expect.poll` before a reload. */
export async function storedQuantities(page: Page): Promise<Record<string, number>> {
  const cart = await storedCart(page);
  return Object.fromEntries((cart?.lines ?? []).map((line) => [line.productId, line.quantity]));
}

/** Writes `value` as the stored cart (a string is written verbatim); the caller reloads, since the store caches. */
export async function writeStoredCart(page: Page, value: unknown): Promise<void> {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  await page.evaluate(([key, raw]) => sessionStorage.setItem(key, raw), [cartStorageKey, text] as const);
}

/**
 * Fails on hydration problems as the production build reports them (`next build && next start` prints no development
 * warning): minified React errors #418, #423 and #425 or any "hydrat…" text in a page error or console error. Other
 * console errors (for example `net::ERR_FAILED` from `failQuote`) are ignored. Only the matched words are kept.
 */
export function watchHydration(page: Page): { expectNone: () => void } {
  const pattern = /Minified React error #(418|423|425)|hydrat/i;
  const seen: string[] = [];
  page.on('pageerror', (error) => {
    const match = pattern.exec(`${error.name} ${error.message}`);
    if (match) seen.push(match[0]);
  });
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const match = pattern.exec(message.text());
    if (match) seen.push(match[0]);
  });
  return { expectNone: () => expect(seen, 'no hydration error').toEqual([]) };
}

/**
 * The catalog `test` with an automatic hydration guard: every test that uses `page` fails on a production hydration
 * error (`watchHydration`), as plan T5 requires of every cart page spec. `cartApi.spec.ts` keeps the plain `test`.
 */
export const test = catalogTest.extend<{ hydrationGuard: void }>({
  hydrationGuard: [async ({ page }, use) => {
    const hydration = watchHydration(page);
    await use();
    hydration.expectNone();
  }, { auto: true }],
});

/** Collects every uncaught page error name (never its message) for the blocked-storage check. */
export function watchPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.name));
  return errors;
}

/** Makes every `window.sessionStorage` access throw `SecurityError`, as a browser that blocks storage does (T7). */
export async function blockSessionStorage(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() { throw new DOMException('Storage is blocked', 'SecurityError'); },
    });
  });
}

/** Fires `visibilitychange` twice, hidden then visible, as when the visitor returns to the tab (D7). */
export function returnToTab(page: Page): Promise<void> {
  return page.evaluate(() => {
    const show = (state: 'hidden' | 'visible') => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    show('hidden');
    show('visible');
  });
}

/**
 * The number shown in the centre of the stepper inside `scope` (its text outside the buttons and inputs), or `null`
 * when `scope` holds no single stepper. The centre is the count, not a button (R-3).
 */
export async function stepperCount(scope: Locator): Promise<number | null> {
  const stepper = scope.locator('.stepper');
  if (await stepper.count() !== 1) return null;
  const text = await stepper.evaluate((element) => Array.from(element.childNodes)
    .filter((node) => !(node instanceof HTMLButtonElement) && !(node instanceof HTMLInputElement))
    .map((node) => node.textContent ?? '').join('').trim());
  // Tolerates screen-reader-only words around the number (e.g. "Quantity 3"), never two numbers.
  const match = /^\D*(\d+)\D*$/.exec(text);
  return match ? Number(match[1]) : null;
}

/** The cart controls of one product card (home offers, category listing or search result) for the Product `name`. */
export function cardCart(card: Locator, name: string) {
  return {
    add: card.getByRole('button', { name: cartCopy.addLabel(name), exact: true }),
    decrease: card.getByRole('button', { name: cartCopy.decrease(name), exact: true }),
    increase: card.getByRole('button', { name: cartCopy.increase(name), exact: true }),
    stepper: card.locator('.stepper'),
    /** The card's own polite live region (no `role="status"`, §4.6). */
    live: card.locator('[aria-live="polite"]'),
    /** The visible `full` text below the button (E9), outside the screen-reader-only live region. */
    full: card.locator(`xpath=.//*[not(ancestor-or-self::*[@aria-live])][normalize-space(.)="${cartCopy.full}"]`).last(),
    count: () => stepperCount(card),
  };
}

/**
 * Presses **Add** on `card` and asserts the design behaviour (E9, U-F24): the stepper shows 1 and focus is on
 * **Increase**. The first assertion is the visible Add button, the predictable red reason before the feature exists.
 */
export async function addFromCard(card: Locator, name: string): Promise<void> {
  const controls = cardCart(card, name);
  await expect(controls.add, 'the card has an Add button').toBeVisible();
  await controls.add.click();
  await expect(controls.increase).toBeFocused();
  await expect.poll(controls.count).toBe(1);
  await expect(controls.add).toHaveCount(0);
}

/** The Product page form (`AddToCartForm`) of the Product `name`. */
export function productCart(page: Page, name: string) {
  const main = page.getByRole('main');
  return {
    quantity: main.getByLabel(cartCopy.quantity, { exact: true }),
    add: main.getByRole('button', { name: cartCopy.addToCart, exact: true }),
    decrease: main.getByRole('button', { name: cartCopy.decrease(name), exact: true }),
    increase: main.getByRole('button', { name: cartCopy.increase(name), exact: true }),
    viewCart: main.getByRole('link', { name: cartCopy.viewCart, exact: true }),
    message: (text: string) => main.getByText(text, { exact: true }).first(),
  };
}

/**
 * Waits until React has claimed `element` during hydration, so typing into a controlled input or clicking a client
 * button is not lost (precedent `hydrated`, storefrontPages.spec.ts:44; the fiber key is a React internal).
 */
export async function waitForHydration(element: Locator): Promise<void> {
  await expect.poll(() => element.evaluate((node) => Object.keys(node).some((key) => key.startsWith('__reactFiber$'))),
    'React hydrated the element').toBe(true);
}

/** Sets the Product page quantity to `quantity` and presses **Add to cart**; asserts the form exists first. */
export async function addFromProductPage(page: Page, name: string, quantity: number): Promise<void> {
  const form = productCart(page, name);
  await expect(form.add, 'the Product page has an Add to cart button').toBeVisible();
  await waitForHydration(form.quantity);
  await form.quantity.fill(String(quantity));
  await form.add.click();
}

/** Header cart link and `/cart` page locators (plan §4.6; lines are the design's `.line-item`, the summary `.totals`). */
export function cartUi(page: Page) {
  const main = page.getByRole('main');
  const headerLink = page.getByRole('banner').locator(`a[href="${cartPath}"]`);
  const lines = main.locator('.line-item');
  const line = (name: string) => lines.filter({ has: page.getByText(name, { exact: true }) });
  return {
    main,
    headerLink,
    countDot: headerLink.locator('.count-dot'),
    heading: main.getByRole('heading', { level: 1, name: cartCopy.title, exact: true }),
    lines,
    line,
    lineLink: (name: string) => line(name).getByRole('link', { name, exact: true }),
    lineImage: (name: string) => line(name).locator('img'),
    remove: (name: string) => main.getByRole('button', { name: cartCopy.remove(name), exact: true }),
    decrease: (name: string) => main.getByRole('button', { name: cartCopy.decrease(name), exact: true }),
    increase: (name: string) => main.getByRole('button', { name: cartCopy.increase(name), exact: true }),
    count: (name: string) => stepperCount(line(name)),
    unavailable: (name: string) => line(name).getByText(cartCopy.unavailable, { exact: true }),
    notice: (name: string, price: string, previous: string) =>
      main.getByText(cartCopy.priceChanged(name, taka(price), taka(previous)), { exact: true }),
    notices: main.locator('.alert-warn'),
    summary: main.locator('.totals'),
    busy: main.locator('[aria-busy="true"]'),
    loading: main.getByText(cartCopy.loading, { exact: true }).first(),
    alert: main.getByRole('alert'),
    tryAgain: main.getByRole('button', { name: cartCopy.retry, exact: true }),
    empty: main.getByRole('heading', { name: cartCopy.empty, exact: true }),
    startShopping: main.getByRole('link', { name: cartCopy.startShopping, exact: true }),
  };
}

/** Opens `/cart` and asserts the document status and the `Cart` h1 (the predictable red reason before the route exists). */
export async function openCart(page: Page): Promise<void> {
  const response = await page.goto(cartPath);
  expect(response, 'a response for /cart').not.toBeNull();
  expect(response!.status(), 'HTTP status of /cart').toBe(200);
  await expect(cartUi(page).heading).toBeVisible();
}

/**
 * The header cart link shows its visible "Cart" label (never icon-only) and the line count: the count dot is hidden at
 * 0; otherwise it shows `count` and the link's accessible name contains `cart.headerCount`.
 */
export async function expectHeaderCount(page: Page, count: number): Promise<void> {
  const { headerLink, countDot } = cartUi(page);
  await expect(headerLink, 'the header cart link').toBeVisible();
  await expect(headerLink).toContainText(cartCopy.headerLink);
  if (count === 0) {
    await expect(countDot).toBeHidden();
    return;
  }
  await expect(countDot).toHaveText(String(count));
  await expect(headerLink).toHaveAccessibleName(new RegExp(`${escaped(cartCopy.headerCount(count))}(?![a-z])`));
}

/** `label` followed by `amount` (formatted as `৳1,234.50`) somewhere in the summary text. */
export function summaryRow(label: string, amount: string): RegExp {
  return new RegExp(`${escaped(label)}\\s*${escaped(taka(amount))}`);
}

/**
 * The `/cart` page shows `quote` (I1): each AVAILABLE line by name with "Sale Unit · unit price", its line total and its
 * quantity, and a summary of **Items** and **You save** equal to the quote. No client arithmetic is assumed.
 */
export async function expectCartShows(page: Page, quote: CartQuote): Promise<void> {
  const ui = cartUi(page);
  await expect(ui.lines).toHaveCount(quote.lines.length);
  for (const line of quote.lines) {
    if (line.status !== 'AVAILABLE') continue;
    const row = ui.line(line.product!.name);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(cartCopy.unitPrice(line.product!.saleUnit, taka(line.price!.price)));
    await expect(row).toContainText(taka(line.lineTotal!));
    await expect.poll(() => stepperCount(row)).toBe(line.quantity);
  }
  await expect(ui.summary).toHaveText(summaryRow(cartCopy.items, quote.summary.items));
  await expect(ui.summary).toHaveText(summaryRow(cartCopy.youSave, quote.summary.saving));
}

/** Every locator is visible and at least `minimum` px tall and wide (44 px targets of the frontend guide). */
export async function expectTargets(controls: Locator[], minimum = 44): Promise<void> {
  for (const [index, control] of controls.entries()) {
    await expect(control).toBeVisible();
    const box = await control.boundingBox();
    expect(box, `a measurable target ${index}`).not.toBeNull();
    expect(box!.height, `target ${index} height`).toBeGreaterThanOrEqual(minimum);
    expect(box!.width, `target ${index} width`).toBeGreaterThanOrEqual(minimum);
  }
}

/** Whether `inner`'s box lies entirely inside `outer`'s box (1 px tolerance). */
export async function isInside(inner: Locator, outer: Locator): Promise<boolean> {
  const [a, b] = [await inner.boundingBox(), await outer.boundingBox()];
  if (!a || !b) return false;
  return a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.width <= b.x + b.width + 1 && a.y + a.height <= b.y + b.height + 1;
}

/** The document scrolls horizontally by this many pixels (0 when it fits). */
export function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

// ───────────────────────────────── Ticket 24: account cart and guest-cart merge ─────────────────────────────────
//
// The test-owned contract of `/api/user/me/cart` (Ticket 24 plan §4.1–4.4), an API client for one Customer, recorders,
// barriers and failures for the browser's account-cart requests, storage probes and the `/cart` locators of §4.8.
// The test API issues 10-second access tokens, so the browser may repeat a request after a `401`; recorders therefore
// keep the status of every attempt and `applied` leaves the `401` attempts out.

export const accountCartRoute = '/api/user/me/cart';
export const accountCartPaths = {
  cart: accountCartRoute,
  line: (productId: string) => `${accountCartRoute}/lines/${productId}`,
  merges: `${accountCartRoute}/merges`,
  seenPrices: `${accountCartRoute}/seen-prices`,
} as const;
/** E12: the merge outcome kept for `/cart`; public catalog text only. */
export const mergeNoticeKey = 'mediwish.cartMerge';

/** The messages of the two error codes the cart routes add to the shared ones (`messages.properties`). */
export const accountCartMessages = {
  ...apiMessages,
  CART_FULL: 'Your cart can have up to 50 different Products.',
  ACCOUNT_CLOSING: 'This account is closing, so it can\'t be changed.',
} as const;
export type AccountCartErrorCode = keyof typeof accountCartMessages;

export type MergeReason = 'UNAVAILABLE' | 'CART_FULL';
export type MergeOutcome = {
  mergeId: string; replayed: boolean; merged: string[]; capped: string[];
  notMerged: { productId: string; reason: MergeReason }[];
};
export type SeenPrice = { productId: string; price: string };
export type AccountState = 'ACTIVE' | 'CLOSURE_REQUESTED';
export type AccountCart = { cart: CartQuote; seenPrices: SeenPrice[]; accountState: AccountState; merge: MergeOutcome | null };

export const accountCartKeys = ['accountState', 'cart', 'merge', 'seenPrices'];
export const mergeOutcomeKeys = ['capped', 'merged', 'mergeId', 'notMerged', 'replayed'];

/** The `[productId, quantity]` pairs of a cart, in line order. */
export function cartQuantities(body: Pick<AccountCart, 'cart'>): [string, number][] {
  return body.cart.lines.map((line) => [line.productId, line.quantity]);
}

/**
 * Asserts a cart response against §4.2: exactly `cart`, `seenPrices`, `accountState` (`ACTIVE` or `CLOSURE_REQUESTED`,
 * added 2026-12-06), `merge`; `cart` is a valid quote of its own lines
 * (at most 50, unique ids); `seenPrices` names cart lines in line order with unit money; `merge` is `null` or the
 * outcome, whose lists are disjoint as specified (`capped ⊆ merged`, nothing both merged and not merged) and whose
 * merged ids are cart lines. Pure, so `tests/cartSupport.test.ts` checks it.
 */
export function expectAccountCart(body: AccountCart): void {
  expect(Object.keys(body).sort(), 'cart response keys').toEqual(accountCartKeys);
  expect(['ACTIVE', 'CLOSURE_REQUESTED'], 'a known account state').toContain(body.accountState);
  expectCartQuote(body.cart, body.cart.lines.map(({ productId, quantity }) => ({ productId, quantity })));
  const ids = body.cart.lines.map((line) => line.productId);
  expect(ids.length, 'at most 50 lines').toBeLessThanOrEqual(maxLines);
  expect(new Set(ids).size, 'one line per Product').toBe(ids.length);
  for (const line of body.cart.lines) {
    expect(line.quantity, 'a stored quantity is 1–99').toBeGreaterThanOrEqual(1);
    expect(line.quantity).toBeLessThanOrEqual(maxQuantity);
  }
  expect(Array.isArray(body.seenPrices), 'seenPrices is an array').toBe(true);
  for (const seen of body.seenPrices) {
    expect(Object.keys(seen).sort(), 'seen price keys').toEqual(['price', 'productId']);
    expect(seen.price, 'a seen price is unit money').toMatch(unitMoney);
    expect(ids, 'a seen price names a cart line').toContain(seen.productId);
  }
  const seenIds = body.seenPrices.map((seen) => seen.productId);
  expect(seenIds, 'seen prices follow line order, one per line').toEqual(ids.filter((id) => seenIds.includes(id)));
  if (body.merge === null) return;
  const merge = body.merge;
  expect(Object.keys(merge).sort(), 'merge keys').toEqual([...mergeOutcomeKeys].sort());
  expect(merge.mergeId).toMatch(lowerUuid);
  expect(typeof merge.replayed).toBe('boolean');
  const notMerged = merge.notMerged.map((entry) => entry.productId);
  for (const entry of merge.notMerged) {
    expect(Object.keys(entry).sort(), 'notMerged keys').toEqual(['productId', 'reason']);
    expect(['UNAVAILABLE', 'CART_FULL'], 'a known reason').toContain(entry.reason);
  }
  const guest = [...merge.merged, ...notMerged];
  for (const id of guest) expect(id).toMatch(lowerUuid);
  expect(new Set(guest).size, 'each guest line is merged or not merged, never both').toBe(guest.length);
  for (const id of merge.capped) expect(merge.merged, 'capped ⊆ merged').toContain(id);
  expect(new Set(merge.capped).size, 'capped has no duplicate').toBe(merge.capped.length);
  // A replay returns the stored lists beside the current cart, where a merged line may since have been removed.
  if (!merge.replayed) for (const id of merge.merged) expect(ids, 'a merged Product is a cart line').toContain(id);
}

/**
 * Asserts the bounded cart error: `status` with exactly `code`, `message`, `requestId` (equal to the header),
 * `no-store`, no cookie, a short body, none of `secrets` echoed, and `WWW-Authenticate: Bearer` on a `401` only.
 */
export async function expectAccountCartError(response: APIResponse, status: number, code: AccountCartErrorCode,
                                             secrets: string[] = []): Promise<void> {
  const text = await response.text();
  expect(response.status(), `the cart route answers ${status} ${code}`).toBe(status);
  expect(text.length, 'the error body stays short').toBeLessThan(512);
  const body = JSON.parse(text) as Record<string, unknown>;
  const headers = response.headers();
  expect(Object.keys(body).sort(), 'error keys').toEqual(['code', 'message', 'requestId']);
  expect(body.code).toBe(code);
  expect(body.message).toBe(accountCartMessages[code]);
  expect(headers['x-request-id'], 'X-Request-ID').toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  expect(body.requestId).toBe(headers['x-request-id']);
  expect(headers['cache-control'], 'Cache-Control').toBe('no-store');
  expect(headers['set-cookie'], 'a cart error never sets a cookie').toBeUndefined();
  expect(headers['www-authenticate'], 'WWW-Authenticate').toBe(status === 401 ? 'Bearer' : undefined);
  const headerText = JSON.stringify(headers);
  for (const [index, secret] of secrets.entries()) {
    expect(text.includes(secret), `secret ${index} is not echoed in the body`).toBe(false);
    expect(headerText.includes(secret), `secret ${index} is not echoed in a header`).toBe(false);
  }
}

/** Asserts a successful cart response (`200`, `no-store`, a request id, no cookie) and returns its validated body. */
export async function expectAccountCartOk(response: APIResponse): Promise<AccountCart> {
  expect(response.status(), `a cart response; got ${response.status()}`).toBe(200);
  const headers = response.headers();
  expect(headers['cache-control'], 'Cache-Control').toBe('no-store');
  expect(headers['x-request-id'], 'X-Request-ID').toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  expect(headers['set-cookie'], 'a cart response never sets a cookie').toBeUndefined();
  const body = await response.json() as AccountCart;
  expectAccountCart(body);
  return body;
}

/**
 * The account cart of one existing password User through the real API. `raw*` return the response as it is; the other
 * methods assert a `200` and the §4.2 shape. The Bearer token is renewed by signing in again (`ProfileApi.forUser`), so
 * the client works across the 10-second token lifetime and never touches a browser's refresh cookie.
 */
export function accountCartApi(http: APIRequestContext, customer: Customer) {
  const auth = ProfileApi.forUser(http, customer);
  const send = async (method: 'GET' | 'PUT' | 'POST' | 'DELETE', path: string, body?: unknown,
                      contentType = 'application/json') => http.fetch(`${apiUrl}${path}`, {
    method,
    headers: await auth.headers(body === undefined ? {} : { 'Content-Type': contentType }),
    ...(body === undefined ? {} : { data: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
  const api = {
    user: customer,
    raw: send,
    rawGet: () => send('GET', accountCartPaths.cart),
    rawPut: (productId: string, body: unknown, contentType?: string) =>
      send('PUT', accountCartPaths.line(productId), body, contentType),
    rawDelete: (productId: string) => send('DELETE', accountCartPaths.line(productId)),
    rawMerge: (body: unknown, contentType?: string) => send('POST', accountCartPaths.merges, body, contentType),
    rawSeen: () => send('PUT', accountCartPaths.seenPrices),
    get: async () => expectAccountCartOk(await api.rawGet()),
    put: async (productId: string, quantity: number) => expectAccountCartOk(await api.rawPut(productId, { quantity })),
    remove: async (productId: string) => expectAccountCartOk(await api.rawDelete(productId)),
    merge: async (mergeId: string, lines: QuoteRequestLine[]) => expectAccountCartOk(await api.rawMerge({ mergeId, lines })),
    seen: async () => expectAccountCartOk(await api.rawSeen()),
    /** Sets each line in order through `PUT`, so the cart holds them in that order; returns the last response. */
    async seed(lines: QuoteRequestLine[]): Promise<AccountCart> {
      let last = await api.get();
      for (const line of lines) last = await api.put(line.productId, line.quantity);
      return last;
    },
    /** The current `productId → quantity` pairs; use with `expect.poll` after a browser action. */
    quantities: async (): Promise<Record<string, number>> => Object.fromEntries(cartQuantities(await api.get())),
  };
  return api;
}
export type AccountCartApi = ReturnType<typeof accountCartApi>;

/**
 * What `cart_lines` and `cart_merges` hold for a synthetic User: the lines as `[productId, quantity]` in `position`
 * order and the number of recorded merges. Checked SQL in this run's schema.
 */
export function storedAccountCart(username: string): { lines: [string, number][]; merges: number } {
  const schema = checkedTarget('storedAccountCart', username);
  const user = `(SELECT id FROM ${schema}.users WHERE username = '${username}')`;
  return JSON.parse(psql('SELECT json_build_object(\'lines\', (SELECT coalesce(json_agg(json_build_array(product_id, quantity)'
    + ` ORDER BY position), '[]'::json) FROM ${schema}.cart_lines WHERE user_id = ${user}),`
    + ` 'merges', (SELECT count(*) FROM ${schema}.cart_merges WHERE user_id = ${user}));`)) as
    { lines: [string, number][]; merges: number };
}

/** The total row counts of both cart tables in this run's schema (every User), for "a guest writes no cart row". */
export function cartTableCounts(): { lines: number; merges: number } {
  const schema = checkedTarget('cartTableCounts');
  return JSON.parse(psql(`SELECT json_build_object('lines', (SELECT count(*) FROM ${schema}.cart_lines),`
    + ` 'merges', (SELECT count(*) FROM ${schema}.cart_merges));`)) as { lines: number; merges: number };
}

/** The path of an account-cart request below `accountCartRoute` (`''`, `/lines/<id>`, `/merges`, `/seen-prices`), or `null`. */
export function accountCartSuffix(url: string): string | null {
  if (!url.startsWith(apiUrl)) return null;
  const path = new URL(url).pathname;
  if (path !== accountCartRoute && !path.startsWith(`${accountCartRoute}/`)) return null;
  return path.slice(accountCartRoute.length);
}

export type CartRequestMatch = (request: Request) => boolean;

const cartRequest = (method: string | null, suffix: (path: string) => boolean): CartRequestMatch => (request) => {
  const path = accountCartSuffix(request.url());
  return path !== null && request.method() !== 'OPTIONS' && (method === null || request.method() === method)
    && suffix(path);
};
/** Any account-cart request (preflights excluded). */
export const isAccountCartRequest = cartRequest(null, () => true);
/** `GET /api/user/me/cart`. */
export const isCartRead = cartRequest('GET', (path) => path === '');
/** `POST /api/user/me/cart/merges`. */
export const isCartMerge = cartRequest('POST', (path) => path === '/merges');
/** `PUT` or `DELETE` of a line. */
export const isLineCommand: CartRequestMatch = (request) => request.method() !== 'GET'
  && cartRequest(null, (path) => path.startsWith('/lines/'))(request);
/** `PUT /api/user/me/cart/seen-prices`. */
export const isSeenPrices = cartRequest('PUT', (path) => path === '/seen-prices');

/** One attempt of an account-cart request; `status` is `0` when it failed before any response. */
export type CartCall = { status: number; method: string; path: string; body: Record<string, unknown> | null };

/** The attempts that were answered with something other than `401` (a `401` is repeated once after a token refresh). */
export function appliedCalls(calls: CartCall[], method?: string, path?: string): CartCall[] {
  return calls.filter((call) => call.status !== 401 && call.status !== 0 && (method === undefined || call.method === method)
    && (path === undefined || call.path === path));
}

/**
 * Records every account-cart request attempt of the page with its status. `merges()` are the merge attempts that were
 * answered (not `401`), `sent(method, path)` every attempt including failed ones.
 */
export function recordAccountCart(page: Page) {
  const calls: CartCall[] = [];
  const note = (request: Request, status: number) => {
    const path = accountCartSuffix(request.url());
    if (path === null || request.method() === 'OPTIONS') return;
    calls.push({ status, method: request.method(), path: accountCartRoute + path, body: quoteBody(request) });
  };
  page.on('response', (response) => note(response.request(), response.status()));
  page.on('requestfailed', (request) => note(request, 0));
  return {
    calls,
    applied: (method?: string, path?: string) => appliedCalls(calls, method, path),
    sent: (method: string, path: string) => calls.filter((call) => call.method === method && call.path === path),
    merges: () => appliedCalls(calls, 'POST', accountCartPaths.merges),
  };
}

/** `recordAccountCart(page).merges`: the answered merge attempts of the page (plan T5 helper name). */
export function recordMerges(page: Page): () => CartCall[] {
  return recordAccountCart(page).merges;
}

const accountCartGlob = `${apiUrl}${accountCartRoute}**`;

export type HeldCartRequest = { method: string; path: string; release: () => void; settled: Promise<void> };

/**
 * Holds the page's account-cart requests that satisfy `match`. Each request is **forwarded at once** and only its
 * answer is held, so the server has already applied it and a held read is a snapshot of that moment (what an
 * overlapping, late answer is). `requests` lists them in arrival order with their own `release`; `arrived(n)` waits
 * for the n-th; `release()` lets every held and later answer through; `stop()` removes the route. Call `release()` in
 * `finally`.
 */
export async function holdAccountCart(page: Page, match: CartRequestMatch = isAccountCartRequest) {
  const requests: HeldCartRequest[] = [];
  let open = false;
  await page.route(accountCartGlob, async (route) => {
    const request = route.request();
    if (open || !match(request)) {
      await route.continue();
      return;
    }
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let finished!: () => void;
    const settled = new Promise<void>((resolve) => { finished = resolve; });
    requests.push({ method: request.method(), path: new URL(request.url()).pathname, release, settled });
    try {
      const response = await route.fetch();
      await gate;
      await route.fulfill({ response });
    } catch {
      // The page cancelled the request while it was held.
    }
    finished();
  });
  return {
    requests,
    arrived: (count = 1) => expect.poll(() => requests.length, `${count} held cart request(s)`).toBeGreaterThanOrEqual(count),
    release: () => { open = true; for (const held of requests) held.release(); },
    settled: () => Promise.all(requests.map((held) => held.settled)).then(() => undefined),
    stop: () => page.unroute(accountCartGlob),
  };
}

/**
 * Loses the answer of every account-cart request of the page that satisfies `match` until `stop()`: the request reaches
 * the server and is applied, then the page sees a network error, as when a connection drops after the commit. `lost`
 * counts the answers withheld.
 */
export async function loseAccountCartAnswer(page: Page, match: CartRequestMatch = isAccountCartRequest) {
  const state = { lost: 0 };
  await page.route(accountCartGlob, async (route) => {
    if (!match(route.request())) {
      await route.continue();
      return;
    }
    await route.fetch();
    state.lost += 1;
    await route.abort('connectionreset');
  });
  return {
    lost: () => state.lost,
    arrived: (count = 1) => expect.poll(() => state.lost, `${count} lost cart answer(s)`).toBeGreaterThanOrEqual(count),
    stop: () => page.unroute(accountCartGlob),
  };
}

/**
 * Fails every account-cart request of the page that satisfies `match` as a network error until `stop()`, which removes
 * the route. `failed` counts the aborted attempts.
 */
export async function failAccountCart(page: Page, match: CartRequestMatch = isAccountCartRequest) {
  const state = { failed: 0 };
  await page.route(accountCartGlob, async (route) => {
    if (!match(route.request())) {
      await route.continue();
      return;
    }
    state.failed += 1;
    await route.abort('failed');
  });
  return { failed: () => state.failed, stop: () => page.unroute(accountCartGlob) };
}

/** `holdAccountCart` for the merge request only (plan T5 helper name). */
export function holdMerge(page: Page) { return holdAccountCart(page, isCartMerge); }
/** `failAccountCart` for the merge request only (plan T5 helper name). */
export function failMerge(page: Page) { return failAccountCart(page, isCartMerge); }

/** Waits for the next answered (not `401`) account-cart response that satisfies `match`. Start it before the action. */
export function cartResponseWhere(page: Page, match: CartRequestMatch = isAccountCartRequest): Promise<Response> {
  return page.waitForResponse((response) => response.status() !== 401 && match(response.request()), cartAnswerWait);
}

/** The stored guest cart's `mergeId` (E2), or `null` when there is no cart or it has none (a `v: 1` value). */
export async function storedMergeId(page: Page): Promise<string | null> {
  return (await storedCart(page))?.mergeId ?? null;
}

/** The raw `sessionStorage` value under `key`, or `null`. */
export function storedRaw(page: Page, key: string): Promise<string | null> {
  return page.evaluate((name) => sessionStorage.getItem(name), key);
}

/** The guest cart key is absent from the tab's storage (polled: the merge answer removes it). */
export async function expectNoGuestCart(page: Page): Promise<void> {
  await expect.poll(() => storedRaw(page, cartStorageKey), 'the guest cart key is removed').toBeNull();
}

/** Every `sessionStorage` and `localStorage` entry of the page as one text, to prove what web storage never holds. */
export function webStorageText(page: Page): Promise<string> {
  return page.evaluate(() => JSON.stringify([sessionStorage, localStorage].map((area) =>
    Array.from({ length: area.length }, (_, index) => [area.key(index), area.getItem(area.key(index)!)]))));
}

export type StorageWrite = { key: string; value: string };

/**
 * Records every `setItem` on web storage in this page, across navigations (an init script reports to an exposed
 * binding). Call before the first navigation. Proves a key was **never** written, which a final read cannot.
 */
export async function watchStorageWrites(page: Page): Promise<StorageWrite[]> {
  const writes: StorageWrite[] = [];
  await page.exposeFunction('__mwStorageWrite', (key: string, value: string) => { writes.push({ key, value }); });
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function setItem(key: string, value: string) {
      void (window as unknown as { __mwStorageWrite: (k: string, v: string) => Promise<void> })
        .__mwStorageWrite(String(key), String(value));
      original.call(this, key, value);
    };
  });
  return writes;
}

/** Bound on waiting for an account-cart answer: longer than a token renewal, far shorter than the test timeout. */
const cartAnswerWait = { timeout: 30_000 };

/**
 * Signs in through `/sign-in` as a Customer and waits for `/account` and for the first answered account-cart sync of
 * the new session (the merge when the tab holds guest lines, else the cart read), which it returns.
 */
export async function signInWithCart(page: Page, customer: Customer): Promise<Response> {
  const synced = page.waitForResponse((response) => response.status() !== 401
    && (isCartMerge(response.request()) || isCartRead(response.request())), cartAnswerWait);
  await signIn(page, customer.username, customer.password);
  await expect(page).toHaveURL('/account');
  return synced;
}

/**
 * Runs `load` (a full page load while signed in) and waits for that load's account cart read. Until the session has
 * restored, **Add** is a guest control by design (a press then is merged later), so a test of account-mode Add waits.
 * The new document's own Resource Timing is asked, so a read the previous page sent and that is answered during the
 * load does not count. That read happens only once the session has restored; a test then waits for **Add** to be enabled.
 */
export async function loadWithAccountCart(page: Page, load: () => Promise<unknown>): Promise<void> {
  if (!pagesWithTimingBuffer.has(page)) {
    pagesWithTimingBuffer.add(page);
    // The default buffer of 250 entries can fill on a page with many images before the cart read ends.
    await page.addInitScript(() => performance.setResourceTimingBufferSize(5_000));
  }
  await load();
  await expect.poll(() => page.evaluate(() => performance.getEntriesByType('resource')
    .some((entry) => new URL(entry.name).pathname === '/api/user/me/cart')),
  { message: 'this page load read the account cart', timeout: cartAnswerWait.timeout }).toBe(true);
}

const pagesWithTimingBuffer = new WeakSet<Page>();

/** Signs out with the **Sign out** button of `/account`; the page ends on `/`. */
export async function signOutOfAccount(page: Page): Promise<void> {
  if (new URL(page.url()).pathname !== '/account') await page.goto('/account');
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL('/');
}

/** `/cart` locators for the Ticket 24 states (plan §4.8); the Ticket 23 ones stay in `cartUi`. */
export function accountCartUi(page: Page) {
  const main = page.getByRole('main');
  const notices = main.locator('.cart-notices');
  const text = (value: string) => main.getByText(copyText(value));
  return {
    /** The one live region every notice is announced through. */
    notices,
    signInToSave: main.getByText(cartCopy.signInToSave, { exact: true }),
    signInLink: main.getByRole('link', { name: cartCopy.signInLink, exact: true }),
    loadFailed: main.getByRole('alert').filter({ hasText: copyText(cartCopy.loadFailed) }),
    mergeFailed: main.getByRole('alert').filter({ hasText: copyText(cartCopy.mergeFailed) }),
    updateFailed: text(cartCopy.updateFailed),
    closing: text(cartCopy.closing),
    mergeCapped: (saleUnit: string, name: string) => notices.getByText(cartCopy.mergeCapped(saleUnit, name), { exact: true }),
    mergeFull: (name: string) => notices.getByText(cartCopy.mergeFull(name), { exact: true }),
    mergeUnavailable: (name: string) => notices.getByText(cartCopy.mergeUnavailable(name), { exact: true }),
    /** Every merge-outcome notice, whatever its Product. */
    mergeNotices: notices.locator('.alert').filter({ hasText: /is now 99\.|was not added\./ }),
  };
}

/** The `/cart` page shows the account cart `body` exactly as the API returned it (lines, prices, totals). */
export function expectAccountCartShows(page: Page, body: AccountCart): Promise<void> {
  return expectCartShows(page, body.cart);
}
