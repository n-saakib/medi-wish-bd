import { expect, type Locator, type Page, type Response } from '@playwright/test';
import type { RequestMatch } from './accountRecoverySupport';
import type { ApiSession } from './apiSession';
import { downloadFrom, parseCsv } from './catalogExportSupport';
import { formatDate, formatDateTime } from '../../src/lib/dateTime';
import {
  collectedExpectation, collectionApi, expectCollectionAnswer, minuteFloor, recordBody, type CollectedOrder,
} from './codCollectionSupport';
import { deliveredOrder } from './deliveryOutcomeSupport';
import { answeredWhere, settledGoto, type DeliveryActor } from './dispatchSupport';
import { dateOffset } from './discountSupport';
import type { FixtureOrder } from './manualReviewSupport';
import { revisedFigures } from './orderHistorySupport';
import { encodedForms } from './profileSupport';
import { afterRecord, refundCheck } from './refundSupport';
import { checkedTrackingNumber, orderIdSql, orderVersion, storedOrderOf } from './staffOrdersSupport';
import { taka } from './storefrontSupport';
import { apiUrl, checkedTarget, psql } from './testApi';

/**
 * Ticket 50 (Report dated Orders, collections, Refunds and Net Collections) helpers for the browser and Node tests (e2e
 * plan section 5): the route, an API client, the exact-shape check of a report body, delta and empty-day helpers, the
 * past-dating SQL, the page object of Reports, request matchers, the settle wait, the response capture, the request
 * counter and the tab-visibility switches. The expected strings come from `messages/en.json` through `reportCopy`.
 *
 * Ticket 51 (Export authorized aggregate reports to CSV) adds the export route, the strict one-row CSV reader and its
 * figure check against the JSON summary, an export API client, the export capture and counter, the download helpers
 * (`downloadReport`, `noDownload`, `failExports`) and the copy and locators of the **Download CSV** button.
 */

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

export const reportRoutes = {
  summary: '/api/staff/reports/summary',
  export: '/api/staff/reports/summary/export',
  page: '/staff/reports',
};

export type ReportPeriodName = 'TODAY' | 'LAST_7_DAYS' | 'LAST_30_DAYS';
export const reportPeriods: ReportPeriodName[] = ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS'];
export type ReportQuery = { period: ReportPeriodName } | { from: string; to: string };

/** The `200` body (Impl C3), in the server's key order. */
export type ReportBody = {
  period: string; from: string; to: string; timezone: string; asOf: string; ordersPlaced: number;
  originalOrderValue: string; collected: string; refunded: string; netCollections: string;
};
export const reportKeyOrder = ['period', 'from', 'to', 'timezone', 'asOf', 'ordersPlaced', 'originalOrderValue',
  'collected', 'refunded', 'netCollections'];

/** The query string (no `?`) of `query`: `period=…` or `from=…&to=…`. */
export function reportQueryString(query: ReportQuery): string {
  return 'period' in query ? `period=${query.period}` : `from=${query.from}&to=${query.to}`;
}

/** The inclusive Dhaka dates a preset covers on `today` (a Dhaka date). */
export function presetDates(period: ReportPeriodName, today: string): { from: string; to: string } {
  const back = period === 'TODAY' ? 0 : period === 'LAST_7_DAYS' ? 6 : 29;
  return { from: dateOffset(today, -back), to: today };
}

const datePattern = /^\d{4}-\d\d-\d\d$/;
const instantPattern = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3}|\.\d{6}|\.\d{9})?Z$/;
const moneyPattern = /^(0|[1-9]\d{0,10})\.\d{2}$/;
const netPattern = /^-?(0|[1-9]\d{0,10})\.\d{2}$/;

/** The signed minor units of a canonical money string. */
export function reportUnits(value: string): bigint {
  expect(netPattern.test(value), 'a canonical money string').toBe(true);
  const negative = value.startsWith('-');
  const units = BigInt(value.replace('-', '').replace('.', ''));
  return negative ? -units : units;
}

/** The canonical money string of signed minor units (`-1040.00`, `0.00`). */
export function reportMoney(units: bigint): string {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  return `${negative ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/**
 * Asserts a report body: exactly the C3 keys in order, `Asia/Dhaka`, an `asOf` instant with a `Z` and 0, 3, 6 or 9
 * fraction digits, dates in order, non-negative scale-2 money (the net may be negative), `netCollections` equal to
 * collected minus refunded, and the echo of `expected` (`period`, and `from`/`to` when given). Returns the body.
 */
export function expectReport(body: unknown, expected: { period: string; from?: string; to?: string }): ReportBody {
  expect(typeof body === 'object' && body !== null && !Array.isArray(body), 'the body is an object').toBe(true);
  const report = body as ReportBody;
  expect(Object.keys(report), 'the C3 keys, in order').toEqual(reportKeyOrder);
  expect(report.period, 'the period echo').toBe(expected.period);
  expect(datePattern.test(report.from) && datePattern.test(report.to), 'dates are YYYY-MM-DD').toBe(true);
  expect(report.from <= report.to, 'from is not after to').toBe(true);
  if (expected.from !== undefined) expect(report.from, 'the from echo').toBe(expected.from);
  if (expected.to !== undefined) expect(report.to, 'the to echo').toBe(expected.to);
  expect(report.timezone, 'the timezone').toBe('Asia/Dhaka');
  expect(instantPattern.test(report.asOf), 'asOf is a UTC instant').toBe(true);
  expect(Number.isInteger(report.ordersPlaced) && report.ordersPlaced >= 0, 'ordersPlaced is a count').toBe(true);
  for (const key of ['originalOrderValue', 'collected', 'refunded'] as const) {
    expect(moneyPattern.test(report[key]), `${key} is non-negative scale-2 money`).toBe(true);
  }
  expect(netPattern.test(report.netCollections), 'netCollections is scale-2 money').toBe(true);
  expect(reportUnits(report.netCollections), 'net = collected - refunded').toBe(
    reportUnits(report.collected) - reportUnits(report.refunded));
  return report;
}

/** `after - before`, figure by figure: the count and signed money strings. Pure. */
export type ReportFigures = Pick<ReportBody, 'ordersPlaced' | 'originalOrderValue' | 'collected' | 'refunded' | 'netCollections'>;
export function reportDelta(before: ReportFigures, after: ReportFigures): ReportFigures {
  return {
    ordersPlaced: after.ordersPlaced - before.ordersPlaced,
    originalOrderValue: reportMoney(reportUnits(after.originalOrderValue) - reportUnits(before.originalOrderValue)),
    collected: reportMoney(reportUnits(after.collected) - reportUnits(before.collected)),
    refunded: reportMoney(reportUnits(after.refunded) - reportUnits(before.refunded)),
    netCollections: reportMoney(reportUnits(after.netCollections) - reportUnits(before.netCollections)),
  };
}

/** The delta a fixture is expected to cause: omitted figures are zero; the net is derived. */
export function expectedDelta(parts: { orders?: number; original?: string; collected?: string; refunded?: string }): ReportFigures {
  const collected = reportUnits(parts.collected ?? '0.00');
  const refunded = reportUnits(parts.refunded ?? '0.00');
  return {
    ordersPlaced: parts.orders ?? 0, originalOrderValue: parts.original ?? '0.00', collected: reportMoney(collected),
    refunded: reportMoney(refunded), netCollections: reportMoney(collected - refunded),
  };
}

/** The figures of a body, without the echo fields. */
export function figuresOf(body: ReportBody): ReportFigures {
  const { ordersPlaced, originalOrderValue, collected, refunded, netCollections } = body;
  return { ordersPlaced, originalOrderValue, collected, refunded, netCollections };
}

export function isZeroReport(body: ReportFigures): boolean {
  return body.ordersPlaced === 0 && body.originalOrderValue === '0.00' && body.collected === '0.00'
    && body.refunded === '0.00' && body.netCollections === '0.00';
}

// ───────────────────────────────────────────── API client ─────────────────────────────────────────────

/** An API client for one signed-in session. `raw` takes a query string with or without its `?`. */
export function reportApi(session: ApiSession) {
  const get = (query: string, token?: string | null) => session.call('GET', `${reportRoutes.summary}${
    query === '' ? '' : `?${query.replace(/^\?/, '')}`}`, token === undefined ? {} : { token });
  return {
    raw: get,
    response: (query: ReportQuery) => get(reportQueryString(query)),
    /** A checked `200` read: the shape, the echo (`CUSTOM` for date reads) and the body. */
    async read(query: ReportQuery): Promise<ReportBody> {
      const response = await get(reportQueryString(query));
      expect(response.status(), 'the report read is accepted').toBe(200);
      expect(response.headers()['cache-control'] ?? '', 'the report answer is no-store').toMatch(/no-store/);
      expect(response.headers()['x-request-id'] ?? '', 'the report answer carries a request id').not.toBe('');
      return expectReport(await response.json(),
        'period' in query ? { period: query.period } : { period: 'CUSTOM', from: query.from, to: query.to });
    },
  };
}
export type ReportApi = ReturnType<typeof reportApi>;
type ReportReader = Pick<ReportApi, 'read'>;

export type EmptyDaysOptions = { random?: () => number; today?: string; attempts?: number };

/**
 * `count` adjacent Dhaka days 120 to 360 days back whose whole span reads all-zero through the API, so a case can assert
 * absolute figures. Retries up to `attempts` (10) random starts, then throws.
 */
export async function emptyReportDays(source: ApiSession | ReportReader, count: number,
  options: EmptyDaysOptions = {}): Promise<string[]> {
  expect(Number.isInteger(count) && count >= 1 && count <= 30, 'a small whole number of days').toBe(true);
  const reader = 'read' in source ? source : reportApi(source);
  const random = options.random ?? Math.random;
  const today = options.today ?? dhakaDateNow();
  const attempts = options.attempts ?? 10;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const start = dateOffset(today, -(120 + Math.floor(random() * 241)));
    const days = Array.from({ length: count }, (_, index) => dateOffset(start, index));
    const body = await reader.read({ from: days[0], to: days[count - 1] });
    if (isZeroReport(body)) return days;
  }
  throw new Error(`emptyReportDays found no ${count} empty days in ${attempts} tries`);
}

function dhakaDateNow(now = new Date()): string {
  return new Date(now.getTime() + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// ───────────────────────────────────────────── Dates and past-dating SQL ─────────────────────────────────────────────

/** Monday to Friday of the previous ISO week of `today` (a Dhaka date), all on or before `today`. Pure. */
export function lastFullWeek(today: string): { mon: string; tue: string; wed: string; thu: string; fri: string } {
  expect(datePattern.test(today), 'a Dhaka date').toBe(true);
  const sinceMonday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  const mon = dateOffset(today, -sinceMonday - 7);
  return { mon, tue: dateOffset(mon, 1), wed: dateOffset(mon, 2), thu: dateOffset(mon, 3), fri: dateOffset(mon, 4) };
}

/** The UTC `YYYY-MM-DDTHH:mm:00Z` of Dhaka `date` at `HH:mm`. Pure. */
export function dhakaInstant(date: string, time: string): string {
  expect(datePattern.test(date) && /^([01]\d|2[0-3]):[0-5]\d$/.test(time), 'a Dhaka date and HH:mm').toBe(true);
  return new Date(Date.parse(`${date}T${time}:00+06:00`)).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function checkedInstant(helper: string, instant: string): string {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?Z$/.test(instant) || Number.isNaN(Date.parse(instant))) {
    throw new Error(`${helper} accepts only a UTC instant`);
  }
  return instant;
}

/**
 * Moves one Order's own history so its placement is at `instant`: `placed_at`, `dispatched_at` and every status change,
 * review, assignment, revision and cancellation timestamp move by the same interval (order of events kept), scoped to
 * one Tracking Number. Throws unless exactly one Order moved. Collections, Refunds and refund requests
 * (`refund_requests.requested_at` included) are never moved, so shift an Order before requesting a refund on it.
 */
export function shiftOrderTo(trackingNumber: string, instant: string): void {
  const when = checkedInstant('shiftOrderTo', instant);
  const schema = checkedTarget('shiftOrderTo');
  const tracking = checkedTrackingNumber('shiftOrderTo', trackingNumber);
  const move = (name: string, table: string, columns: string[], key = 'order_id') => ` ${name} AS (UPDATE ${schema}.${table} x SET `
    + `${columns.map((column) => `${column} = x.${column} + d.delta`).join(', ')} FROM d WHERE x.${key} = d.id RETURNING 1),`;
  const moved = psql(`WITH d AS (SELECT id, '${when}'::timestamptz - placed_at AS delta FROM ${schema}.orders`
    + ` WHERE tracking_number = '${tracking}'),`
    + move('s', 'order_status_changes', ['occurred_at'])
    + move('r', 'order_reviews', ['occurred_at'])
    + move('a', 'order_assignments', ['occurred_at'])
    + move('v', 'order_revisions', ['occurred_at'])
    + move('c', 'cancellation_requests', ['requested_at'])
    + move('n', 'cancellation_request_notes', ['noted_at'])
    + move('o', 'orders', ['placed_at', 'dispatched_at'], 'id').replace(/,$/, '')
    + ' SELECT count(*) FROM o;');
  if (moved !== '1') throw new Error('shiftOrderTo moved no single Order');
}

/** Moves only the Order's `DELIVERED` status change to `instant`. Throws unless exactly one change moved. */
export function moveDeliveredTo(trackingNumber: string, instant: string): void {
  const when = checkedInstant('moveDeliveredTo', instant);
  const schema = checkedTarget('moveDeliveredTo');
  const order = orderIdSql(schema, checkedTrackingNumber('moveDeliveredTo', trackingNumber));
  const moved = psql(`WITH moved AS (UPDATE ${schema}.order_status_changes SET occurred_at = '${when}'::timestamptz`
    + ` WHERE order_id = ${order} AND to_status = 'DELIVERED' RETURNING 1) SELECT count(*) FROM moved;`);
  if (moved !== '1') throw new Error('moveDeliveredTo moved no single Delivered change');
}

/**
 * A Delivered Order dated into the past and then collected through the API (the past-dated composer of e2e plan
 * section 3.1): `deliveredOrder`, `shiftOrderTo(placed)`, `moveDeliveredTo(delivered)` when given, then `staff` records
 * `amount` (default the total) with `collectedAt` at the `collected` instant. `refund` is set so the answer carries the
 * Ticket 35 refund keys, as `refundableOrder` does. Returns the `CollectedOrder` the refund helpers take.
 */
export async function collectedOn(staff: ApiSession, order: FixtureOrder, assignee: DeliveryActor,
  when: { placed: string; delivered?: string; collected: string },
  options: { amount?: string; note?: string | null; actor?: string; revised?: { revisions: number; quantities: number[] } } = {},
): Promise<CollectedOrder> {
  // `revised` (Ticket 49): `order` was readied and revised while Ready; the collection is due on the revised total.
  const delivered = await deliveredOrder(staff, order, assignee, { alreadyReady: options.revised !== undefined });
  shiftOrderTo(order.trackingNumber, when.placed);
  if (when.delivered !== undefined) moveDeliveredTo(order.trackingNumber, when.delivered);
  const stored = storedOrderOf(order.trackingNumber);
  const payable = options.revised ? revisedFigures(stored, options.revised.quantities).total : stored.originalTotal;
  const amount = options.amount ?? payable;
  const note = options.note ?? null;
  expect(amount === payable || (note !== null && note.trim() !== ''), 'an amount that differs from the total carries a note')
    .toBe(true);
  expect(Date.parse(when.collected) >= Date.parse(minuteFloor(when.placed)), 'collection is not before placement').toBe(true);
  const version = orderVersion(order.trackingNumber);
  const answer = await collectionApi(staff).record(order.orderId,
    recordBody({ version, amount, collectedAt: when.collected, note }));
  const detail = await expectCollectionAnswer(answer, order,
    collectedExpectation(payable, amount, { actor: options.actor, note, refund: refundCheck(afterRecord(payable, amount)) }),
    options.revised);
  expect(detail.status, 'positive control: the Order stays Delivered').toBe('DELIVERED');
  return { ...delivered, version: detail.version, amount, collectedAt: when.collected, note };
}

// ───────────────────────────────────────────── Copy ─────────────────────────────────────────────

/** The plan's strings (Impl 8.2, 8.3, 8.5); `en.json` is the source, these are what the page must show. */
export const reportCopy = {
  title: 'Reports',
  intro: 'Aggregate order and money totals. No customer details or individual orders.',
  link: 'Reports',
  presets: { TODAY: 'Today', LAST_7_DAYS: 'Last 7 days', LAST_30_DAYS: 'Last 30 days', custom: 'Custom' },
  from: 'From',
  to: 'To',
  show: 'Show',
  refresh: 'Refresh',
  retry: 'Retry',
  totals: 'Totals',
  tiles: {
    orders: 'Orders placed', original: 'Original order value', collected: 'Collected payments',
    refunded: 'Completed refunds', net: 'Net collections',
  },
  hints: {
    orders: 'counted on placement date', original: 'before revisions', collected: 'on collection date',
    refunded: 'on completion date', net: 'not profit',
  },
  negativeHint: 'Refunds exceeded collections in this period (not a loss figure).',
  loading: 'Loading reports…',
  loadFailed: 'Couldn\'t load the reports.',
  refreshFailed: (time: string) => `Couldn't refresh. Showing data from ${time}.`,
  datesRejected: 'Check the dates and try again.',
  denied: 'You don’t have permission to do that.',
  problems: {
    choose: 'Choose both dates.', order: 'The start date must be on or before the end date.',
    future: 'Choose dates up to today.', length: 'Choose at most 366 days.',
  },
  dataAsOf: (instant: string) => `Data as of ${formatDateTime(instant)}`,
  echo: (from: string, to: string) => `${formatDate(from)} – ${formatDate(to)} · Asia/Dhaka · both dates included`,
  download: 'Download CSV',
  downloadFailed: 'Couldn\'t download the CSV. Try again.',
  // Ticket 49 added the Most Sold card and Ticket 51 the Download CSV button, so neither name is absent.
  absent: ['Collections by method', 'Orders by status'],
};

/** A matcher for `text` that accepts a straight or a curly apostrophe. */
export function loosely(text: string): RegExp {
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/['’]/g, '[\'’]'));
}

/** The display forms of a body's figures, as the tiles show them (U+2212 minus for a negative net). */
export function displayFigures(figures: ReportFigures): Record<'orders' | 'original' | 'collected' | 'refunded' | 'net', string> {
  const signed = (value: string) => (value.startsWith('-') ? `−${taka(value.slice(1))}` : taka(value));
  return {
    orders: figures.ordersPlaced.toLocaleString('en-US'), original: taka(figures.originalOrderValue),
    collected: taka(figures.collected), refunded: taka(figures.refunded), net: signed(figures.netCollections),
  };
}

// ───────────────────────────────────────────── Page object ─────────────────────────────────────────────

/** Locators of the Reports page by role and label (Impl 8.2). */
export function reportUi(page: Page) {
  const main = page.getByRole('main');
  const totals = main.getByRole('region', { name: reportCopy.totals, exact: true });
  const button = (name: string) => main.getByRole('button', { name, exact: true });
  const tile = (label: string) => {
    const card = totals.locator('.kpi').filter({ has: page.getByText(label, { exact: true }) });
    return { card, value: card.locator('.value'), hint: card.locator('.delta') };
  };
  const tiles = {
    orders: tile(reportCopy.tiles.orders), original: tile(reportCopy.tiles.original),
    collected: tile(reportCopy.tiles.collected), refunded: tile(reportCopy.tiles.refunded), net: tile(reportCopy.tiles.net),
  };
  return {
    main,
    heading: main.getByRole('heading', { level: 1, name: reportCopy.title, exact: true }),
    totals,
    tiles,
    preset: (name: ReportPeriodName | 'custom') => button(reportCopy.presets[name]),
    from: main.getByLabel(reportCopy.from, { exact: true }),
    to: main.getByLabel(reportCopy.to, { exact: true }),
    show: button(reportCopy.show),
    refresh: button(reportCopy.refresh),
    retry: button(reportCopy.retry),
    dataAsOf: main.getByText(/^Data as of /),
    echo: main.getByText(/Asia\/Dhaka · both dates included/),
    loading: main.getByRole('status').filter({ hasText: reportCopy.loading }),
    /** The danger alert of a failed first load or a denied read (`role="alert"`). */
    alert: main.getByRole('alert'),
    /** The warn alert of a failed refresh (a polite `role="status"`). */
    refreshAlert: main.getByRole('status').filter({ hasText: loosely('Couldn\'t refresh.') }),
    /** Ticket 51: **Download CSV**, always in the page head, disabled until totals are shown and while a download runs. */
    download: button(reportCopy.download),
    /**
     * Ticket 51: the danger alert of a failed download, found by its own copy. `alert` and `awaitReportSettled` treat any
     * `role="alert"` as the read's own, so a download outcome is awaited and asserted only through this locator.
     */
    downloadAlert: main.getByRole('alert').filter({ hasText: loosely(reportCopy.downloadFailed) }),
    /** The inline field errors of the Custom form (linked by `aria-describedby`). */
    problem: (text: string) => main.getByText(text, { exact: true }),
    /** Every control a reader may use, to prove nothing but range controls, Refresh and Download CSV exist. */
    controls: main.locator('button, a[href], input, select, textarea'),
    /** Chooses Custom, enters `from` and `to` and presses Show. */
    async chooseRange(from: string, to: string): Promise<void> {
      const custom = button(reportCopy.presets.custom);
      if ((await custom.getAttribute('aria-pressed')) !== 'true') await custom.click();
      await main.getByLabel(reportCopy.from, { exact: true }).fill(from);
      await main.getByLabel(reportCopy.to, { exact: true }).fill(to);
      await button(reportCopy.show).click();
    },
    /** Asserts the five tiles show `figures`, and the echoed line shows the range. */
    async expectShows(figures: ReportFigures, range?: { from: string; to: string }): Promise<void> {
      const shown = displayFigures(figures);
      await expect(tiles.orders.value).toHaveText(shown.orders);
      await expect(tiles.original.value).toHaveText(shown.original);
      await expect(tiles.collected.value).toHaveText(shown.collected);
      await expect(tiles.refunded.value).toHaveText(shown.refunded);
      await expect(tiles.net.value).toHaveText(shown.net);
      if (range) await expect(main.getByText(reportCopy.echo(range.from, range.to), { exact: false })).toBeVisible();
    },
  };
}

/** The first Reports read answered (not `401`) while navigating to the page, with the page loaded and settled. */
export async function openReports(page: Page): Promise<Response> {
  const answered = answeredWhere(page, isReportRead);
  await settledGoto(page, reportRoutes.page);
  const response = await answered;
  expect(response.status(), 'the first report read is accepted').toBe(200);
  const ui = reportUi(page);
  await expect(ui.heading).toBeVisible();
  await expect(ui.tiles.orders.value).toBeVisible();
  return response;
}

// ───────────────────────────────────────────── Page flows ─────────────────────────────────────────────

/** The tables a sign-in or the notification worker writes at any time; a report read must leave every other table unchanged. */
export const readOnlyExclusions = ['user_sessions', 'user_session_refresh_tokens', 'outbox_events', 'notification_deliveries'] as const;

/** One answered (not `401`) report read the page made, with its request query and the checked body. */
export type ShownReport = { status: number; query: string; body: ReportBody };

async function shown(response: Response, expected: { period: string; from?: string; to?: string }): Promise<ShownReport> {
  expect(response.status(), 'the report read is accepted').toBe(200);
  return { status: 200, query: new URL(response.url()).search, body: expectReport(await response.json(), expected) };
}

/** Chooses `from` to `to` under Custom, presses **Show** and returns the answered read (checked as an echo of the dates). */
export async function showRange(page: Page, from: string, to: string): Promise<ShownReport> {
  const answered = answeredWhere(page, isReportRead);
  await reportUi(page).chooseRange(from, to);
  return shown(await answered, { period: 'CUSTOM', from, to });
}

/** Presses the preset `name` and returns the answered read (its `from`/`to` are the server's, so only the period is checked). */
export async function choosePreset(page: Page, name: ReportPeriodName): Promise<ShownReport> {
  const answered = answeredWhere(page, isReportRead);
  await reportUi(page).preset(name).click();
  return shown(await answered, { period: name });
}

/** Runs `act` (a key press or click that starts a read) and waits for the accepted answer. */
export async function answeredPreset(page: Page, act: () => Promise<unknown>): Promise<void> {
  const answered = answeredWhere(page, isReportRead);
  await act();
  expect((await answered).status(), 'the report read is accepted').toBe(200);
}

/** Presses **Refresh** and returns the answered read; `period` is the echo the shown range has. */
export async function pressRefresh(page: Page, expected: { period: string; from?: string; to?: string }): Promise<ShownReport> {
  const answered = answeredWhere(page, isReportRead);
  await reportUi(page).refresh.click();
  return shown(await answered, expected);
}

/** Reloads the page after the network is idle and returns the first answered report read of the new document. */
export async function reloadReports(page: Page, expected: { period: string; from?: string; to?: string }): Promise<ShownReport> {
  await page.waitForLoadState('networkidle');
  const answered = answeredWhere(page, isReportRead);
  await page.reload();
  return shown(await answered, expected);
}

/** The five tiles' value texts as shown. */
export async function tileTexts(page: Page): Promise<Record<'orders' | 'original' | 'collected' | 'refunded' | 'net', string>> {
  const { tiles } = reportUi(page);
  return {
    orders: await textOf(tiles.orders.value), original: await textOf(tiles.original.value),
    collected: await textOf(tiles.collected.value), refunded: await textOf(tiles.refunded.value),
    net: await textOf(tiles.net.value),
  };
}

/** The `ok` shape a stubbed report answer needs: the C3 body for `search` (`period=…` or `from=…&to=…`) with `figures` over zeros. */
export function syntheticReportBody(search: string, today: string, figures: Partial<ReportFigures> = {}): ReportBody {
  const query = new URLSearchParams(search.replace(/^\?/, ''));
  const period = query.get('period');
  const range = period === null
    ? { from: query.get('from') ?? today, to: query.get('to') ?? today }
    : presetDates(period as ReportPeriodName, today);
  const collected = figures.collected ?? '0.00';
  const refunded = figures.refunded ?? '0.00';
  return {
    period: period ?? 'CUSTOM', ...range, timezone: 'Asia/Dhaka', asOf: new Date().toISOString(),
    ordersPlaced: figures.ordersPlaced ?? 0, originalOrderValue: figures.originalOrderValue ?? '0.00', collected, refunded,
    netCollections: figures.netCollections ?? reportMoney(reportUnits(collected) - reportUnits(refunded)),
  };
}

/** Answers every report GET of `page` (until `stop()`) with a stubbed body built by `bodyFor(search)`. */
export async function stubReports(page: Page, bodyFor: (search: string) => ReportBody): Promise<() => Promise<void>> {
  const handler = async (route: import('@playwright/test').Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({
      status: 200, contentType: 'application/json', headers: { 'Cache-Control': 'no-store', 'X-Request-ID': 'synthetic-report' },
      body: JSON.stringify(bodyFor(new URL(route.request().url()).search)),
    });
  };
  const matcher = (url: URL) => url.origin === apiUrl && url.pathname === reportRoutes.summary;
  await page.route(matcher, handler);
  return () => page.unroute(matcher, handler);
}

/**
 * Fails the next `times` (default 1) report GETs of `page` as `503`, `500`, a defensive `403` or a network `abort`; the
 * other reads pass. The bounded error envelope is served for a status, with a synthetic request id. Returns a function that
 * removes the route.
 */
export async function failReads(page: Page, how: 403 | 500 | 503 | 'abort', times = 1): Promise<() => Promise<void>> {
  let left = times;
  const handler = async (route: import('@playwright/test').Route) => {
    if (route.request().method() !== 'GET' || left <= 0) return route.fallback();
    left -= 1;
    if (how === 'abort') return route.abort('failed');
    return route.fulfill({
      status: how, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' },
      body: JSON.stringify(how === 403
        ? { code: 'ACCESS_DENIED', message: 'Access is denied.', requestId: 'synthetic-report-failure' }
        : { code: 'INTERNAL_ERROR', message: 'The request could not be completed.', requestId: 'synthetic-report-failure' }),
    });
  };
  const matcher = (url: URL) => url.origin === apiUrl && url.pathname === reportRoutes.summary;
  await page.route(matcher, handler);
  return () => page.unroute(matcher, handler);
}

// ───────────────────────────────────────────── Requests ─────────────────────────────────────────────

/** A report GET on the API origin. A cross-origin Bearer read gets a cached CORS preflight `OPTIONS`, never counted. */
export const isReportRead: RequestMatch = (url, method) => method === 'GET' && url.origin === apiUrl
  && url.pathname === reportRoutes.summary;

/** One report answer (or routed failure) the page received. */
export type CapturedReport = {
  status: number; query: string; requestId: string; cacheControl: string; body: ReportBody | null; response: Response;
};

/**
 * Records every report GET the page gets an answer to (a `401` leg included, aborted and unanswered calls excluded).
 * `entries` fill synchronously, bodies as soon as read; `settled` waits for the reads.
 */
export function captureReports(page: Page) {
  const entries: CapturedReport[] = [];
  const reads: Promise<void>[] = [];
  page.on('response', (response) => {
    if (!isReportRead(new URL(response.url()), response.request().method())) return;
    const entry: CapturedReport = {
      status: response.status(), query: new URL(response.url()).search, requestId: response.headers()['x-request-id'] ?? '',
      cacheControl: response.headers()['cache-control'] ?? '', body: null, response,
    };
    entries.push(entry);
    reads.push(response.json().then((body) => { entry.body = body as ReportBody; }, () => undefined));
  });
  return {
    entries,
    /** The answers that are not `401`. */
    answered: () => entries.filter((entry) => entry.status !== 401),
    /** The last answer that is not `401`. */
    last: () => entries.filter((entry) => entry.status !== 401).at(-1),
    async settled(): Promise<void> { await Promise.all(reads); },
  };
}
export type ReportCapture = ReturnType<typeof captureReports>;

/** The number of logical reads in `entries`: report answers with a status other than `401`. Pure. */
export function countReportReads(entries: Pick<CapturedReport, 'status'>[], since = 0): number {
  return entries.slice(since).filter((entry) => entry.status !== 401).length;
}

/**
 * Waits in real time until a read the test triggered has been answered and the page is idle: with `capture`, first an
 * answer (status other than `401`) beyond its first `answeredBefore`, so an alert left from an earlier read never counts;
 * then Refresh not `aria-busy` and either enabled or replaced by an alert.
 * Call it after every read trigger and before any `runFor` of 10 s or more (the page's 10 s timeout is a faked timer).
 * A read that is never answered (a network abort) cannot be awaited with `capture`.
 */
export async function awaitReportSettled(page: Page, capture?: ReportCapture, answeredBefore = 0): Promise<void> {
  const ui = reportUi(page);
  await expect.poll(async () => {
    if (capture !== undefined && capture.answered().length <= answeredBefore) return false;
    const refresh = await ui.refresh.count() > 0;
    if (refresh && (await ui.refresh.getAttribute('aria-busy')) === 'true') return false;
    if (await ui.alert.count() > 0) return true;
    return refresh && await ui.refresh.isEnabled();
  }, { message: 'the report read settled and the page is idle', timeout: 30_000 }).toBe(true);
  if (capture) await capture.settled();
}

/** The serializable wrapper `installReportRequestCounter` installs; takes its target so a unit test can stub it. */
export type CounterTarget = { fetch: (...args: unknown[]) => Promise<unknown>; __reportRequests?: number };
export function reportRequestCounter(target: CounterTarget = window as unknown as CounterTarget): void {
  const original = target.fetch;
  target.__reportRequests = 0;
  target.fetch = function (...args: unknown[]) {
    const input = args[0] as { url?: string; href?: string } | string | undefined;
    const url = typeof input === 'string' ? input : input === undefined ? '' : (input.url ?? input.href ?? String(input));
    if (url.indexOf('/api/staff/reports/summary') !== -1) target.__reportRequests = (target.__reportRequests ?? 0) + 1;
    return original.apply(target, args);
  };
}

/** Counts every report `fetch` call from the page, before any script runs; restarts at 0 on each document load. */
export async function installReportRequestCounter(page: Page): Promise<void> {
  await page.addInitScript(reportRequestCounter);
}

/** The calls counted since this document loaded, including `401` legs, aborted and unanswered calls. */
export function reportRequestCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __reportRequests?: number }).__reportRequests ?? 0);
}

/** Makes the tab hidden (`visibilityState`, `hidden`) and fires `visibilitychange`. */
export function hideTab(page: Page): Promise<void> {
  return setVisibility(page, 'hidden');
}

/** Makes the tab visible again and fires `visibilitychange`. */
export function showTab(page: Page): Promise<void> {
  return setVisibility(page, 'visible');
}

function setVisibility(page: Page, state: 'hidden' | 'visible'): Promise<void> {
  return page.evaluate((next) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => next });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => next === 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

/** `locator`'s text, trimmed. */
export async function textOf(locator: Locator): Promise<string> {
  return (await locator.innerText()).trim();
}

// ───────────────────────────────────────────── Ticket 51: CSV export ─────────────────────────────────────────────

/** The export's header row (Impl C3): the summary's keys with `generatedAt` and `dataAsOf` in place of `asOf`. */
export const reportCsvHeader = ['period', 'from', 'to', 'timezone', 'generatedAt', 'dataAsOf', 'ordersPlaced',
  'originalOrderValue', 'collected', 'refunded', 'netCollections'] as const;

/** The one data row of an export, every cell as the file holds it (text). */
export type ReportCsvRow = Record<(typeof reportCsvHeader)[number], string>;

/** `medi-wish-report-YYYYMMDD-YYYYMMDD.csv` for the resolved inclusive dates. Pure. */
export function reportExportFileName(from: string, to: string): string {
  return `medi-wish-report-${from.replaceAll('-', '')}-${to.replaceAll('-', '')}.csv`;
}

/** Whole-second Asia/Dhaka offset date-time (`2026-12-16T10:41:07+06:00`), the form of `generatedAt` and `dataAsOf`. */
export const reportCsvTimePattern = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+06:00$/;
const csvContentType = /^text\/csv; ?charset=UTF-8$/i;
const csvDisposition = /^attachment; filename="(medi-wish-report-\d{8}-\d{8}\.csv)"$/;

/**
 * Reads an export file: the UTF-8 BOM and CRLF records through Ticket 22's `parseCsv`, then exactly one header row equal to
 * `reportCsvHeader` and exactly one data row, returned keyed by the header. Throws on a missing BOM, a bare LF, a changed,
 * reordered, missing or extra column, a missing data row or a second one (a label/value layout fails here).
 */
export function parseReportCsv(bytes: Buffer): ReportCsvRow {
  const [header, ...rows] = parseCsv(bytes);
  if (header === undefined || header.join(',') !== reportCsvHeader.join(',')) {
    throw new Error(`The report CSV header is not the 11 expected columns in order`);
  }
  if (rows.length !== 1) throw new Error(`The report CSV has ${rows.length} data rows, expected exactly one`);
  return Object.fromEntries(reportCsvHeader.map((name, index) => [name, rows[0][index]])) as ReportCsvRow;
}

/** The instant of a `generatedAt` or `dataAsOf` cell, in epoch milliseconds. */
export function reportCsvInstant(text: string): number {
  expect(reportCsvTimePattern.test(text), 'a whole-second Asia/Dhaka time with +06:00').toBe(true);
  return Date.parse(text);
}

/** The request window (epoch ms) a file's `generatedAt` must lie in, and the last change (epoch ms) `dataAsOf` must follow. */
export type ReportCsvTiming = { window?: { from: number; to: number }; changedAt?: number };

/**
 * Asserts a parsed export equals the JSON summary of the same query, figure by figure: the period and date echo,
 * `Asia/Dhaka`, the five measures (the net a plain, possibly negative number) and the times by the shape and window rule of
 * the e2e plan section 2: `generatedAt` within the request window with 1 s skew, `dataAsOf` not after `generatedAt` + 1 s and,
 * when `changedAt` is given, not before that change floored to whole seconds (1 s skew). Returns the row.
 */
export function expectReportCsv(row: ReportCsvRow, summary: ReportBody, timing: ReportCsvTiming = {}): ReportCsvRow {
  expect(Object.keys(row), 'the file holds the 11 columns').toEqual([...reportCsvHeader]);
  expect(row.period, 'the period echo').toBe(summary.period);
  expect(row.from, 'the from echo').toBe(summary.from);
  expect(row.to, 'the to echo').toBe(summary.to);
  expect(row.timezone, 'the timezone').toBe('Asia/Dhaka');
  expect(row.ordersPlaced, 'ordersPlaced is a plain count').toBe(String(summary.ordersPlaced));
  for (const key of ['originalOrderValue', 'collected', 'refunded', 'netCollections'] as const) {
    expect(row[key], `${key} equals the summary`).toBe(summary[key]);
  }
  expect(reportUnits(row.netCollections), 'net = collected - refunded').toBe(reportUnits(row.collected) - reportUnits(row.refunded));
  const generated = reportCsvInstant(row.generatedAt);
  const dataAsOf = reportCsvInstant(row.dataAsOf);
  if (timing.window) {
    expect(generated, 'generatedAt is not before the request').toBeGreaterThanOrEqual(timing.window.from - 1000);
    expect(generated, 'generatedAt is not after the answer').toBeLessThanOrEqual(timing.window.to + 1000);
  }
  expect(dataAsOf, 'dataAsOf is not after generatedAt').toBeLessThanOrEqual(generated + 1000);
  if (timing.changedAt !== undefined) {
    expect(dataAsOf, 'dataAsOf follows the last change').toBeGreaterThanOrEqual(Math.floor(timing.changedAt / 1000) * 1000 - 1000);
  }
  return row;
}

/**
 * Asserts the headers of a `200` export (Impl D11): `text/csv; charset=UTF-8` (Tomcat may drop the space), an attachment
 * named for the resolved dates, `Content-Length` equal to the body, `no-store`, `nosniff`, a request id and a body under 1 KB.
 * Returns the attachment's file name.
 */
export function expectExportHeaders(headers: Record<string, string>, bytes: Buffer): string {
  expect(headers['content-type'] ?? '', 'the export is text/csv in UTF-8').toMatch(csvContentType);
  const name = csvDisposition.exec(headers['content-disposition'] ?? '')?.[1];
  expect(name, 'an attachment named for the resolved dates').toBeDefined();
  expect(headers['content-length'], 'the length counts the BOM').toBe(String(bytes.length));
  expect(headers['cache-control'] ?? '', 'the export is no-store').toBe('no-store');
  expect(headers['x-content-type-options'] ?? '', 'the export is not sniffed').toBe('nosniff');
  expect(headers['x-request-id'] ?? '', 'the export carries a request id').not.toBe('');
  expect(bytes.length, 'the export is under 1 KB').toBeLessThan(1024);
  return name!;
}

/** One export answer: the status, headers (names in lower case) and the unparsed body. */
export type ReportDownload = { status: number; headers: Record<string, string>; bytes: Buffer };

/**
 * An export client for one signed-in session. `download` takes a query or a raw query string (with or without `?`) and, like
 * `reportApi.raw`, an explicit token (`null` for none); it never throws on a non-2xx status. `read` is the checked `200`
 * read: headers, the strict parse and the file name next to the row.
 */
export function exportApi(session: ApiSession) {
  const download = async (query: ReportQuery | string, token?: string | null): Promise<ReportDownload> => {
    const search = typeof query === 'string' ? query.replace(/^\?/, '') : reportQueryString(query);
    const response = await session.call('GET', `${reportRoutes.export}${search === '' ? '' : `?${search}`}`,
      token === undefined ? {} : { token });
    return { status: response.status(), headers: response.headers(), bytes: await response.body() };
  };
  return {
    download,
    async read(query: ReportQuery): Promise<{ fileName: string; row: ReportCsvRow }> {
      const answer = await download(query);
      expect(answer.status, 'the export is accepted').toBe(200);
      return { fileName: expectExportHeaders(answer.headers, answer.bytes), row: parseReportCsv(answer.bytes) };
    },
  };
}
export type ExportApi = ReturnType<typeof exportApi>;

/** A report export GET on the API origin (never the CORS preflight `OPTIONS`). */
export const isReportExport: RequestMatch = (url, method) => method === 'GET' && url.origin === apiUrl
  && url.pathname === reportRoutes.export;

/** One export answer the page received. */
export type CapturedExport = { status: number; query: string; requestId: string; contentType: string; response: Response };

/** Records every export GET the page gets an answer to (a `401` leg included, aborted and unanswered calls excluded). */
export function captureExports(page: Page) {
  const entries: CapturedExport[] = [];
  page.on('response', (response) => {
    if (!isReportExport(new URL(response.url()), response.request().method())) return;
    entries.push({
      status: response.status(), query: new URL(response.url()).search, requestId: response.headers()['x-request-id'] ?? '',
      contentType: response.headers()['content-type'] ?? '', response,
    });
  });
  return {
    entries,
    /** The answers that are not `401`. */
    answered: () => entries.filter((entry) => entry.status !== 401),
    /** The last answer that is not `401`. */
    last: () => entries.filter((entry) => entry.status !== 401).at(-1),
  };
}
export type ExportCapture = ReturnType<typeof captureExports>;

/** The number of logical exports in `entries`: answers with a status other than `401` (a refresh leg is not one). Pure. */
export function countReportExports(entries: Pick<CapturedExport, 'status'>[], since = 0): number {
  return entries.slice(since).filter((entry) => entry.status !== 401).length;
}

/**
 * Runs `action` (the click) and returns the one download it starts: the suggested file name next to the strictly parsed row.
 * The name is returned beside the row because the cases assert it.
 */
export async function downloadReport(page: Page, action: () => Promise<unknown>): Promise<{ fileName: string; row: ReportCsvRow }> {
  const { fileName, bytes } = await downloadFrom(page, action);
  return { fileName, row: parseReportCsv(bytes) };
}

/**
 * Proves `action` starts no download: a `download` listener is installed first, `action` runs, `settled` (a fixed signal, such
 * as the failure alert being visible or the `403` read answered) is awaited and only then is the count read, never a
 * `waitForEvent` timeout.
 */
export async function noDownload(page: Page, action: () => Promise<unknown>, settled: () => Promise<unknown>): Promise<void> {
  let downloads = 0;
  const count = () => { downloads += 1; };
  page.on('download', count);
  try {
    await action();
    await settled();
  } finally {
    page.off('download', count);
  }
  expect(downloads, 'no file was downloaded').toBe(0);
}

/**
 * Fails the next `times` (default 1) export GETs of `page` as a `500` (the bounded envelope, a synthetic request id) or a
 * network `abort`; the other requests pass. Returns a function that removes the route.
 */
export async function failExports(page: Page, how: 500 | 'abort', times = 1): Promise<() => Promise<void>> {
  let left = times;
  const handler = async (route: import('@playwright/test').Route) => {
    if (route.request().method() !== 'GET' || left <= 0) return route.fallback();
    left -= 1;
    if (how === 'abort') return route.abort('failed');
    return route.fulfill({
      status: how, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' },
      body: JSON.stringify({ code: 'INTERNAL_ERROR', message: 'The request could not be completed.', requestId: 'synthetic-export-failure' }),
    });
  };
  const matcher = (url: URL) => url.origin === apiUrl && url.pathname === reportRoutes.export;
  await page.route(matcher, handler);
  return () => page.unroute(matcher, handler);
}

/**
 * Asserts `text` (a file, a page's text) holds none of `secrets` in raw, URL-encoded or plus-encoded form: the privacy check
 * of the cases that build Orders with distinctive names, mobiles, addresses and Tracking Numbers.
 */
export function expectNoneOf(text: string, secrets: readonly string[], what: string): void {
  for (const secret of secrets) {
    for (const form of encodedForms(secret)) expect(text, `${what} holds no fixture value`).not.toContain(form);
  }
}
