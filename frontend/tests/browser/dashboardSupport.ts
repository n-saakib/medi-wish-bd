import { expect, type Locator, type Page, type Response, type Route } from '@playwright/test';
import type { RequestMatch } from './accountRecoverySupport';
import type { ApiSession } from './apiSession';
import { cancelApi, storedStatus, syntheticCancelReason } from './cancellationSupport';
import { collectionApi, collectionRows, deliveredAt, minuteFloor, recordBody } from './codCollectionSupport';
import { outcomeApi } from './deliveryOutcomeSupport';
import { answeredWhere, readyOrder, settledGoto, type DeliveryActor } from './dispatchSupport';
import { reviewApi, type FixtureOrder } from './manualReviewSupport';
import { loosely } from './reportsSupport';
import {
  checkedTrackingNumber, expectQueueResponse, orderVersion, queueQuery, staffOrdersApi, storedOrderOf, type QueueFilter,
} from './staffOrdersSupport';
import { apiUrl, checkedTarget, psql } from './testApi';
import { formatDateTime } from '../../src/lib/dateTime';

/**
 * Ticket 48 (Monitor current fulfillment, review and refund work) helpers for the browser and Node tests (e2e plan
 * section 5): the route, an API client, the exact-shape check of a work-queue body, per-queue deltas and count parity, the
 * one-Order aging SQL, the page object of the Dashboard, request matchers, the response capture, the settle wait, the held
 * older read, the failure and stub routes, the request counter and the copy. The expected strings come from the impl plan
 * (sections 8.2 to 8.4), which `messages/en.json` must follow.
 *
 * Written test-first on 2026-12-19, before the feature: every check follows the implementation plan's contract.
 */

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

export const workQueuesRoute = '/api/staff/work-queues';
export const dashboardPath = '/staff/dashboard';

/** The ten queues in the D3 order (the `StaffOrderFilter` names, so the drill-down is a direct mapping). */
export const queueNames = ['PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY', 'REVIEW',
  'CASH_TO_RECORD', 'REFUNDS', 'REFUNDS_TO_SEND', 'MESSAGES'] as const;
export type QueueName = typeof queueNames[number];
/** The queues that carry an age (every queue but `MESSAGES`). */
export const agedQueues = queueNames.filter((name) => name !== 'MESSAGES');

export type QueueEntry = { queue: QueueName; count: number; oldestSince: string | null; aging: number[] | null };
export type LoadPerson = { username: string; ready: number; out: number };
/** The `200` body (Impl C2), in the server's key order. */
export type WorkQueuesBody = {
  asOf: string; agingBoundaryHours: number[]; queues: QueueEntry[];
  deliveryLoad: { people: LoadPerson[]; totalPeople: number };
};
export const workQueuesKeyOrder = ['asOf', 'agingBoundaryHours', 'queues', 'deliveryLoad'];
export const queueEntryKeys = ['queue', 'count', 'oldestSince', 'aging'];
export const loadPersonKeys = ['username', 'ready', 'out'];
export const deliveryLoadKeys = ['people', 'totalPeople'];
export const maxLoadPeople = 50;

/** The Orders tab a queue's tile links to (C8), or null for `OUT_FOR_DELIVERY`, which has no tab. */
export function queueTabFor(queue: QueueName): QueueFilter | null {
  return queue === 'OUT_FOR_DELIVERY' ? null : (queue as QueueFilter);
}

/** The `GET /api/staff/orders` filter whose `totalItems` must equal the queue's count (C6), or null for `OUT_FOR_DELIVERY`. */
export function listFilterFor(queue: QueueName): QueueFilter | null {
  return queue === 'OUT_FOR_DELIVERY' ? null : (queue as QueueFilter);
}

/** The href of a queue's tile (C8), or null. */
export function queueHrefFor(queue: QueueName): string | null {
  const tab = queueTabFor(queue);
  return tab === null ? null : `/staff/orders?tab=${tab}`;
}

const instantPattern = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3}|\.\d{6}|\.\d{9})?Z$/;
const trackingShaped = /^MW-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;

/** Orders `left` and `right` by Unicode code point, as the server's `COLLATE "C"` does. */
function codePointOrder(left: string, right: string): number {
  const a = Array.from(left, (char) => char.codePointAt(0) ?? 0);
  const b = Array.from(right, (char) => char.codePointAt(0) ?? 0);
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) if (a[index] !== b[index]) return a[index] - b[index];
  return a.length - b.length;
}

/**
 * Asserts a work-queue body (Impl C2, C3): exactly the four keys in order, a UTC `asOf` with 0, 3, 6 or 9 fraction digits,
 * two increasing positive integer boundaries, the ten queues in order with exactly the four queue keys, aging that sums to the
 * count, `oldestSince` null exactly when the count is 0, `MESSAGES` never aged, at most 50 people with the three person keys,
 * `ready + out` of at least 1, the load order (most loaded first, then username by code point), and `totalPeople` of at
 * least the people listed. Messages name the key, never a value. Returns the body.
 */
export function expectWorkQueues(body: unknown): WorkQueuesBody {
  expect(typeof body === 'object' && body !== null && !Array.isArray(body), 'the body is an object').toBe(true);
  const value = body as WorkQueuesBody;
  expect(Object.keys(value), 'the C2 keys, in order').toEqual(workQueuesKeyOrder);
  expect(typeof value.asOf === 'string' && instantPattern.test(value.asOf), 'asOf is a UTC instant').toBe(true);
  const boundaries = value.agingBoundaryHours;
  expect(Array.isArray(boundaries) && boundaries.length === 2
    && boundaries.every((hours) => Number.isInteger(hours) && hours > 0) && boundaries[0] < boundaries[1],
  'agingBoundaryHours are two increasing positive integers').toBe(true);
  expect(Array.isArray(value.queues), 'queues is a list').toBe(true);
  expect(value.queues.map((entry) => (entry as { queue?: unknown }).queue), 'the ten queues, in the D3 order').toEqual([...queueNames]);
  for (const entry of value.queues) {
    const name = entry.queue;
    expect(Object.keys(entry), `${name}: the four queue keys, in order (no id or Tracking Number key)`).toEqual(queueEntryKeys);
    expect(Object.keys(entry).some((key) => trackingShaped.test(key)), `${name}: no Tracking-Number-shaped key`).toBe(false);
    expect(isCount(entry.count), `${name}: count is a whole number`).toBe(true);
    if (name === 'MESSAGES') {
      expect(entry.oldestSince, 'MESSAGES: oldestSince is null').toBeNull();
      expect(entry.aging, 'MESSAGES: aging is null').toBeNull();
      continue;
    }
    expect(Array.isArray(entry.aging) && entry.aging.length === 3 && entry.aging.every(isCount), `${name}: aging is three counts`).toBe(true);
    const aging = entry.aging as number[];
    expect(aging[0] + aging[1] + aging[2], `${name}: aging sums to the count`).toBe(entry.count);
    if (entry.count === 0) expect(entry.oldestSince, `${name}: oldestSince is null for an empty queue`).toBeNull();
    else {
      expect(typeof entry.oldestSince === 'string' && instantPattern.test(entry.oldestSince), `${name}: oldestSince is a UTC instant`).toBe(true);
    }
  }
  const load = value.deliveryLoad;
  expect(typeof load === 'object' && load !== null && !Array.isArray(load), 'deliveryLoad is an object').toBe(true);
  expect(Object.keys(load), 'the deliveryLoad keys, in order').toEqual(deliveryLoadKeys);
  expect(Array.isArray(load.people) && load.people.length <= maxLoadPeople, 'at most 50 people').toBe(true);
  for (const person of load.people) {
    expect(Object.keys(person), 'the three person keys, in order').toEqual(loadPersonKeys);
    expect(typeof person.username === 'string' && person.username.length >= 1 && person.username.length <= 50,
      'a username of 1 to 50 characters').toBe(true);
    expect(isCount(person.ready) && isCount(person.out) && person.ready + person.out >= 1, 'ready and out are counts adding to at least 1').toBe(true);
  }
  load.people.slice(1).forEach((person, index) => {
    const previous = load.people[index];
    const [before, after] = [previous.ready + previous.out, person.ready + person.out];
    expect(after <= before, 'people are ordered by load, most loaded first').toBe(true);
    if (after === before) expect(codePointOrder(previous.username, person.username) < 0, 'equal loads are ordered by username').toBe(true);
  });
  expect(isCount(load.totalPeople) && load.totalPeople >= load.people.length, 'totalPeople is at least the people listed').toBe(true);
  return value;
}

/** `after - before` for each queue: the count and, for an aged queue, each bucket. Pure. */
export type QueueDelta = { count: number; aging: number[] | null };
export function queueDelta(before: WorkQueuesBody, after: WorkQueuesBody): Record<QueueName, QueueDelta> {
  const delta = {} as Record<QueueName, QueueDelta>;
  for (const entry of after.queues) {
    const earlier = before.queues.find((candidate) => candidate.queue === entry.queue);
    if (!earlier) throw new Error('queueDelta needs both bodies to list every queue');
    delta[entry.queue] = {
      count: entry.count - earlier.count,
      aging: entry.aging === null || earlier.aging === null ? null : entry.aging.map((bucket, index) => bucket - (earlier.aging as number[])[index]),
    };
  }
  return delta;
}

/** The queue's entry of a body. */
export function entryOf(body: WorkQueuesBody, queue: QueueName): QueueEntry {
  const entry = body.queues.find((candidate) => candidate.queue === queue);
  if (!entry) throw new Error('The body lists no such queue');
  return entry;
}

/** A person's `{ready, out}` in a body's delivery load, or null when not listed. */
export function loadOf(body: WorkQueuesBody, username: string): { ready: number; out: number } | null {
  const person = body.deliveryLoad.people.find((candidate) => candidate.username === username);
  return person ? { ready: person.ready, out: person.out } : null;
}

// ───────────────────────────────────────────── API client ─────────────────────────────────────────────

/**
 * An API client for one signed-in session. `raw` sends any query string (with or without its `?`) with any method;
 * `read` is a checked `200` read: `no-store`, a request id and the exact body shape.
 */
export function workQueuesApi(session: ApiSession) {
  const send = (query: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'GET',
    options: { token?: string | null; headers?: Record<string, string> } = {}) => session.call(method,
    `${workQueuesRoute}${query === '' ? '' : query.startsWith('?') ? query : `?${query}`}`,
    { headers: options.headers, ...(options.token === undefined ? {} : { token: options.token }) });
  return {
    raw: send,
    async read(): Promise<WorkQueuesBody> {
      const response = await send('');
      expect(response.status(), 'the work-queue read is accepted').toBe(200);
      expect(response.headers()['cache-control'] ?? '', 'the work-queue answer is no-store').toMatch(/no-store/);
      expect(response.headers()['x-request-id'] ?? '', 'the work-queue answer carries a request id').not.toBe('');
      return expectWorkQueues(await response.json());
    },
  };
}
export type WorkQueuesApi = ReturnType<typeof workQueuesApi>;

/**
 * C6: every queue's count but `OUT_FOR_DELIVERY` equals `totalItems` of the Orders list with its filter. The caller
 * guarantees no write between the read of `body` and these list reads (a browser run has `workers: 1`; N-48-02 uses the
 * quiet-window rule).
 */
export async function expectParity(session: ApiSession, body: WorkQueuesBody): Promise<void> {
  const orders = staffOrdersApi(session);
  for (const entry of body.queues) {
    const filter = listFilterFor(entry.queue);
    if (filter === null) continue;
    const page = await expectQueueResponse(await orders.queue(queueQuery(filter, 0)), { page: 0, status: filter });
    expect(page.totalItems, `${entry.queue}: the dashboard count equals the list total`).toBe(entry.count);
  }
}

// ───────────────────────────────────────────── Aging SQL ─────────────────────────────────────────────

/**
 * Every timestamp `ageBy` moves (e2e plan 3.1), per table: the columns and the key that joins the Order. Never
 * `outbox_events` or `notification_deliveries`: no queue ages from them, and moving them would feed Ticket 53's backlog
 * query and reorder Ticket 52's failed-message lists.
 */
export const agedColumns: readonly { table: string; columns: string[]; key: 'order_id' | 'id' }[] = [
  { table: 'order_status_changes', columns: ['occurred_at'], key: 'order_id' },
  { table: 'order_reviews', columns: ['occurred_at'], key: 'order_id' },
  { table: 'order_assignments', columns: ['occurred_at'], key: 'order_id' },
  { table: 'order_revisions', columns: ['occurred_at'], key: 'order_id' },
  { table: 'cancellation_requests', columns: ['requested_at'], key: 'order_id' },
  { table: 'cancellation_request_notes', columns: ['noted_at'], key: 'order_id' },
  { table: 'refund_requests', columns: ['requested_at', 'decided_at'], key: 'order_id' },
  { table: 'cod_collections', columns: ['collected_at', 'recorded_at'], key: 'order_id' },
  { table: 'refunds', columns: ['recorded_at'], key: 'order_id' },
  { table: 'orders', columns: ['placed_at', 'dispatched_at'], key: 'id' },
];

/** `age` as a SQL interval literal body after checking it (a non-negative whole number and a unit); throws naming `helper`. */
function checkedAge(helper: string, age: string): string {
  const match = /^(\d{1,9}) (second|minute|hour|day)s?$/.exec(age);
  if (!match) throw new Error(`${helper} accepts only an age such as "2 days" or "90 minutes"`);
  return `${match[1]} ${match[2]}s`;
}

/** The SQL that moves every `agedColumns` timestamp of the Order with `trackingNumber` by `delta` (a checked SQL expression). */
export function agingStatement(schema: string, trackingNumber: string, delta: string): string {
  const moves = agedColumns.map(({ table, columns, key }, index) => ` m${index} AS (UPDATE ${schema}.${table} x SET `
    + `${columns.map((column) => `${column} = x.${column} + d.delta`).join(', ')} FROM d WHERE x.${key} = d.id RETURNING 1)`);
  return `WITH d AS (SELECT o.id, (${delta}) AS delta FROM ${schema}.orders o WHERE o.tracking_number = '${trackingNumber}'),`
    + `${moves.join(',')} SELECT count(*) FROM m${agedColumns.length - 1};`;
}

/** The SQL expression of the Order's anchor for `queue` (D4): `placed_at`, a refund's `requested_at` or `decided_at`. */
export function anchorSql(schema: string, queue: QueueName): string {
  if (queue === 'MESSAGES') throw new Error('MESSAGES has no age');
  if (queue === 'REFUNDS') {
    return `(SELECT r.requested_at FROM ${schema}.refund_requests r WHERE r.order_id = o.id AND r.state = 'PENDING_REVIEW')`;
  }
  if (queue === 'REFUNDS_TO_SEND') {
    return `(SELECT r.decided_at FROM ${schema}.refund_requests r WHERE r.order_id = o.id AND r.state = 'APPROVED'`
      + ` AND NOT EXISTS (SELECT 1 FROM ${schema}.refunds f WHERE f.refund_request_id = r.id))`;
  }
  return 'o.placed_at';
}

/** The table and column whose minimum is the oldest anchor of any Order in `queue`'s kind (a loose bound, never younger). */
function oldestAnchorSql(schema: string, queue: QueueName): string {
  if (queue === 'MESSAGES') throw new Error('MESSAGES has no age');
  if (queue === 'REFUNDS') return `SELECT min(requested_at) FROM ${schema}.refund_requests`;
  if (queue === 'REFUNDS_TO_SEND') return `SELECT min(decided_at) FROM ${schema}.refund_requests`;
  return `SELECT min(placed_at) FROM ${schema}.orders`;
}

/** The queue's anchor of the Order, as a UTC instant with microseconds read back from SQL. */
function readAnchor(helper: string, schema: string, trackingNumber: string, queue: QueueName): string {
  const instant = psql(`SELECT to_char((${anchorSql(schema, queue)}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`
    + ` FROM ${schema}.orders o WHERE o.tracking_number = '${trackingNumber}';`);
  if (!instantPattern.test(instant)) throw new Error(`${helper} found no ${queue} anchor to read back`);
  return instant;
}

/**
 * Moves every timestamp of one Order (by Tracking Number) back by `age` ("2 days", "90 minutes"): the browser twin of
 * `WorkQueueTestApi.ageBy`. Throws unless exactly one Order moved.
 */
export function ageBy(trackingNumber: string, age: string): void {
  const interval = checkedAge('ageBy', age);
  const schema = checkedTarget('ageBy');
  const tracking = checkedTrackingNumber('ageBy', trackingNumber);
  const moved = psql(agingStatement(schema, tracking, `-interval '${interval}'`));
  if (moved !== '1') throw new Error('ageBy moved no single Order');
}

/**
 * Moves the Order's own history so its anchor for `queue` becomes `age` before now (`age` as for `ageBy`), and returns that
 * anchor read back from SQL (the browser twin of `ageTo`). The anchor is `placed_at` for an Order queue, the pending
 * request's `requested_at` for REFUNDS and the approved, unrecorded request's `decided_at` for REFUNDS_TO_SEND. Throws unless
 * exactly one Order moved; `MESSAGES` has no age.
 */
export function ageOrder(trackingNumber: string, queue: QueueName, age: string): string {
  const interval = checkedAge('ageOrder', age);
  const schema = checkedTarget('ageOrder');
  const tracking = checkedTrackingNumber('ageOrder', trackingNumber);
  const moved = psql(agingStatement(schema, tracking, `(now() - interval '${interval}') - ${anchorSql(schema, queue)}`));
  if (moved !== '1') throw new Error('ageOrder moved no single Order');
  return readAnchor('ageOrder', schema, tracking, queue);
}

/**
 * Makes the Order the oldest of `queue` on the shared schema: reads the oldest anchor of that kind in SQL and `ageOrder`s
 * the Order one day plus `extraMinutes` (default a random 1 to 59) beyond it. Returns the Order's anchor read back from
 * SQL. Its age is not a fixed literal: leftovers from earlier runs change the minimum.
 */
export function olderThanAll(queue: QueueName, trackingNumber: string, extraMinutes = 1 + Math.floor(Math.random() * 59)): string {
  const schema = checkedTarget('olderThanAll');
  const tracking = checkedTrackingNumber('olderThanAll', trackingNumber);
  if (!Number.isInteger(extraMinutes) || extraMinutes < 0 || extraMinutes > 1_000) throw new Error('olderThanAll accepts a small whole number of minutes');
  const oldest = psql(`SELECT coalesce(floor(extract(epoch FROM now() - (${oldestAnchorSql(schema, queue)})))::bigint, 0);`);
  if (!/^\d{1,12}$/.test(oldest)) throw new Error('olderThanAll read no oldest age');
  return ageOrder(tracking, queue, `${Number(oldest) + 86_400 + extraMinutes * 60} seconds`);
}

/** The instants equal to the millisecond (a body has 0 to 9 fraction digits, SQL has 6). */
export function sameInstant(left: string, right: string): boolean {
  return Math.floor(Date.parse(left)) === Math.floor(Date.parse(right));
}

// ───────────────────────────────────────────── Copy and age text ─────────────────────────────────────────────

/** The plan's strings (Impl 8.2, 8.3, 8.4); `messages/en.json` is the source, these are what the page must show. */
export const dashboardCopy = {
  title: 'Dashboard',
  intro: 'Current work waiting for staff, whenever it was placed.',
  link: 'Dashboard',
  inProgress: 'Orders in progress',
  needsAction: 'Needs action',
  tiles: {
    PLACED: 'Placed', CONFIRMED: 'Confirmed', READY_FOR_DELIVERY: 'Ready for delivery', OUT_FOR_DELIVERY: 'Out for delivery',
    FAILED_DELIVERY: 'Failed delivery', REVIEW: 'Review', CASH_TO_RECORD: 'Cash to record', REFUNDS: 'Refunds to review',
    REFUNDS_TO_SEND: 'Refunds to send', MESSAGES: 'Failed messages',
  } as Record<QueueName, string>,
  oldest: (age: string) => `Oldest ${age}`,
  updated: (instant: string) => `Updated ${formatDateTime(instant)}`,
  refresh: 'Refresh',
  retry: 'Retry',
  waiting: 'Waiting time',
  waitingCaption: 'Waiting time by queue',
  waitingColumns: ['Queue'],
  waitingNote: 'Orders count from when they were placed; refunds from when they were requested or approved.',
  waitingEmpty: 'Nothing is waiting.',
  loadSummary: (people: number) => `Delivery load (${people} ${people === 1 ? 'person' : 'people'})`,
  loadColumns: ['Person', 'Ready', 'Out'],
  loadTruncated: (total: number) => `Showing the 50 busiest of ${total}.`,
  loadEmpty: 'No orders are assigned to delivery people.',
  loading: 'Loading dashboard…',
  loadFailed: 'Couldn\'t load the dashboard.',
  refreshFailed: (time: string) => `Couldn't refresh. Showing data from ${time}.`,
  denied: 'You don’t have permission to do that.',
  /** Strings that must never appear: the money row and the staff sidebar are not built (impl 8.5). */
  absent: ['Net collections', 'Collected payments', 'Sidebar'],
};

/** The Staff home link of the Dashboard (first of "Staff pages"). */
export function dashboardLink(page: Page): Locator {
  return page.getByRole('navigation', { name: 'Staff pages' }).getByRole('link', { name: dashboardCopy.link, exact: true });
}

/**
 * The age text of `seconds` as the tile shows it (`ageParts`, impl 8.2 item 3): under a minute "under 1 min", then
 * "{m} min", "{h} h" below a day, else "{d} d {h} h". A negative age counts as 0.
 */
export function ageText(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  if (total < 60) return 'under 1 min';
  if (total < 3_600) return `${Math.floor(total / 60)} min`;
  if (total < 86_400) return `${Math.floor(total / 3_600)} h`;
  return `${Math.floor(total / 86_400)} d ${Math.floor((total % 86_400) / 3_600)} h`;
}

/** The age text of a queue entry in `body`: `asOf - oldestSince`, never the device clock. */
export function oldestText(body: WorkQueuesBody, queue: QueueName): string | null {
  const since = entryOf(body, queue).oldestSince;
  return since === null ? null : ageText((Date.parse(body.asOf) - Date.parse(since)) / 1000);
}

/** One boundary as the Waiting time labels write it: days when a multiple of 24 hours, else hours. */
function boundaryUnit(hours: number): { value: number; unit: 'day' | 'hour' } {
  return hours % 24 === 0 ? { value: hours / 24, unit: 'day' } : { value: hours, unit: 'hour' };
}

/**
 * The three Waiting time column labels for `boundaries` (impl 8.2 item 4): "Under {b1}", "{b1} to {b2}" with the first unit
 * dropped when both share a unit, "{b2} or more". `[24, 72]` gives "Under 1 day", "1 to 3 days", "3 days or more".
 */
export function bucketLabels(boundaries: number[]): [string, string, string] {
  const [first, second] = boundaries.map(boundaryUnit);
  const write = ({ value, unit }: { value: number; unit: string }) => `${value} ${unit}${value === 1 ? '' : 's'}`;
  const between = first.unit === second.unit ? `${first.value} to ${write(second)}` : `${write(first)} to ${write(second)}`;
  return [`Under ${write(first)}`, between, `${write(second)} or more`];
}

/** The 0-based Waiting time bucket an anchor falls in at `asOf` (an age exactly on a boundary falls in the older bucket). */
export function bucketOf(asOf: string, since: string, boundaries: number[]): 0 | 1 | 2 {
  const hours = (Date.parse(asOf) - Date.parse(since)) / 3_600_000;
  return hours < boundaries[0] ? 0 : hours < boundaries[1] ? 1 : 2;
}

// ───────────────────────────────────────────── Page object ─────────────────────────────────────────────

/** Locators of the Dashboard by role, label and class (Impl 8.2). */
export function dashboardUi(page: Page) {
  const main = page.getByRole('main');
  const region = (name: string) => main.getByRole('region', { name, exact: true });
  const sectionOf = (queue: QueueName) => region(['PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY']
    .includes(queue) ? dashboardCopy.inProgress : dashboardCopy.needsAction);
  const tile = (queue: QueueName) => {
    const card = sectionOf(queue).locator('.kpi').filter({ has: page.getByText(dashboardCopy.tiles[queue], { exact: true }) });
    return { card, label: card.locator('.label'), value: card.locator('.value'), oldest: card.locator('.delta') };
  };
  const waiting = main.getByRole('table', { name: dashboardCopy.waitingCaption, exact: true });
  const waitingRow = (queue: QueueName) => waiting.locator('tbody tr')
    .filter({ has: page.locator('th', { hasText: new RegExp(`^${dashboardCopy.tiles[queue]}$`) }) });
  const load = main.locator('details').filter({ has: page.locator('summary', { hasText: /^Delivery load/ }) });
  const loadTable = load.getByRole('table');
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  return {
    main,
    heading: main.getByRole('heading', { level: 1, name: dashboardCopy.title, exact: true }),
    intro: main.getByText(dashboardCopy.intro, { exact: true }),
    inProgress: region(dashboardCopy.inProgress),
    needsAction: region(dashboardCopy.needsAction),
    tile,
    tiles: main.locator('.kpi'),
    /** The `.freshness` line ("Updated …"); `.is-stale` marks a figure older than one interval or a failed refresh. */
    freshness: main.locator('.freshness'),
    staleDot: main.locator('.freshness.is-stale'),
    updated: main.locator('.freshness').filter({ hasText: /^Updated / }),
    refresh: button(dashboardCopy.refresh),
    retry: button(dashboardCopy.retry),
    waiting,
    waitingHeaders: waiting.getByRole('columnheader'),
    waitingRow,
    waitingRows: waiting.locator('tbody tr'),
    waitingCells: (queue: QueueName) => waitingRow(queue).locator('td'),
    waitingNote: main.getByText(dashboardCopy.waitingNote, { exact: true }),
    waitingEmpty: main.getByText(dashboardCopy.waitingEmpty, { exact: true }),
    load,
    loadSummary: load.locator('summary'),
    loadTable,
    loadRows: loadTable.locator('tbody tr'),
    loadRow: (username: string) => loadTable.locator('tbody tr').filter({ has: page.getByText(username, { exact: true }) }),
    loadTruncated: load.getByText(/^Showing the 50 busiest of /),
    loadEmpty: load.getByText(dashboardCopy.loadEmpty, { exact: true }),
    loading: main.getByRole('status').filter({ hasText: dashboardCopy.loading }),
    /** The danger alert of a failed first load or a denied read (`role="alert"`). */
    alert: main.getByRole('alert'),
    /** The warn alert of a failed refresh (a polite `role="status"`). */
    refreshAlert: main.getByRole('status').filter({ hasText: loosely('Couldn\'t refresh.') }),
    links: main.locator('a[href]'),
    adminLinks: main.locator('a[href^="/admin"]'),
    /** Every control a reader may use: Refresh, the nine tile links, the Waiting time links and the disclosure. */
    controls: main.locator('button, a[href], input, select, textarea, summary'),
    /** Asserts one tile: its count, and its "Oldest" text from `asOf - oldestSince` (no hint for 0 or Failed messages). */
    async expectTile(body: WorkQueuesBody, queue: QueueName): Promise<void> {
      const entry = entryOf(body, queue);
      await expect(tile(queue).value, `${queue}: the count`).toHaveText(entry.count.toLocaleString('en-US'));
      const text = oldestText(body, queue);
      if (text === null) await expect(tile(queue).oldest, `${queue}: no Oldest hint`).toHaveCount(0);
      else await expect(tile(queue).oldest, `${queue}: the Oldest hint`).toHaveText(dashboardCopy.oldest(text));
    },
    /** Asserts the ten tiles, "Updated", the Waiting time cells and the Delivery load summary all show `body`. */
    async expectShows(body: WorkQueuesBody): Promise<void> {
      for (const queue of queueNames) await this.expectTile(body, queue);
      await expect(this.updated).toHaveText(dashboardCopy.updated(body.asOf));
      await this.expectWaiting(body);
      await expect(this.loadSummary).toHaveText(dashboardCopy.loadSummary(body.deliveryLoad.totalPeople));
    },
    /** Asserts the Waiting time table: a row for each aged queue with a count, its three cells, and the bucket headers. */
    async expectWaiting(body: WorkQueuesBody): Promise<void> {
      const rows = agedQueues.filter((queue) => entryOf(body, queue).count > 0);
      if (rows.length === 0) {
        await expect(this.waitingEmpty).toBeVisible();
        return;
      }
      await expect(this.waitingHeaders).toHaveText(['Queue', ...bucketLabels(body.agingBoundaryHours)]);
      await expect(this.waitingRows).toHaveCount(rows.length);
      for (const queue of rows) await expect(this.waitingCells(queue)).toHaveText((entryOf(body, queue).aging as number[]).map((count) => count.toLocaleString('en-US')));
    },
  };
}
export type DashboardUi = ReturnType<typeof dashboardUi>;

/** A synthetic body that passes `expectWorkQueues`: a count and an age in seconds for each queue given, zeros elsewhere. */
export function syntheticWorkQueues(options: {
  asOf?: string; boundaries?: number[];
  queues?: Partial<Record<QueueName, { count: number; ageSeconds?: number; aging?: number[] }>>;
  people?: LoadPerson[]; totalPeople?: number;
} = {}): WorkQueuesBody {
  const asOf = options.asOf ?? new Date().toISOString();
  const boundaries = options.boundaries ?? [24, 72];
  const queues = queueNames.map((queue): QueueEntry => {
    const given = options.queues?.[queue];
    if (queue === 'MESSAGES') return { queue, count: given?.count ?? 0, oldestSince: null, aging: null };
    const count = given?.count ?? 0;
    if (count === 0) return { queue, count, oldestSince: null, aging: [0, 0, 0] };
    const ageSeconds = given?.ageSeconds ?? 3_600;
    const index = bucketOf(asOf, new Date(Date.parse(asOf) - ageSeconds * 1_000).toISOString(), boundaries);
    const aging = given?.aging ?? [0, 0, 0].map((_, bucket) => (bucket === index ? count : 0));
    return { queue, count, oldestSince: new Date(Date.parse(asOf) - ageSeconds * 1_000).toISOString(), aging };
  });
  const people = options.people ?? [];
  return { asOf, agingBoundaryHours: boundaries, queues, deliveryLoad: { people, totalPeople: options.totalPeople ?? people.length } };
}

// ───────────────────────────────────────────── Requests ─────────────────────────────────────────────

/** A work-queue GET on the API origin. A cross-origin Bearer read gets a cached CORS preflight `OPTIONS`, never counted. */
export const isWorkQueuesRead: RequestMatch = (url, method) => method === 'GET' && url.origin === apiUrl
  && url.pathname === workQueuesRoute;

const matchesRoute = (url: URL) => url.origin === apiUrl && url.pathname === workQueuesRoute;

/** One work-queue answer (or routed failure) the page received; `status` is 0 for a failure that had no answer. */
export type CapturedRead = {
  status: number; requestId: string; cacheControl: string; body: WorkQueuesBody | null; response: Response | null;
};

/** The subset of a page the capture, settle wait and routes use (so a unit test can stand in for a page). */
export type CapturePage = Pick<Page, 'on'>;
const captures = new WeakMap<object, WorkQueuesCapture>();

/**
 * Records, in order, every work-queue answer whose status is not `401` (a `401` leg is never a logical read) and every
 * routed failure or abort that never got an answer. The capture is registered for the page, so `countWorkQueuesReads` and
 * `awaitDashboardSettled` find it. `answers()` are the entries with an answer (a routed `500` has `status` 500 and a null
 * `body`: only a `200` keeps its body); `settled()` waits for the bodies.
 */
export function captureWorkQueues(page: CapturePage) {
  const entries: CapturedRead[] = [];
  const reads: Promise<void>[] = [];
  page.on('response', (response) => {
    if (!isWorkQueuesRead(new URL(response.url()), response.request().method()) || response.status() === 401) return;
    const entry: CapturedRead = {
      status: response.status(), requestId: response.headers()['x-request-id'] ?? '',
      cacheControl: response.headers()['cache-control'] ?? '', body: null, response,
    };
    entries.push(entry);
    // Only a 200 carries a work-queue body; an error envelope is never kept, so `last()` and `lastBodyOf` never return one.
    if (entry.status === 200) reads.push(response.json().then((body) => { entry.body = body as WorkQueuesBody; }, () => undefined));
  });
  page.on('requestfailed', (request) => {
    if (!isWorkQueuesRead(new URL(request.url()), request.method())) return;
    entries.push({ status: 0, requestId: '', cacheControl: '', body: null, response: null });
  });
  const capture = {
    entries,
    /** The entries that got an answer other than `401`. */
    answers: () => entries.filter((entry) => entry.status !== 0),
    /** The last read answered `200` (its `body` is set once `settled()` resolves); a failure answer is never returned. */
    last: () => entries.filter((entry) => entry.status === 200).at(-1),
    async settled(): Promise<void> { await Promise.all(reads); },
  };
  captures.set(page, capture);
  return capture;
}
export type WorkQueuesCapture = ReturnType<typeof captureWorkQueues>;

function captureOf(page: object): WorkQueuesCapture {
  const capture = captures.get(page);
  if (!capture) throw new Error('Call captureWorkQueues(page) before counting or settling reads');
  return capture;
}

/** The logical reads captured so far: answers other than `401` and routed failures. Take it before a trigger as `since`. */
export function countWorkQueuesReads(page: object): number {
  return captureOf(page).entries.length;
}

/** How long the settle wait polls before it gives up. */
export const settleTimeoutMs = 30_000;

/**
 * Waits in real time until a read the test triggered has been settled (e2e plan 3.1): no read in flight (Refresh not
 * `aria-busy` and the loading line absent) AND either the capture count exceeds `since` (an answer other than `401`, or a
 * routed failure) or the failure alert appeared after the call (a timeout has no answer). The failure alert alone never
 * settles: it stays on screen until a read succeeds, so a trigger made while an alert shows waits for its own answer.
 * Call it after every read trigger and before any `runFor` of 10 s or more (the page's 10 s timeout is a faked timer).
 */
export async function awaitDashboardSettled(page: Page, since: number, timeoutMs = settleTimeoutMs): Promise<void> {
  const capture = captureOf(page);
  const ui = dashboardUi(page);
  const failureShown = async () => await ui.alert.count() > 0 || await ui.refreshAlert.count() > 0;
  const alertAtStart = await failureShown();
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const idle = await ui.loading.count() === 0
      && !(await ui.refresh.count() > 0 && (await ui.refresh.getAttribute('aria-busy')) === 'true');
    const answered = capture.entries.length > since;
    if (idle && (answered || (!alertAtStart && await failureShown()))) break;
    if (Date.now() > deadline) throw new Error('The dashboard read did not settle');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  await capture.settled();
}

/**
 * Takes `since`, runs `trigger` (a click, a `runFor`), waits for the read it caused to settle (`awaitDashboardSettled`) and, on a
 * paused clock (`paint`), ticks 100 ms so the page paints. Returns the captured body of that read (null for a routed failure).
 */
export async function settledAfter(page: Page, trigger: () => Promise<unknown>, options: { paint?: boolean } = {}):
  Promise<WorkQueuesBody | null> {
  const since = countWorkQueuesReads(page);
  await trigger();
  await awaitDashboardSettled(page, since);
  if (options.paint) await page.clock.runFor(100);
  const entry = captureOf(page).entries.at(-1);
  return entry?.body ?? null;
}

/** The body of the last `200` read of the page, after its body reads finished. */
export async function lastBodyOf(page: Page): Promise<WorkQueuesBody> {
  const capture = captureOf(page);
  await capture.settled();
  const body = capture.last()?.body;
  if (!body) throw new Error('The page has no successful work-queue read yet');
  return body;
}

/** Registers the capture and the request counter, installs the fake clock, opens the Dashboard and pauses the clock. */
export async function openClocked(page: Page) {
  await installWorkQueuesRequestCounter(page);
  await page.clock.install();
  const capture = captureWorkQueues(page);
  await openDashboard(page);
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  return capture;
}

/** Presses Refresh on the paused clock, settles on its answer and paints. */
export const pressRefresh = (page: Page) => settledAfter(page, () => dashboardUi(page).refresh.click(), { paint: true });

/** Advances the paused clock by `ms`, then settles on the read that came due and paints. */
export const tick = (page: Page, ms: number) => settledAfter(page, () => page.clock.runFor(ms), { paint: true });

/**
 * Opens the Dashboard through the Staff home link and waits for the first answered read and the settled page. Registers the
 * page's capture first when the test has not (before the link is followed, so no read is missed), so `settledAfter`,
 * `countWorkQueuesReads` and `lastBodyOf` work on every page that was opened by it.
 */
export async function openDashboard(page: Page): Promise<Response> {
  await settledGoto(page, '/staff');
  if (!captures.has(page)) captureWorkQueues(page);
  const since = countWorkQueuesReads(page);
  const answered = answeredWhere(page, isWorkQueuesRead);
  await dashboardLink(page).click();
  const response = await answered;
  expect(response.status(), 'the first dashboard read is accepted').toBe(200);
  const ui = dashboardUi(page);
  await expect(ui.heading).toBeVisible();
  await expect(ui.tile('PLACED').value).toBeVisible();
  await awaitDashboardSettled(page, since);
  return response;
}

// ───────────────────────────────────────────── Routes ─────────────────────────────────────────────

/** The two page methods the route helpers use (so a unit test can stand in for a page). */
type RoutePage = Pick<Page, 'route' | 'unroute'>;

const routeHeaders = (id: string) => ({ 'Cache-Control': 'no-store', 'X-Request-ID': id });

/**
 * Holds the first non-`401` work-queue read the page sends but fetches its answer from the server at once (`route.fetch()`):
 * `fetched` resolves with that body once the non-`401` answer is in hand, and `release()` then fulfils the page with that
 * **older** body (unlike `holdNext`, which continues at release and so returns newer data). A `401` leg (an expired access
 * token, the first leg of a read while the clock is paused) is passed straight through, so the session client refreshes and
 * resends and the **resend** is the held read. Later reads pass through untouched.
 */
export async function holdOlderRead(page: RoutePage): Promise<{ fetched: Promise<WorkQueuesBody>; release: () => void }> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  let fetched!: (body: WorkQueuesBody) => void;
  const fetchedBody = new Promise<WorkQueuesBody>((resolve) => { fetched = resolve; });
  let holding = false;
  const handler = async (route: Route) => {
    if (route.request().method() !== 'GET' || holding) return route.fallback();
    const response = await route.fetch();
    if (response.status() === 401) return route.fulfill({ response });
    holding = true;
    const text = await response.text();
    fetched(JSON.parse(text) as WorkQueuesBody);
    await released;
    return route.fulfill({ response, body: text });
  };
  await page.route(matchesRoute, handler);
  return { fetched: fetchedBody, release };
}

/**
 * Fails work-queue GETs of `page` as `503`, `500`, a defensive `403` or a network `abort`, with the bounded error envelope
 * and a synthetic request id. `times` omitted: every read fails until the returned `remove()` is called; `times = n`: the
 * first n reads fail and later ones pass. A `401` leg is passed through and never counted or failed, so the session
 * refresh still works.
 */
export async function failWorkQueuesReads(page: RoutePage, how: 403 | 500 | 503 | 'abort', times = Number.POSITIVE_INFINITY):
  Promise<() => Promise<void>> {
  let left = times;
  const handler = async (route: Route) => {
    if (route.request().method() !== 'GET' || left <= 0) return route.fallback();
    const response = await route.fetch();
    if (response.status() === 401) return route.fulfill({ response });
    left -= 1;
    if (how === 'abort') return route.abort('failed');
    return route.fulfill({
      status: how, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' },
      body: JSON.stringify(how === 403
        ? { code: 'ACCESS_DENIED', message: 'Access is denied.', requestId: 'synthetic-work-queue-failure' }
        : { code: 'INTERNAL_ERROR', message: 'Something went wrong.', requestId: 'synthetic-work-queue-failure' }),
    });
  };
  await page.route(matchesRoute, handler);
  return () => page.unroute(matchesRoute, handler);
}

/**
 * Answers every work-queue GET of `page` (until `remove()`) with `body`, or with `body()` when a function, as `200`. The body
 * must pass `expectWorkQueues` (a violation throws inside the route and the request is never fulfilled) unless `unchecked` is
 * set, which sends it as it is: for the case that needs a `200` the page must refuse.
 */
export async function stubWorkQueues(page: RoutePage, body: WorkQueuesBody | (() => WorkQueuesBody),
  options: { unchecked?: boolean } = {}): Promise<() => Promise<void>> {
  const handler = async (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const current = typeof body === 'function' ? body() : body;
    return route.fulfill({
      status: 200, contentType: 'application/json', headers: routeHeaders('synthetic-work-queues'),
      body: JSON.stringify(options.unchecked ? current : expectWorkQueues(current)),
    });
  };
  await page.route(matchesRoute, handler);
  return () => page.unroute(matchesRoute, handler);
}

// ───────────────────────────────────────────── Request counter ─────────────────────────────────────────────

/** The serializable wrapper `installWorkQueuesRequestCounter` installs; takes its target so a unit test can stub it. */
export type CounterTarget = { fetch: (...args: unknown[]) => Promise<unknown>; __workQueueRequests?: number };
export function workQueuesRequestCounter(target: CounterTarget = window as unknown as CounterTarget): void {
  const original = target.fetch;
  target.__workQueueRequests = 0;
  target.fetch = function (...args: unknown[]) {
    const input = args[0] as { url?: string; href?: string } | string | undefined;
    const url = typeof input === 'string' ? input : input === undefined ? '' : (input.url ?? input.href ?? String(input));
    if (url.indexOf('/api/staff/work-queues') !== -1) target.__workQueueRequests = (target.__workQueueRequests ?? 0) + 1;
    return original.apply(target, args);
  };
}

/** Counts every work-queue `fetch` call from the page, before any script runs; restarts at 0 on each document load. */
export async function installWorkQueuesRequestCounter(page: Page): Promise<void> {
  await page.addInitScript(workQueuesRequestCounter);
}

/** The calls counted since this document loaded, including `401` legs, aborted and unanswered calls. */
export function workQueuesRequestCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __workQueueRequests?: number }).__workQueueRequests ?? 0);
}

// ───────────────────────────────────────────── Close-out ─────────────────────────────────────────────

/**
 * Closes `order` through the API by the path its current status allows (e2e plan section 4), so a later case starts from a sane
 * queue: Placed, Confirmed and Ready by support cancel (a flagged Placed Order that cannot be cancelled is rejected); Out by
 * `assignee` delivering and then the collection; Delivered by the collection (unless one is active); Failed delivery by return.
 * Support cannot cancel an Out or a Failed delivery Order. Returned, Cancelled and collected Orders are left as they are.
 * Every command must answer `200`, so a refused close-out fails the case that needed it.
 */
export async function closeOut(staff: ApiSession, order: FixtureOrder, assignee?: Pick<DeliveryActor, 'session'>): Promise<void> {
  const trackingNumber = checkedTrackingNumber('closeOut', order.trackingNumber);
  const record = async () => {
    const stored = storedOrderOf(trackingNumber);
    if (collectionRows(trackingNumber).some((row) => !row.voided)) return;
    const response = await collectionApi(staff).record(order.orderId, recordBody({
      version: orderVersion(trackingNumber), amount: stored.originalTotal, collectedAt: minuteFloor(deliveredAt(trackingNumber)),
    }));
    expect(response.status(), 'closeOut: the collection is recorded').toBe(200);
  };
  const status = storedStatus(trackingNumber);
  if (status === 'PLACED' || status === 'CONFIRMED' || status === 'READY_FOR_DELIVERY') {
    const cancelled = await cancelApi.staff(staff, order.orderId, orderVersion(trackingNumber), syntheticCancelReason());
    if (cancelled.status() === 200) return;
    const rejected = await reviewApi(staff).reject(order.orderId, orderVersion(trackingNumber), syntheticCancelReason());
    expect(rejected.status(), 'closeOut: the Order is cancelled or rejected').toBe(200);
  } else if (status === 'OUT_FOR_DELIVERY') {
    if (!assignee) throw new Error('closeOut needs the assignee of an Out for delivery Order');
    const delivered = await outcomeApi(assignee.session).delivered(order.orderId, orderVersion(trackingNumber));
    expect(delivered.status(), 'closeOut: the Order is delivered').toBe(200);
    await record();
  } else if (status === 'DELIVERED') {
    await record();
  } else if (status === 'FAILED_DELIVERY') {
    const returned = await outcomeApi(staff).returned(order.orderId, orderVersion(trackingNumber));
    expect(returned.status(), 'closeOut: the Order is returned').toBe(200);
  }
}

/** Runs `closeOut` for each Order, collecting the failures so one stuck Order does not hide the others. */
export async function closeOutAll(staff: ApiSession, orders: { order: FixtureOrder; assignee?: Pick<DeliveryActor, 'session'> }[]):
  Promise<void> {
  const failures: unknown[] = [];
  for (const { order, assignee } of orders) await closeOut(staff, order, assignee).catch((error: unknown) => { failures.push(error); });
  if (failures.length > 0) throw failures[0];
}

/**
 * Gives `person` `count` Ready for delivery Orders of `customer` (plain Orders built by `place`), through the API, and returns
 * them so the case closes them in `finally` (support cancel). The raise Orders of e2e plan section 4: a fresh person ranks in the
 * 50 listed people only when the load is above the 50th's.
 */
export async function raiseLoad(staff: ApiSession, place: () => Promise<FixtureOrder>,
  person: Pick<DeliveryActor, 'id' | 'user'>, count: number): Promise<FixtureOrder[]> {
  const raised: FixtureOrder[] = [];
  for (let index = 0; index < count; index += 1) {
    const order = await place();
    raised.push(order);
    await readyOrder(staff, order, person);
  }
  return raised;
}

/** The load the 50th listed person carries (`ready + out`), or 0 while fewer than 50 people are listed. */
export function fiftiethLoad(body: WorkQueuesBody): number {
  const people = body.deliveryLoad.people;
  return people.length < maxLoadPeople ? 0 : people[maxLoadPeople - 1].ready + people[maxLoadPeople - 1].out;
}
