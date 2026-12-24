import { expect, type APIRequestContext, type APIResponse, type Page, type Route } from '@playwright/test';
import { apiStaff, type ApiSession } from './apiSession';
import { activeProduct, createCategory, medicineDraft, token, type ApiActor, type Product } from './catalogSupport';
import { orderIdOf, placeAccountOrderThroughApi, syntheticRecipient } from './checkoutSupport';
import type { CollectedOrder } from './codCollectionSupport';
import { deliveryPerson, type DeliveryActor } from './dispatchSupport';
import { dateOffset } from './discountSupport';
import type { FixtureOrder } from './manualReviewSupport';
import { collectedOn, dhakaInstant, shiftOrderTo } from './reportsSupport';
import { expectPublicCard, expectPublicJson, type PublicCard } from './storefrontSupport';
import { apiUrl, checkedTarget, psql } from './testApi';
import { registerThroughApi, type Customer } from './support';
import { formatDate, formatDateTime } from '../../src/lib/dateTime';

/**
 * Ticket 49 (Most Sold) end-to-end helpers (e2e plan section 5): the two routes, the strict body checks for the public and
 * staff reads, a sales desk that builds past-placed Delivered and paid Orders through the real API, `awaitMostSoldRun`
 * (sets the stored business date back one day so the packaged API's 1 s check recalculates), `outrank`, cleanup, the page
 * objects of the homepage row and the Reports card, a stubbed staff read and the copy the pages must show. Not a spec.
 *
 * Written test-first on 2026-12-19. The planned production interface is listed in `docs/ticket-49-e2e.md`.
 */

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

export const mostSoldRoutes = { public: '/api/most-sold-products', staff: '/api/staff/most-sold', reports: '/staff/reports' } as const;
/** N: the ranking holds at most this many Products. */
const mostSoldLimit = 10;
/** The per-line quantity maximum, which `outrank` pads with. */
const lineMaximum = 99;
/** `outrank` may add at most this many padding Orders per Product before the run is an environment block. */
const maxPadding = 5;

/** The public body: `{items}` of public Product cards. */
type MostSoldPublicBody = { items: PublicCard[] };
type MostSoldRow = { productId: string; name: string; saleUnit: string; units: number };
/** The staff body; the three window fields are all null before the first calculation. */
type MostSoldStaffBody = { calculatedAt: string | null; windowStart: string | null; windowEnd: string | null; items: MostSoldRow[] };

const staffBodyKeys = ['calculatedAt', 'windowStart', 'windowEnd', 'items'];
export const staffRowKeys = ['productId', 'name', 'saleUnit', 'units'];
const datePattern = /^\d{4}-\d\d-\d\d$/;
const instantPattern = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,9})?Z$/;
const lowerUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Whole days from `from` to `to`, both calendar dates. Pure. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/**
 * Asserts `body` is exactly a public Most Sold body: the one key `items`, at most N public cards (the Ticket 17 card keys,
 * no units, no Order or User data), unique ids. Returns the cards.
 */
export function checkPublicBody(body: unknown): PublicCard[] {
  expect(body !== null && typeof body === 'object' && !Array.isArray(body), 'a JSON object').toBe(true);
  const { items } = body as MostSoldPublicBody;
  expect(Object.keys(body as object)).toEqual(['items']);
  expect(Array.isArray(items), 'items is an array').toBe(true);
  expect(items.length).toBeLessThanOrEqual(mostSoldLimit);
  items.forEach(expectPublicCard);
  expect(new Set(items.map((item) => item.id)).size, 'unique cards').toBe(items.length);
  return items;
}

/**
 * Asserts `body` is exactly a staff Most Sold body (Impl C2): the four keys in order, the three dates all null or all set
 * with a window of exactly 30 inclusive days, at most N rows with the four row keys, positive integer units that never
 * increase down the list. Returns the body.
 */
export function checkStaffBody(body: unknown): MostSoldStaffBody {
  expect(body !== null && typeof body === 'object' && !Array.isArray(body), 'a JSON object').toBe(true);
  const staff = body as MostSoldStaffBody;
  expect(Object.keys(staff)).toEqual(staffBodyKeys);
  const dates = [staff.calculatedAt, staff.windowStart, staff.windowEnd];
  if (dates.every((value) => value === null)) {
    expect(staff.items, 'a never-calculated body has no items').toEqual([]);
    return staff;
  }
  expect(dates.every((value) => typeof value === 'string'), 'the three window fields are all null or all set').toBe(true);
  expect(staff.calculatedAt).toMatch(instantPattern);
  expect(staff.windowStart).toMatch(datePattern);
  expect(staff.windowEnd).toMatch(datePattern);
  expect(daysBetween(staff.windowStart!, staff.windowEnd!) + 1, 'a window of 30 inclusive days').toBe(30);
  expect(Array.isArray(staff.items), 'items is an array').toBe(true);
  expect(staff.items.length).toBeLessThanOrEqual(mostSoldLimit);
  staff.items.forEach((row, index) => {
    expect(Object.keys(row)).toEqual(staffRowKeys);
    expect(row.productId).toMatch(lowerUuid);
    expect(row.name.length).toBeGreaterThan(0);
    expect(row.saleUnit.length).toBeGreaterThan(0);
    expect(Number.isInteger(row.units) && row.units > 0, 'positive integer units').toBe(true);
    if (index > 0) expect(row.units, 'units never increase down the list').toBeLessThanOrEqual(staff.items[index - 1].units);
  });
  expect(new Set(staff.items.map((row) => row.productId)).size, 'unique Products').toBe(staff.items.length);
  return staff;
}

/** Asserts the public cards are the staff rows' Products in the same order (parity, C4). */
export function expectParity(cards: PublicCard[], staff: MostSoldStaffBody): void {
  expect(cards.map((card) => card.id), 'the public read lists the staff Products in order').toEqual(staff.items.map((row) => row.productId));
  expect(cards.map((card) => card.name)).toEqual(staff.items.map((row) => row.name));
}

/** The two reads of a run: the public route through `http`, and the staff route through a staff `ApiSession`. */
export function mostSoldApi(http: APIRequestContext) {
  return {
    public: {
      /** The raw public read; `suffix` is appended to the path (a query string the route must ignore). */
      raw: (suffix = '', headers: Record<string, string> = {}): Promise<APIResponse> =>
        http.get(`${apiUrl}${mostSoldRoutes.public}${suffix}`, { headers }),
      /** A checked public read: the headers of every public read and a body that passes `checkPublicBody`. */
      async read(): Promise<PublicCard[]> {
        return checkPublicBody(await expectPublicJson<unknown>(await http.get(`${apiUrl}${mostSoldRoutes.public}`)));
      },
    },
    staff: (session: ApiSession) => ({
      /** The raw staff read; `token` null sends no Authorization header. */
      raw: (suffix = '', token?: string | null): Promise<APIResponse> =>
        session.call('GET', `${mostSoldRoutes.staff}${suffix}`, { token }),
      /** A checked staff read: `200`, `no-store`, a correlation id and a body that passes `checkStaffBody`. */
      async read(): Promise<MostSoldStaffBody> {
        const response = await session.call('GET', mostSoldRoutes.staff);
        expect(response.status(), 'staff Most Sold read').toBe(200);
        expect(response.headers()['cache-control'] ?? '').toMatch(/(^|[\s,])no-store($|[\s,])/);
        expect(response.headers()['x-request-id'] ?? '').toMatch(/^[A-Za-z0-9_-]{1,64}$/);
        return checkStaffBody(await response.json());
      },
    }),
  };
}

// ───────────────────────────────────────────── The run ─────────────────────────────────────────────

type MostSoldRunRow = { computedAt: string; businessDate: string } | null;

/** The singleton run row (`most_sold_runs`), or null while it holds none. */
function readMostSoldRun(): MostSoldRunRow {
  const schema = checkedTarget('readMostSoldRun');
  const row = psql(`SELECT computed_at, business_date FROM ${schema}.most_sold_runs;`);
  if (row === '') return null;
  const [computedAt, businessDate] = row.split('|');
  return { computedAt, businessDate };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Forces one real recalculation and waits for it: reads `computed_at`, sets the stored `business_date` back one day (so
 * the packaged API's 1 s check, `APP_MOST_SOLD_CHECK_INTERVAL=PT1S`, finds the run due) and polls until `computed_at`
 * changes. Bounded; a timeout throws, it is never a pass. Refuses to reset a row that does not exist (a never-calculated
 * ranking: the start-up run has not happened).
 */
export async function awaitMostSoldRun(timeoutMs = 30_000, pollMs = 250): Promise<void> {
  const schema = checkedTarget('awaitMostSoldRun');
  const before = readMostSoldRun();
  if (before === null) throw new Error('awaitMostSoldRun refuses to reset a never-calculated Most Sold: there is no run row');
  const moved = psql(`WITH moved AS (UPDATE ${schema}.most_sold_runs SET business_date = business_date - 1 RETURNING 1)`
    + ' SELECT count(*) FROM moved;');
  if (moved !== '1') throw new Error('awaitMostSoldRun moved no single run row');
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const now = readMostSoldRun();
    if (now !== null && now.computedAt !== before.computedAt) return;
    if (Date.now() >= deadline) throw new Error(`The Most Sold run did not recalculate within ${timeoutMs} ms`);
    await sleep(pollMs);
  }
}

// ───────────────────────────────────────────── Sales desk ─────────────────────────────────────────────

/** The actors that build Orders: a Customer, a Moderator (collects), a DeliveryPerson, and the Orders it has placed. */
export type SalesDesk = {
  api: APIRequestContext; admin: ApiActor; customer: Customer; staff: ApiSession; courier: DeliveryActor;
  /** Tracking Numbers of every Order the desk placed, for the cleanup. */
  tracked: string[];
};

/** Opens a desk: a fresh Customer, Moderator and DeliveryPerson, signed in through the API. `admin` creates the Products. */
export async function openDesk(api: APIRequestContext, admin: ApiActor): Promise<SalesDesk> {
  const customer = await registerThroughApi(api);
  const staff = await apiStaff(api, 'MODERATOR');
  return { api, admin, customer, staff: staff.session, courier: await deliveryPerson(api), tracked: [] };
}

export async function closeDesk(desk: SalesDesk): Promise<void> {
  await desk.staff.dispose();
  await desk.courier.session.dispose();
}

/** A fresh Category with `count` active, priced Medicines named `<label> <n> <token>` (price 25.00). */
export async function mostSoldProducts(admin: ApiActor, label: string, count: number): Promise<Product[]> {
  const category = await createCategory(admin, `${label} ${token()}`);
  const products: Product[] = [];
  for (let index = 1; index <= count; index += 1) {
    products.push(await activeProduct(admin, medicineDraft(category.id, { name: `${label} ${index} ${token()}` }), '25.00'));
  }
  return products;
}

/** One placed account Order of `quantity` of `product` for the desk's Customer; its Tracking Number is tracked for cleanup. */
async function placeUnits(desk: SalesDesk, product: Pick<Product, 'id'>, quantity: number): Promise<FixtureOrder> {
  const placed = await placeAccountOrderThroughApi(desk.api, desk.customer, [{ productId: product.id, quantity }], syntheticRecipient());
  desk.tracked.push(placed.order.trackingNumber);
  return { trackingNumber: placed.order.trackingNumber, orderId: orderIdOf(placed.order.trackingNumber), placedAt: placed.order.placedAt };
}

/** The Dhaka wall times of a past sale: placed at 10:00 and collected at 14:00 on `date`. Pure. */
export function soldOnDay(date: string): { placed: string; collected: string } {
  return { placed: dhakaInstant(date, '10:00'), collected: dhakaInstant(date, '14:00') };
}

/**
 * A counting sale: `quantity` of `product` placed on `when.placed` (D−1 or earlier, in the real past), delivered and
 * collected at the total (`collectedOn`). Without `delivered` the Delivered change shifts with the placement.
 */
export async function soldPaid(desk: SalesDesk, product: Pick<Product, 'id'>, quantity: number,
  when: { placed: string; collected: string; delivered?: string }): Promise<CollectedOrder & { units: number }> {
  const order = await placeUnits(desk, product, quantity);
  const collected = await collectedOn(desk.staff, order, desk.courier, when);
  return { ...collected, units: quantity };
}

/** A sale the test sizes itself: `units` of `product`, as the test hand-adds them. */
export type Sale = { product: Pick<Product, 'id' | 'name'>; units: number };

/**
 * The number k of padding rounds (99 units to every sold Product) after which the smallest of `units` beats `top`. Pure.
 * Throws an environment-block error when it takes more than `maxPadding` rounds.
 */
function paddingFor(units: number[], top: number, perOrder = lineMaximum, limit = maxPadding): number {
  const smallest = Math.min(...units);
  const rounds = smallest > top ? 0 : Math.floor((top - smallest) / perOrder) + 1;
  if (rounds > limit) {
    throw new Error(`ENVIRONMENT BLOCK: the shared schema's top Product sold ${top} units; more than ${limit} padding Orders are needed`);
  }
  return rounds;
}

/**
 * Sizes the case's Products above every other Product (the shared schema keeps earlier specs' Orders). The caller has
 * placed its own base Orders (`sales` holds their units). First calls `awaitMostSoldRun` (the staff list is read from the
 * last run), reads the highest `units` of the other Products and adds 99-unit paid Orders to every case Product until the
 * smallest exceeds it. Returns the padding rounds, so the caller adds `99 × padding` to each expected total.
 */
export async function outrank(desk: SalesDesk, sales: Sale[], when: { placed: string; collected: string }): Promise<number> {
  await awaitMostSoldRun();
  const own = new Set(sales.map((sale) => sale.product.id));
  const list = await mostSoldApi(desk.api).staff(desk.staff).read();
  const top = Math.max(0, ...list.items.filter((row) => !own.has(row.productId)).map((row) => row.units));
  const rounds = paddingFor(sales.map((sale) => sale.units), top);
  for (let round = 0; round < rounds; round += 1) {
    for (const sale of sales) await soldPaid(desk, sale.product, lineMaximum, when);
  }
  return rounds;
}

/**
 * The cleanup of a case (plan 4.2): moves the desk's Orders to D−40, forces a run and asserts none of `products` stays in
 * the public read, so later specs see no row of Ticket 49 Products. `today` is the Dhaka date the case read at its start.
 */
export async function cleanupSales(desk: SalesDesk, products: Pick<Product, 'id'>[], today: string): Promise<void> {
  const old = dhakaInstant(dateOffset(today, -40), '10:00');
  for (const trackingNumber of desk.tracked.splice(0)) shiftOrderTo(trackingNumber, old);
  await awaitMostSoldRun();
  const ids = (await mostSoldApi(desk.api).public.read()).map((card) => card.id);
  for (const product of products) expect(ids, 'the case Product left the ranking').not.toContain(product.id);
}

// ───────────────────────────────────────────── Copy ─────────────────────────────────────────────

/** The plan's strings (Impl 8); `messages/en.json` is the source, these are what the pages must show. */
export const mostSoldCopy = {
  title: 'Most Sold',
  window: 'Last 30 days',
  rank: (n: number) => `Rank #${n}`,
  cardSubtitle: 'rolling 30 days · nightly · delivered, paid, kept',
  freshness: (calculatedAt: string, from: string, to: string) =>
    `Calculated ${formatDateTime(calculatedAt)} · orders placed ${formatDate(from)} – ${formatDate(to)} · Asia/Dhaka`,
  never: 'Not calculated yet. Most Sold is calculated nightly.',
  empty: 'No paid, delivered sales in this period.',
  columns: ['#', 'Product', 'Sale unit', 'Units'],
  /** Not given by the plan: assumptions recorded in `docs/ticket-49-e2e.md`. */
  loading: 'Loading Most Sold…',
  loadFailed: 'Couldn\'t load Most Sold.',
  retry: 'Retry',
  accessDenied: 'You don’t have permission to do that.',
  /** What no other promotional row may say (E2E-18-06 and E2E-49-42). */
  absentRows: ['Featured', 'New arrivals', 'Trending', 'Recommended'],
};

// ───────────────────────────────────────────── Page objects ─────────────────────────────────────────────

/** The homepage Most Sold row (contract: `section#most-sold` named by its "Most Sold" h2, after Offers). */
export function homeMostSold(page: Page) {
  const section = page.locator('main section#most-sold');
  const cards = section.getByRole('article');
  return {
    section,
    region: page.getByRole('main').getByRole('region', { name: mostSoldCopy.title, exact: true }),
    heading: section.getByRole('heading', { level: 2, name: mostSoldCopy.title, exact: true }),
    window: section.getByText(mostSoldCopy.window, { exact: true }),
    cards,
    card: (name: string) => cards.filter({ has: page.getByRole('link', { name, exact: true }) }),
    nameLinks: section.locator('article a.name'),
    ranks: section.locator('article .rank'),
    /** The row after Offers, in DOM order. */
    afterOffers: page.locator('main section#offers + section#most-sold'),
    async names(): Promise<string[]> {
      return (await section.locator('article a.name').allInnerTexts()).map((name) => name.replace(/\s+/g, ' ').trim());
    },
  };
}

/** The Reports page's Most Sold card, with card-scoped locators (the card's own `alert`, not `reportUi(page).alert`). */
export function reportsMostSold(page: Page) {
  const section = page.getByRole('main').locator('section[aria-labelledby="most-sold-title"]');
  return {
    section,
    heading: section.getByRole('heading', { name: mostSoldCopy.title, exact: true }),
    table: section.getByRole('table'),
    headers: section.locator('thead th'),
    rows: section.locator('tbody tr'),
    /** The in-card danger alert of a failed read (`role="alert"`, never focused). */
    alert: section.getByRole('alert'),
    retry: section.getByRole('button', { name: mostSoldCopy.retry, exact: true }),
    loading: section.getByText(mostSoldCopy.loading, { exact: true }),
    never: section.getByText(mostSoldCopy.never, { exact: true }),
    empty: section.getByText(mostSoldCopy.empty, { exact: true }),
    freshness: section.getByText(/^Calculated /),
    async table2d(): Promise<string[][]> {
      return section.locator('tbody tr').evaluateAll((rows) =>
        rows.map((row) => Array.from(row.children, (cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim())));
    },
  };
}

// ───────────────────────────────────────────── Stubbed staff read ─────────────────────────────────────────────

/** Answers every staff Most Sold read of `page` with `status` and `body` (until the returned stop). */
export async function stubMostSold(page: Page, answer: () => { status: number; body: unknown }) {
  const handler = async (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const { status, body } = answer();
    return route.fulfill({ status, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
  };
  const matcher = (url: URL) => url.origin === apiUrl && url.pathname === mostSoldRoutes.staff;
  await page.route(matcher, handler);
  return () => page.unroute(matcher, handler);
}

export const mostSoldFailure = (status: number, code: string) => ({
  status, body: { code, message: 'Synthetic failure.', requestId: 'synthetic-most-sold' },
});
