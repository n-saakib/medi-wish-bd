import { randomBytes } from 'node:crypto';
import { expect, type APIResponse, type Page, type Response } from '@playwright/test';
import type { RequestMatch } from './accountRecoverySupport';
import type { ApiSession } from './apiSession';
import {
  answeredWhere, deliveryItemStatuses, deliveryOrdersResponseWhere, deliveryUi, dispatchApi, dispatchCopy,
  dispatchUi, expectDeliveryItem, expectDeliveryItemResponse, readyOrder, settledGoto, type DeliveryActor,
  type DeliveryExpectation, type DeliveryItem, type DeliveryPage,
} from './dispatchSupport';
import { guestTrackingRoutes, trackingUi } from './guestTrackingSupport';
import type { FixtureOrder } from './manualReviewSupport';
import {
  customerStatusText, detailResponseWhere, detailUi, expectDetailResponse, holdsAny, orderHistoryRoutes,
  type CustomerOrderStatus,
} from './orderHistorySupport';
import {
  checkedTrackingNumber, expectStaffDetailResponse, expectStaffJson, orderIdSql, orderVersion, storedOrderOf,
} from './staffOrdersSupport';
import { apiUrl, checkedTarget, psql } from './testApi';

/**
 * Ticket 41 delivery-outcome helpers for the browser specs (e2e plan §5): the five outcome routes and their copy
 * (implementation plan §4, §8, §10), an API client, order builders that end in Out, Failed, Delivered and Returned, SQL
 * readers by Tracking Number (status notes, the dispatched snapshot, the catalog fingerprint), request matchers, the
 * customer tracker's expected states, and the page objects of the delivery card and dialogs, the staff retry, return
 * and failed-attempt controls, and the tracker. Ticket 40's helpers stay in `dispatchSupport.ts`, Ticket 34's in
 * `staffOrdersSupport.ts`; this file reuses them and copies none.
 *
 * Written test-first on 2026-12-10, before the feature: every check follows the implementation plan's contract.
 */

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

/** The outcome routes of implementation plan §4.1. */
export const outcomeRoutes = {
  delivered: (orderId: string) => `/api/delivery/orders/${orderId}/delivered`,
  failed: (orderId: string) => `/api/delivery/orders/${orderId}/failed`,
  retry: (orderId: string) => `/api/staff/orders/${orderId}/retry`,
  returned: (orderId: string) => `/api/staff/orders/${orderId}/returned`,
  staffFailed: (orderId: string) => `/api/staff/orders/${orderId}/failed`,
} as const;

/** The statuses a delivery command answers with (§4.2). */
export type OutcomeStatus = 'DELIVERED' | 'FAILED_DELIVERY';

/** The English strings of implementation plan §8 and §10 as the specs read them. */
export const outcomeCopy = {
  // /delivery card and dialogs
  delivered: 'Delivered',
  couldntDeliver: 'Couldn\'t deliver',
  retryChip: 'Retry',
  previousAttempt: (when: string, note: string) => `Previous attempt ${when}: “${note}”`,
  deliveredTitle: 'Confirm delivery',
  deliveredBody: (trackingNumber: string) => `${trackingNumber} handed to the customer.`,
  confirmDelivered: 'Confirm delivered',
  noteLabel: 'Short note for the team',
  noteRequired: 'Write a short note.',
  recordFailed: 'Record failed attempt',
  back: 'Back',
  markedDelivered: 'Marked delivered.',
  failedRecorded: 'Failed attempt recorded.',
  /** `delivery.alreadyUpdated`: the neutral line for a stale second tab and for a lost answer (coordinator, 2026-12-10). */
  alreadyUpdated: 'This order was already updated.',
  // staff detail
  arrangeRetry: 'Arrange retry',
  retryTitle: 'Send this order out again?',
  retryBody: 'The parcel goes back out with the delivery person you choose.',
  sendOut: 'Send out again',
  recordReturn: 'Record return',
  returnTitle: 'Record parcel returned?',
  returnBody: 'Only record this when the parcel is physically back at the store. It does not refund money or restock '
    + 'products.',
  failedHint: 'The next delivery person sees this note.',
  retrySent: 'Order sent out again.',
  returnRecorded: 'Return recorded.',
  /** `outcome.ineligibleOut`: pinned (the Failed warning is `dispatchCopy.ineligible`). */
  ineligibleOut: 'This person can no longer deliver.',
  lastAttempt: (time: string, note: string) => `Last attempt failed · ${time} · “${note}”`,
  deliveredEntry: (time: string, actor: string) => `Delivered · ${time} · ${actor}`,
  failedEntry: (time: string, actor: string, note: string) => `Delivery failed · ${time} · ${actor} — “${note}”`,
  returnedEntry: (time: string, actor: string) => `Returned · ${time} · ${actor}`,
  // staff queue
  failedTab: 'Failed delivery',
  /** `orders.progress.label`: the tracker section's name (implementation plan 10.3, as `order-detail.html`). */
  trackerLabel: 'Progress',
} as const;

/** The tracker's five steps, in order (D21). */
export const trackerSteps = ['Placed', 'Confirmed', 'Ready', 'On the way', 'Delivered'] as const;
export type StepState = 'done' | 'current' | 'todo';

/**
 * The expected state of each tracker step for `status` (D21, OD7): done before the current step, `current` on the step
 * the status is at (step 4 for Failed), all five done for Delivered, and `null` (no tracker) for Cancelled and Returned.
 * Pure.
 */
export function trackerStates(status: CustomerOrderStatus): StepState[] | null {
  if (status === 'CANCELLED' || status === 'RETURNED') return null;
  if (status === 'DELIVERED') return trackerSteps.map(() => 'done');
  const current = { PLACED: 0, CONFIRMED: 1, READY_FOR_DELIVERY: 2, OUT_FOR_DELIVERY: 3, FAILED_DELIVERY: 3 }[status];
  return trackerSteps.map((_, index) => (index < current ? 'done' : index === current ? 'current' : 'todo'));
}

/**
 * Keys a Customer or guest answer never holds for an outcome (D13, D20, OD9): the note, the previous attempt and the
 * assignee. Ticket 33's exact key sets already refuse them; this names the intent for the outcome specs.
 */
export const forbiddenCustomerOutcomeKeys = [
  'note', 'previousAttempt', 'deliveryPerson', 'assignee', 'assignments', 'actor', 'history',
];

/**
 * The forbidden outcome keys (`forbiddenCustomerOutcomeKeys`) at any depth of the JSON `text`; `[]` for an empty answer.
 * Any other text that is not JSON throws, so a scan never passes without looking. Pure.
 */
export function outcomeKeysIn(text: string): string[] {
  const found = new Set<string>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value !== null && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) {
        if (forbiddenCustomerOutcomeKeys.includes(key)) found.add(key);
        walk(inner);
      }
    }
  };
  if (text !== '') {
    let answer: unknown;
    // A fresh message: the parser's own quotes the answer, which may hold private data.
    try { answer = JSON.parse(text); } catch { throw new Error('outcomeKeysIn: the answer is not JSON'); }
    walk(answer);
  }
  return [...found].sort();
}

/** A synthetic failed-attempt note with a random suffix, so one test's note never matches another's. */
export function syntheticNote(): string {
  return `Synthetic: nobody home ${randomBytes(3).toString('hex')}`;
}

// ───────────────────────────────────────────── Checks ─────────────────────────────────────────────

/**
 * A delivery command answer (§4.2): a delivery item of `deliveryItemStatuses` that is `expected.status`
 * (`DELIVERED` or `FAILED_DELIVERY`), with `pickupAllowed` false and `previousAttempt` the latest failed change.
 */
export function expectOutcomeItem(body: unknown, expected: DeliveryExpectation & { status: OutcomeStatus }): DeliveryItem {
  return expectDeliveryItem(body, { pickupAllowed: false, ...expected }, deliveryItemStatuses);
}

/** A private `200` delivery command answer that passes `expectOutcomeItem`. */
export async function expectOutcomeResponse(response: APIResponse | Response,
  expected: DeliveryExpectation & { status: OutcomeStatus }): Promise<DeliveryItem> {
  return expectOutcomeItem(await expectStaffJson(response), expected);
}

// ───────────────────────────────────────────── API ─────────────────────────────────────────────

/** The outcome routes over `session`; each returns the raw response. */
export function outcomeApi(session: ApiSession) {
  const json = { 'Content-Type': 'application/json' };
  const post = (path: string, body: Record<string, unknown>) => session.call('POST', path, {
    data: JSON.stringify(body), headers: json,
  });
  return {
    delivered: (orderId: string, version: number) => post(outcomeRoutes.delivered(orderId), { version }),
    failed: (orderId: string, version: number, note: string) => post(outcomeRoutes.failed(orderId), { version, note }),
    staffFailed: (orderId: string, version: number, note: string) =>
      post(outcomeRoutes.staffFailed(orderId), { version, note }),
    retry: (orderId: string, version: number, deliveryPersonId: string) =>
      post(outcomeRoutes.retry(orderId), { version, deliveryPersonId }),
    returned: (orderId: string, version: number) => post(outcomeRoutes.returned(orderId), { version }),
    /** Any method, path, body and headers (a malformed body, a wrong content type, no Bearer with `token` null). */
    raw: (method: 'GET' | 'POST', path: string, data?: string, headers: Record<string, string> = {},
      token?: string | null) => session.call(method, path, { data, headers, ...(token === undefined ? {} : { token }) }),
  };
}
export type OutcomeApi = ReturnType<typeof outcomeApi>;

// ───────────────────────────────────────────── Fixtures ─────────────────────────────────────────────

/** A fixture Order after an outcome builder: its placement values and the version the builder ended at. */
export type OutcomeOrder = FixtureOrder & { version: number };
/** A failed or returned fixture Order also holds the note the failed attempt recorded. */
export type FailedOrder = OutcomeOrder & { note: string };

/**
 * `readyOrder` plus the assignee's pickup through the API. Asserts the end state (positive control): the pickup answers
 * `OUT_FOR_DELIVERY` at the version `orderVersion` holds. Takes a placed fixture, any kind (`approve` for a flagged one).
 */
export async function outOrder(staff: ApiSession, order: FixtureOrder, assignee: DeliveryActor,
  options: { approve?: boolean; alreadyApproved?: boolean; alreadyReady?: boolean } = {}): Promise<OutcomeOrder> {
  // `alreadyReady` (Ticket 49): the caller readied `order` and revised it while Ready, so only the pickup is left.
  const ready = options.alreadyReady ? { ...order, version: orderVersion(order.trackingNumber) }
    : await readyOrder(staff, order, assignee, options);
  const picked = await expectDeliveryItemResponse(await dispatchApi(assignee.session).pickup(order.orderId, ready.version),
    { id: order.orderId, status: 'OUT_FOR_DELIVERY', version: orderVersion(order.trackingNumber) });
  return { ...order, version: picked.version };
}

/**
 * `outOrder` plus the assignee's failed attempt with `note` (a synthetic one by default). Asserts the end state:
 * `FAILED_DELIVERY`, `previousAttempt` the note, the version `orderVersion` holds.
 */
export async function failedOrder(staff: ApiSession, order: FixtureOrder, assignee: DeliveryActor,
  options: { note?: string; approve?: boolean } = {}): Promise<FailedOrder> {
  const out = await outOrder(staff, order, assignee, options);
  const note = options.note ?? syntheticNote();
  const failed = await expectOutcomeResponse(await outcomeApi(assignee.session).failed(order.orderId, out.version, note),
    { id: order.orderId, status: 'FAILED_DELIVERY', previousAttempt: { note }, version: orderVersion(order.trackingNumber) });
  return { ...order, version: failed.version, note };
}

/** `outOrder` plus the assignee's Delivered. Asserts the end state: `DELIVERED` at the version `orderVersion` holds. */
export async function deliveredOrder(staff: ApiSession, order: FixtureOrder, assignee: DeliveryActor,
  options: { approve?: boolean; alreadyReady?: boolean } = {}): Promise<OutcomeOrder> {
  const out = await outOrder(staff, order, assignee, options);
  const delivered = await expectOutcomeResponse(await outcomeApi(assignee.session).delivered(order.orderId, out.version),
    { id: order.orderId, status: 'DELIVERED', version: orderVersion(order.trackingNumber) });
  return { ...order, version: delivered.version };
}

/**
 * `failedOrder` plus `staff`'s Returned. Asserts the end state: the staff detail is `RETURNED` at the version
 * `orderVersion` holds.
 */
export async function returnedOrder(staff: ApiSession, order: FixtureOrder, assignee: DeliveryActor,
  options: { note?: string; approve?: boolean } = {}): Promise<FailedOrder> {
  const failed = await failedOrder(staff, order, assignee, options);
  const returned = await expectStaffDetailResponse(await outcomeApi(staff).returned(order.orderId, failed.version),
    storedOrderOf(order.trackingNumber), { id: order.orderId, version: orderVersion(order.trackingNumber) });
  expect(returned.status, 'positive control: the Order is returned').toBe('RETURNED');
  return { ...failed, version: returned.version };
}

// ───────────────────────────────────────────── SQL readers ─────────────────────────────────────────────

export type StatusNote = { toStatus: string; note: string | null };

/** The `order_status_changes` rows of the Order with `trackingNumber` as `{toStatus, note}`, oldest first. */
export function statusNotes(trackingNumber: string): StatusNote[] {
  const schema = checkedTarget('statusNotes');
  const order = orderIdSql(schema, checkedTrackingNumber('statusNotes', trackingNumber));
  const rows = psql(`SELECT coalesce(json_agg(json_build_object('toStatus', c.to_status, 'note', c.note)`
    + ` ORDER BY c.occurred_at, c.order_version), '[]'::json) FROM ${schema}.order_status_changes c`
    + ` WHERE c.order_id = ${order};`);
  if (!rows) throw new Error('statusNotes returned no database projection');
  return JSON.parse(rows) as StatusNote[];
}

export type DispatchedSnapshot = {
  revision: number | null; dispatchedAt: string | null; lines: { name: string; saleUnit: string; quantity: number }[];
  itemsTotal: string; savingTotal: string; deliveryFee: string; originalTotal: string;
};

/**
 * What dispatch froze (D9): `dispatched_contents_revision`, `dispatched_at` (the first pickup, OQ10), the accepted line
 * names, sale units and quantities, and the totals. No outcome changes any of it.
 */
export function dispatchedSnapshot(trackingNumber: string): DispatchedSnapshot {
  const schema = checkedTarget('dispatchedSnapshot');
  const tracking = checkedTrackingNumber('dispatchedSnapshot', trackingNumber);
  const lines = `(SELECT coalesce(json_agg(json_build_object('name', l.name, 'saleUnit', l.sale_unit,`
    + ` 'quantity', l.quantity) ORDER BY l.line_number), '[]'::json) FROM ${schema}.order_lines l WHERE l.order_id = o.id)`;
  const row = psql(`SELECT json_build_object('revision', o.dispatched_contents_revision, 'dispatchedAt', o.dispatched_at,`
    + ` 'lines', ${lines}, 'itemsTotal', o.items_total::text, 'savingTotal', o.saving_total::text,`
    + ` 'deliveryFee', o.delivery_fee::text, 'originalTotal', o.original_total::text)`
    + ` FROM ${schema}.orders o WHERE o.tracking_number = '${tracking}';`);
  if (!row) throw new Error('dispatchedSnapshot found no Order');
  return JSON.parse(row) as DispatchedSnapshot;
}

export type CatalogFingerprint = { products: unknown[]; stockTables: Record<string, number> };

/**
 * The catalog an Order touches (ADR-0006, D16): the Order's Product rows (a Sale Unit is a Product column) with their
 * version and update columns, and the row counts of every table whose name holds `stock`, `inventory` or `reservation`.
 * Compare before and after an outcome: a changed row or a new stock table shows as a difference.
 */
export function catalogFingerprint(trackingNumber: string): CatalogFingerprint {
  const schema = checkedTarget('catalogFingerprint');
  const order = orderIdSql(schema, checkedTrackingNumber('catalogFingerprint', trackingNumber));
  const tables = psql(`SELECT table_name FROM information_schema.tables WHERE table_schema = '${schema}'`
    + " AND table_type = 'BASE TABLE' AND table_name ~ '(stock|inventory|reservation)' ORDER BY table_name;")
    .split(/\r?\n/).filter((name) => name !== '');
  if (!tables.every((table) => /^[a-z_][a-z0-9_]*$/.test(table))) throw new Error('Unexpected table name');
  const stockTables: Record<string, number> = tables.length === 0 ? {} : JSON.parse(psql(`SELECT json_object_agg(t, n)`
    + ` FROM (${tables.map((table) => `SELECT '${table}' AS t, (SELECT count(*) FROM ${schema}.${table}) AS n`)
      .join(' UNION ALL ')}) counts;`)) as Record<string, number>;
  const products = psql(`SELECT coalesce(json_agg(to_json(p) ORDER BY p.id), '[]'::json) FROM ${schema}.products p`
    + ` WHERE p.id IN (SELECT l.item_id FROM ${schema}.order_lines l WHERE l.order_id = ${order}`
    + ` AND l.item_type = 'PRODUCT');`);
  if (!products) throw new Error('catalogFingerprint returned no database projection');
  return { products: JSON.parse(products) as unknown[], stockTables };
}

// ───────────────────────────────────────────── Requests ─────────────────────────────────────────────

const deliveredPath = /^\/api\/delivery\/orders\/[^/]+\/delivered$/;
const failedPath = /^\/api\/delivery\/orders\/[^/]+\/failed$/;
const retryPath = /^\/api\/staff\/orders\/[^/]+\/retry$/;
const returnedPath = /^\/api\/staff\/orders\/[^/]+\/returned$/;
const staffFailedPath = /^\/api\/staff\/orders\/[^/]+\/failed$/;

/** `POST /api/delivery/orders/{orderId}/delivered` on the API origin. */
export const isDeliveredRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && deliveredPath.test(url.pathname);
/** `POST /api/delivery/orders/{orderId}/failed` on the API origin. */
export const isFailedRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && failedPath.test(url.pathname);
/** `POST /api/staff/orders/{orderId}/retry` on the API origin. */
export const isRetryRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && retryPath.test(url.pathname);
/** `POST /api/staff/orders/{orderId}/returned` on the API origin. */
export const isReturnedRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && returnedPath.test(url.pathname);
/** `POST /api/staff/orders/{orderId}/failed` on the API origin. */
export const isStaffFailedRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && staffFailedPath.test(url.pathname);

/** The outcome kinds `countDispatchCommands(page, outcomeKinds)` adds to Ticket 40's three. */
export type OutcomeKind = 'delivered' | 'failed' | 'retry' | 'returned' | 'staffFailed';
export const outcomeKinds: [OutcomeKind, RequestMatch][] = [['delivered', isDeliveredRequest], ['failed', isFailedRequest],
  ['retry', isRetryRequest], ['returned', isReturnedRequest], ['staffFailed', isStaffFailedRequest]];

/** The next answered (not `401`) delivered response of the page; start it before the action. */
export function deliveredResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isDeliveredRequest);
}
/** The next answered (not `401`) delivery failed response of the page; start it before the action. */
export function failedResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isFailedRequest);
}
/** The next answered (not `401`) retry response of the page; start it before the action. */
export function retryResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isRetryRequest);
}
/** The next answered (not `401`) returned response of the page; start it before the action. */
export function returnedResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isReturnedRequest);
}
/** The next answered (not `401`) staff failed response of the page; start it before the action. */
export function staffFailedResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isStaffFailedRequest);
}

// ───────────────────────────────────────────── Pages ─────────────────────────────────────────────

/** An exact, anchored pattern for `text` that takes a typographic apostrophe for a straight one. */
function exactly(text: string): RegExp {
  return new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, '[\'’]')}\\s*$`);
}

/** What a delivery command caused: its answer and the list read that followed (checked by `deliveryUi.settle`). */
export type DeliveryOutcome = { answer: Response; list: DeliveryPage };

/**
 * The outcome parts of `/delivery` (implementation plan §8): the card's **Delivered** and **Couldn't deliver**, the
 * Retry chip and previous-attempt line, the two dialogs and the outcome messages. Tabs, cards and the pickup parts are
 * `deliveryUi`'s. `deliver` and `fail` wait for the command answer and then for the list read it causes until the cards
 * match, so a later reload or tab press never races that read.
 */
export function outcomeUi(page: Page) {
  const delivery = deliveryUi(page);
  const card = delivery.card;
  const cardButton = (trackingNumber: string, name: string) => card(trackingNumber)
    .getByRole('button', { name: exactly(name) });
  const dialogTitled = (title: string) => page.getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: exactly(title) }) });
  const deliveredDialog = dialogTitled(outcomeCopy.deliveredTitle);
  const failedDialog = dialogTitled(outcomeCopy.couldntDeliver);
  const polite = delivery.main.locator('[role="status"], [aria-live="polite"]');
  const ui = {
    ...delivery,
    deliveredButton: (trackingNumber: string) => cardButton(trackingNumber, outcomeCopy.delivered),
    failedButton: (trackingNumber: string) => cardButton(trackingNumber, outcomeCopy.couldntDeliver),
    /** The card's outcome buttons: **Delivered** and **Couldn't deliver**. */
    outcomeButtons: (trackingNumber: string) => card(trackingNumber).getByRole('button')
      .filter({ hasText: /^\s*(Delivered|Couldn['’]t deliver)\s*$/ }),
    retryChip: (trackingNumber: string) => card(trackingNumber).locator('.chip').filter({ hasText: exactly(outcomeCopy.retryChip) }),
    previousAttempt: (trackingNumber: string) => card(trackingNumber).getByText(/^Previous attempt /),
    deliveredDialog,
    deliveredHeading: deliveredDialog.getByRole('heading', { name: outcomeCopy.deliveredTitle, exact: true }),
    /** Any field in the Delivered dialog: there is none (no cash field, OQ8). */
    deliveredFields: deliveredDialog.locator('input, textarea, select'),
    confirmDelivered: deliveredDialog.getByRole('button', { name: outcomeCopy.confirmDelivered, exact: true }),
    deliveredBack: deliveredDialog.getByRole('button', { name: outcomeCopy.back, exact: true }),
    failedDialog,
    failedHeading: failedDialog.getByRole('heading', { name: exactly(outcomeCopy.couldntDeliver) }),
    note: failedDialog.getByLabel(outcomeCopy.noteLabel, { exact: true }),
    noteError: failedDialog.getByText(outcomeCopy.noteRequired, { exact: true }),
    recordFailed: failedDialog.getByRole('button', { name: outcomeCopy.recordFailed, exact: true }),
    failedBack: failedDialog.getByRole('button', { name: outcomeCopy.back, exact: true }),
    markedDelivered: polite.filter({ hasText: outcomeCopy.markedDelivered }),
    failedRecorded: polite.filter({ hasText: outcomeCopy.failedRecorded }),
    alreadyUpdated: polite.filter({ hasText: outcomeCopy.alreadyUpdated }),
    /** Opens the Delivered dialog of the card and checks its title and Tracking Number line. */
    openDelivered: async (trackingNumber: string): Promise<void> => {
      await ui.deliveredButton(trackingNumber).click();
      await expect(ui.deliveredHeading).toBeVisible();
      await expect(deliveredDialog).toContainText(outcomeCopy.deliveredBody(trackingNumber));
    },
    /** Opens the Couldn't deliver dialog of the card and checks its note field. */
    openFailed: async (trackingNumber: string): Promise<void> => {
      await ui.failedButton(trackingNumber).click();
      await expect(ui.failedHeading).toBeVisible();
      await expect(ui.note).toBeVisible();
    },
    /** Delivered and **Confirm delivered** on the card; the answer (not checked) and the list read that follows. */
    deliver: async (trackingNumber: string): Promise<DeliveryOutcome> => {
      await ui.openDelivered(trackingNumber);
      const answered = deliveredResponseWhere(page);
      const relisted = deliveryOrdersResponseWhere(page);
      await ui.confirmDelivered.click();
      return { answer: await answered, list: await delivery.settle(await relisted) };
    },
    /** **Couldn't deliver** with `note` and **Record failed attempt**; the answer (not checked) and the list read. */
    fail: async (trackingNumber: string, note: string): Promise<DeliveryOutcome> => {
      await ui.openFailed(trackingNumber);
      await ui.note.fill(note);
      const answered = failedResponseWhere(page);
      const relisted = deliveryOrdersResponseWhere(page);
      await ui.recordFailed.click();
      return { answer: await answered, list: await delivery.settle(await relisted) };
    },
  };
  return ui;
}
export type OutcomeUi = ReturnType<typeof outcomeUi>;

/**
 * The staff detail's outcome parts (implementation plan §10.1): **Arrange retry**, **Record return** and **Record failed
 * attempt** with their dialogs, the notices, the lost-answer alert (`wentThrough`, "Your change went through."; never
 * `staffDetailUi`'s "Your confirmation went through."), the Out and Failed ineligible warnings and the last-attempt
 * line. It extends `dispatchUi`, so the chips, History, Delivery person card and stale alert are Ticket 40's.
 */
export function staffOutcomeUi(page: Page) {
  const detail = dispatchUi(page);
  const main = detail.main;
  const pageButton = (name: string) => main.locator(`xpath=.//button[not(ancestor::dialog)][normalize-space()="${name}"]`);
  const dialogTitled = (title: string) => page.getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const polite = (text: string) => main.locator('[role="status"], [aria-live="polite"]').filter({ hasText: text });
  const retryDialog = dialogTitled(outcomeCopy.retryTitle);
  const returnDialog = dialogTitled(outcomeCopy.returnTitle);
  const failedDialog = page.getByRole('dialog').filter({ hasText: outcomeCopy.failedHint });
  return {
    ...detail,
    arrangeRetry: pageButton(outcomeCopy.arrangeRetry),
    recordReturn: pageButton(outcomeCopy.recordReturn),
    recordFailed: pageButton(outcomeCopy.recordFailed),
    /** Every outcome control on the page outside a dialog (staff never record Delivered, so none of that name). */
    outcomeControls: main.locator('xpath=.//button[not(ancestor::dialog)]')
      .filter({ hasText: /^\s*(Arrange retry|Record return|Record failed attempt|Delivered|Couldn['’]t deliver)\s*$/ }),
    retryDialog,
    retryHeading: retryDialog.getByRole('heading', { name: outcomeCopy.retryTitle, exact: true }),
    retryBody: retryDialog.getByText(outcomeCopy.retryBody, { exact: true }),
    retryPicker: retryDialog.getByLabel(dispatchCopy.deliveryPerson, { exact: true }),
    sendOut: retryDialog.getByRole('button', { name: outcomeCopy.sendOut, exact: true }),
    retryBack: retryDialog.getByRole('button', { name: outcomeCopy.back, exact: true }),
    returnDialog,
    returnHeading: returnDialog.getByRole('heading', { name: outcomeCopy.returnTitle, exact: true }),
    returnBody: returnDialog.getByText(outcomeCopy.returnBody, { exact: true }),
    returnFields: returnDialog.locator('input, textarea, select'),
    confirmReturn: returnDialog.getByRole('button', { name: outcomeCopy.recordReturn, exact: true }),
    returnBack: returnDialog.getByRole('button', { name: outcomeCopy.back, exact: true }),
    failedDialog,
    failedHint: failedDialog.getByText(outcomeCopy.failedHint, { exact: true }),
    failedNote: failedDialog.getByRole('textbox'),
    failedNoteError: failedDialog.getByText(outcomeCopy.noteRequired, { exact: true }),
    failedSubmit: failedDialog.getByRole('button', { name: outcomeCopy.recordFailed, exact: true }),
    failedBack: failedDialog.getByRole('button', { name: outcomeCopy.back, exact: true }),
    retrySent: polite(outcomeCopy.retrySent),
    returnRecorded: polite(outcomeCopy.returnRecorded),
    failedRecorded: polite(outcomeCopy.failedRecorded),
    /** `dispatch.wentThrough` after a lost answer that went through (an alert, like the stale line). */
    wentThrough: main.getByRole('alert').filter({ hasText: dispatchCopy.wentThrough }),
    /** The Out warning (exact): shorter than, and not a prefix match of, the Failed one. */
    ineligibleOut: detail.card.getByText(outcomeCopy.ineligibleOut, { exact: true }),
    lastAttempt: detail.card.getByText(/^Last attempt failed · /),
  };
}
export type StaffOutcomeUi = ReturnType<typeof staffOutcomeUi>;

/**
 * Arranges a retry in the open Failed staff detail: presses **Arrange retry**, checks the dialog, waits for the picker to
 * load, then either keeps the preselected `keep` (checked first) or chooses `choose` (checked after), and presses **Send
 * out again**. Returns the retry answer (not checked).
 */
export async function retryInPage(page: Page, person: { keep: string } | { choose: string }): Promise<Response> {
  const ui = staffOutcomeUi(page);
  await ui.arrangeRetry.click();
  await expect(ui.retryHeading).toBeVisible();
  await expect(ui.retryBody).toBeVisible();
  const checked = ui.retryPicker.locator('option:checked');
  if ('keep' in person) {
    await expect(checked, 'the current assignee is preselected').toHaveText(ui.exactText(person.keep));
  } else {
    await expect(ui.retryPicker.locator('option').filter({ hasText: ui.exactText(person.choose) })).toHaveCount(1);
    await ui.retryPicker.selectOption({ label: person.choose });
    await expect(checked, 'the chosen person is selected').toHaveText(ui.exactText(person.choose));
  }
  const answered = retryResponseWhere(page);
  await ui.sendOut.click();
  return answered;
}

/** Records the return in the open Failed staff detail: **Record return**, the dialog, **Record return**. Returns the answer. */
export async function returnInPage(page: Page): Promise<Response> {
  const ui = staffOutcomeUi(page);
  await ui.recordReturn.click();
  await expect(ui.returnHeading).toBeVisible();
  await expect(ui.returnBody).toBeVisible();
  const answered = returnedResponseWhere(page);
  await ui.confirmReturn.click();
  return answered;
}

/**
 * Records a failed attempt in the open Out staff detail whose assignee is ineligible: **Record failed attempt**, the
 * dialog's hint, `note`, **Record failed attempt**. Returns the staff failed answer (not checked).
 */
export async function staffFailInPage(page: Page, note: string): Promise<Response> {
  const ui = staffOutcomeUi(page);
  await ui.recordFailed.click();
  await expect(ui.failedHint).toBeVisible();
  await ui.failedNote.fill(note);
  const answered = staffFailedResponseWhere(page);
  await ui.failedSubmit.click();
  return answered;
}

/**
 * The customer tracker (`OrderProgress` in `OrderSnapshot`, implementation plan §10.3; design `order-detail.html`): a
 * region named "Progress" holding the ordered list `ol.progress` of five `li.progress-step`, each `is-done` or
 * `is-current`, with its label text and a visually hidden "done" or "current" word.
 */
export function trackerUi(page: Page) {
  const main = page.getByRole('main');
  const region = main.getByRole('region', { name: outcomeCopy.trackerLabel, exact: true });
  const list = main.locator('ol.progress');
  const steps = list.locator('li');
  return {
    region,
    list,
    steps,
    /** The list, named "Progress" itself or by the region around it. */
    labelled: main.getByRole('list', { name: outcomeCopy.trackerLabel, exact: true }).or(region.locator('ol.progress')),
    step: (label: string) => steps.filter({ hasText: label }),
    current: list.locator('[aria-current="step"]'),
    states: (): Promise<StepState[]> => steps.evaluateAll((items) => items.map((item) =>
      (item.classList.contains('is-current') ? 'current' : item.classList.contains('is-done') ? 'done' : 'todo'))),
  };
}
export type TrackerUi = ReturnType<typeof trackerUi>;

/**
 * The tracker of a customer or guest Order page for `status` (D21): none for Cancelled and Returned; else five labelled
 * steps in the states `trackerStates` gives, `aria-current="step"` on the current one only (none when Delivered), and
 * the hidden "done" or "current" word on each step that has one.
 */
export async function expectTracker(page: Page, status: CustomerOrderStatus): Promise<void> {
  const ui = trackerUi(page);
  const expected = trackerStates(status);
  if (expected === null) {
    await expect(ui.list, 'no tracker').toHaveCount(0);
    await expect(ui.region, 'no tracker region').toHaveCount(0);
    return;
  }
  await expect(ui.steps, 'five steps').toHaveCount(trackerSteps.length);
  for (const [index, label] of trackerSteps.entries()) {
    await expect(ui.steps.nth(index), `step ${index + 1} is ${label}`).toContainText(label);
  }
  await expect.poll(ui.states, 'step states').toEqual(expected);
  const current = expected.indexOf('current');
  await expect(ui.current, 'aria-current on the current step only').toHaveCount(current < 0 ? 0 : 1);
  for (const [index, state] of expected.entries()) {
    if (state === 'todo') continue;
    await expect(ui.steps.nth(index), `step ${index + 1} says ${state}`).toContainText(state);
  }
  if (current >= 0) {
    await expect(ui.steps.nth(current).locator('xpath=self::*[@aria-current="step"] | .//*[@aria-current="step"]'))
      .toHaveCount(1);
  }
}

/**
 * Opens `order`'s account detail page as its Customer (settled), checks the answer against the database, and checks the
 * page for `status`: the chip text, the tracker (`expectTracker`) and none of `hidden` (the note, the assignee).
 */
export async function expectCustomerOrder(page: Page, order: FixtureOrder, status: CustomerOrderStatus,
  hidden: string[] = []): Promise<void> {
  const answered = detailResponseWhere(page);
  await settledGoto(page, orderHistoryRoutes.detailPage(order.orderId));
  const detail = await expectDetailResponse(await answered, storedOrderOf(order.trackingNumber),
    { id: order.orderId, placedAt: order.placedAt });
  expect(detail.status, 'the detail status').toBe(status);
  const ui = detailUi(page);
  await expect(ui.chip).toHaveText(customerStatusText(status));
  await expectTracker(page, status);
  expect(holdsAny(await ui.main.innerText(), hidden), 'no note or assignee on the page').toBe(false);
}

/** The guest tracking view in `page` for `status`: the chip text, the tracker and none of `hidden`. */
export async function expectGuestView(page: Page, status: CustomerOrderStatus, hidden: string[] = []): Promise<void> {
  const ui = trackingUi(page);
  await expect(ui.chip).toHaveText(customerStatusText(status));
  await expectTracker(page, status);
  expect(holdsAny(await ui.main.innerText(), hidden), 'no note or assignee on the page').toBe(false);
}

/** Reloads the guest tracking view once the network is idle and returns the `GET current` status. */
export async function reloadGuestTracking(page: Page): Promise<number> {
  await page.waitForLoadState('networkidle');
  const read = page.waitForResponse((response) => response.status() !== 401
    && new URL(response.url()).pathname === guestTrackingRoutes.current);
  await page.reload();
  return (await read).status();
}
