import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type APIResponse, type Locator, type Page, type Response } from '@playwright/test';
import { createTranslator } from 'next-intl';
import { formatDateTime, type RequestMatch } from './accountRecoverySupport';
import type { ApiSession } from './apiSession';
import { cancelUi, expectCancelState } from './cancellationSupport';
import { collectionRows } from './codCollectionSupport';
import { dispatchedSnapshot, outcomeUi, staffOutcomeUi } from './deliveryOutcomeSupport';
import { answeredWhere, assignmentRows, deliveryUi } from './dispatchSupport';
import { moneyFingerprint, type FixtureOrder } from './manualReviewSupport';
import { notificationRowCounts } from './notificationStatus';
import { refundRows } from './refundSupport';
import { exactly, revisionRows } from './revisionSupport';
import {
  acceptedSnapshot, checkedTrackingNumber, expectStaffDetailResponse, openStaffDetail, orderIdSql, orderVersion, queueUi,
  statusEvents, storedOrderOf, type CancellationReason, type DetailExpectation, type StaffOrderDetail,
} from './staffOrdersSupport';
import { apiUrl, checkedTarget, psql } from './testApi';

// Ticket 43: coordinate cancellation after dispatch and record the real outcome. Test-owned contract of implementation
// plan sections 4 and 10 (the two routes, their bodies, the copy of C16 read from `messages/en.json`), an API client,
// the builder `requestedOrder`, the SQL reader `cancelRequestRows`, the R1 fingerprint, request matchers, the exact-key
// check against the C1 fixture and the page objects of the request and note dialogs, the staff card, the queue chip, the
// DeliveryPerson card and the customer line (e2e plan section 5). Not a spec. Returned from Out uses Ticket 41's
// `outcomeApi(...).returned` and `returnInPage`: no new call.
//
// Privacy: assertion messages name the step or the key, never a value. Notes and Tracking Numbers are synthetic and stay
// out of messages.

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

/** The two commands (plan 4.1): Moderator and Admin only; both answer a staff detail at `version + 1`. */
export const cancellationRequestRoutes = {
  request: (orderId: string) => `/api/staff/orders/${orderId}/cancellation-request`,
  note: (orderId: string) => `/api/staff/orders/${orderId}/cancellation-request/notes`,
} as const;

/** The note rule (D10, as Tickets 38 and 41): 1-500 UTF-16 units after strip, no control character but `\n`. */
export const requestNoteMaxLength = 500;
/** An open request holds at most 20 coordination notes (D19): `maxCoordinationNotes`. */
export { cancellationReasons, maxCoordinationNotes, type CancellationReason } from './staffOrdersSupport';

/** The exact body of the request command (plan 4.1). */
export function requestBody(version: number, reason: CancellationReason, note: string): Record<string, unknown> {
  return { version, reason, note };
}
/** The exact body of the coordination-note command (plan 4.1). */
export function noteBody(version: number, note: string): Record<string, unknown> {
  return { version, note };
}

// ───────────────────────────────────────────── Copy ─────────────────────────────────────────────

const englishMessages = JSON.parse(readFileSync(path.join(import.meta.dirname, '../../messages/en.json'), 'utf8')) as
  Record<string, unknown>;
type Translate = (key: string, values?: Record<string, string | number>) => string;

/** next-intl's translator over one namespace of `messages/en.json`: a missing key throws, so a spec fails at its first read. */
function translator(namespace: string): Translate {
  return createTranslator({
    locale: 'en', messages: englishMessages as never, namespace: namespace as never,
    onError: (error) => { throw error; },
  }) as unknown as Translate;
}

/**
 * The `messages/en.json` keys these helpers read: implementation plan C16. The plan pins the key names, not the argument
 * names; these helpers assume the arguments of `sampleValues`, so a renamed argument shows up in U-T1 and nowhere else.
 */
export const cancellationRequestCopyKeys = {
  staffOrders: [
    'cancellationRequest.button', 'cancellationRequest.title', 'cancellationRequest.intro',
    'cancellationRequest.reasonLegend', 'cancellationRequest.reason.CUSTOMER_REQUEST',
    'cancellationRequest.reason.STORE_CAUSED', 'cancellationRequest.noteLabel', 'cancellationRequest.notePlaceholder',
    'cancellationRequest.noteCount', 'cancellationRequest.noteInvalid.required', 'cancellationRequest.noteInvalid.tooLong',
    'cancellationRequest.noteInvalid.control', 'cancellationRequest.save', 'cancellationRequest.back',
    'cancellationRequest.recorded', 'cancellationRequest.wentThrough', 'cancellationRequest.checkInput',
    'cancellationRequest.cardTitle', 'cancellationRequest.open', 'cancellationRequest.openFailed',
    'cancellationRequest.outcome.DELIVERED', 'cancellationRequest.outcome.RETURNED', 'cancellationRequest.coordinationTitle',
    'cancellationRequest.addNote', 'cancellationRequest.noteTitle', 'cancellationRequest.coordinationNoteLabel',
    'cancellationRequest.coordinationNotePlaceholder', 'cancellationRequest.saveNote', 'cancellationRequest.noteAdded',
    'cancellationRequest.noteWentThrough', 'cancellationRequest.noteCheckInput', 'chip.cancelRequested', 'stale',
  ],
  delivery: ['cancelRequested', 'cancelRequestedWarning', 'status.OUT_FOR_DELIVERY', 'changed', 'alreadyUpdated'],
  orders: ['cancel.requested'],
} as const;

/** Values for the keys that take arguments, so `missingCopyKeys` can format every key. */
const sampleValues: Record<string, Record<string, string | number>> = {
  'cancellationRequest.noteCount': { count: 0 },
};

/** The keys of `cancellationRequestCopyKeys` that `messages/en.json` lacks, as `namespace.key` (U-T1). */
export function missingCopyKeys(): string[] {
  const missing: string[] = [];
  for (const [namespace, keys] of Object.entries(cancellationRequestCopyKeys)) {
    const t = translator(namespace);
    for (const key of keys) {
      try {
        t(key, sampleValues[key]);
      } catch {
        missing.push(`${namespace}.${key}`);
      }
    }
  }
  return missing;
}

const staffText = () => translator('staffOrders');
const deliveryText = () => translator('delivery');

/** The staff dialogs, card, notices and queue chip (C16 `staffOrders.cancellationRequest.*`). Read lazily. */
export const requestCopy = {
  get button() { return staffText()('cancellationRequest.button'); },
  get title() { return staffText()('cancellationRequest.title'); },
  get intro() { return staffText()('cancellationRequest.intro'); },
  get reasonLegend() { return staffText()('cancellationRequest.reasonLegend'); },
  reason: (reason: CancellationReason) => staffText()(`cancellationRequest.reason.${reason}`),
  get noteLabel() { return staffText()('cancellationRequest.noteLabel'); },
  get notePlaceholder() { return staffText()('cancellationRequest.notePlaceholder'); },
  noteCount: (count: number) => staffText()('cancellationRequest.noteCount', { count }),
  noteProblem: (problem: 'required' | 'tooLong' | 'control') => staffText()(`cancellationRequest.noteInvalid.${problem}`),
  get save() { return staffText()('cancellationRequest.save'); },
  get back() { return staffText()('cancellationRequest.back'); },
  get recorded() { return staffText()('cancellationRequest.recorded'); },
  get wentThrough() { return staffText()('cancellationRequest.wentThrough'); },
  get checkInput() { return staffText()('cancellationRequest.checkInput'); },
  get cardTitle() { return staffText()('cancellationRequest.cardTitle'); },
  get open() { return staffText()('cancellationRequest.open'); },
  get openFailed() { return staffText()('cancellationRequest.openFailed'); },
  outcome: (outcome: 'DELIVERED' | 'RETURNED') => staffText()(`cancellationRequest.outcome.${outcome}`),
  get coordinationTitle() { return staffText()('cancellationRequest.coordinationTitle'); },
  get addNote() { return staffText()('cancellationRequest.addNote'); },
  get noteTitle() { return staffText()('cancellationRequest.noteTitle'); },
  get coordinationNoteLabel() { return staffText()('cancellationRequest.coordinationNoteLabel'); },
  get coordinationNotePlaceholder() { return staffText()('cancellationRequest.coordinationNotePlaceholder'); },
  get saveNote() { return staffText()('cancellationRequest.saveNote'); },
  get noteAdded() { return staffText()('cancellationRequest.noteAdded'); },
  get noteWentThrough() { return staffText()('cancellationRequest.noteWentThrough'); },
  /** The queue chip after the status chip (C16 `staffOrders.chip.cancelRequested`). */
  get chip() { return staffText()('chip.cancelRequested'); },
  /** Ticket 34's stale notice, shown for a refused or lost command that was not this user's. */
  get stale() { return staffText()('stale'); },
};

/** The DeliveryPerson card (C16 `delivery.*`; plan 8 and 10.4). */
export const deliveryRequestCopy = {
  get chip() { return deliveryText()('cancelRequested'); },
  get warning() { return deliveryText()('cancelRequestedWarning'); },
  /** The ordinary Out chip a card without a request keeps. */
  get outChip() { return deliveryText()('status.OUT_FOR_DELIVERY'); },
  get changed() { return deliveryText()('changed'); },
  get alreadyUpdated() { return deliveryText()('alreadyUpdated'); },
};

/** The customer and guest information line (C16 `orders.cancel.requested`), shown while a request is open. */
export function customerRequestLine(): string {
  return translator('orders')('cancel.requested');
}

/** The card's "{time} . {actor}" line for an instant and a username (plan 10.1: `formatDateTime`, a middle dot). */
export function byLine(at: string, actor: string): string {
  return `${formatDateTime(at)} · ${actor}`;
}

// ───────────────────────────────────────────── Synthetic data ─────────────────────────────────────────────

/** A synthetic request note with a distinctive phrase (never a real person's words). */
export function syntheticRequestNote(): string {
  return `Synthetic request ${randomBytes(4).toString('hex')}: the customer phoned to stop the parcel`;
}
/** A synthetic coordination note with a distinctive phrase. */
export function syntheticCoordinationNote(): string {
  return `Synthetic coordination ${randomBytes(4).toString('hex')}: told the delivery person to wait`;
}

// ───────────────────────────────────────────── API client ─────────────────────────────────────────────

const json = { 'Content-Type': 'application/json' };

/**
 * The two commands over a staff `session`; each call returns the raw response. `request` and `note` send the exact
 * bodies of plan 4.1; `raw` sends any body and content type, and `token: null` sends no Authorization header (e2e plan
 * 8.2: every 401 and 403 request carries a valid JSON body, so the answer proves the authorization order).
 */
export function cancellationRequestApi(session: ApiSession) {
  return {
    request: (order: Pick<FixtureOrder, 'orderId'>, version: number, reason: CancellationReason, note: string):
      Promise<APIResponse> => session.call('POST', cancellationRequestRoutes.request(order.orderId), {
      data: JSON.stringify(requestBody(version, reason, note)), headers: json,
    }),
    note: (order: Pick<FixtureOrder, 'orderId'>, version: number, note: string): Promise<APIResponse> =>
      session.call('POST', cancellationRequestRoutes.note(order.orderId), {
        data: JSON.stringify(noteBody(version, note)), headers: json,
      }),
    raw: (path: string, data: string, contentType = 'application/json', token?: string | null): Promise<APIResponse> =>
      session.call('POST', path, { data, headers: { 'Content-Type': contentType }, ...(token === undefined ? {} : { token }) }),
  };
}
export type CancellationRequestApi = ReturnType<typeof cancellationRequestApi>;

// ───────────────────────────────────────────── Database ─────────────────────────────────────────────

/** The one `cancellation_requests` row of an Order; the note is the stored (stripped) text. */
export type RequestRow = {
  reason: CancellationReason; note: string; orderVersion: number; actor: string | null; requestedAt: string;
  hasRequestId: boolean;
};
/** One `cancellation_request_notes` row, oldest first. */
export type NoteRow = { note: string; orderVersion: number; actor: string | null; notedAt: string; hasRequestId: boolean };
export type CancelRequestRows = { request: RequestRow | null; notes: NoteRow[] };

/** The request row and the note rows (oldest first, by `order_version`) of the Order with `trackingNumber`. */
export function cancelRequestRows(trackingNumber: string): CancelRequestRows {
  const schema = checkedTarget('cancelRequestRows');
  const order = orderIdSql(schema, checkedTrackingNumber('cancelRequestRows', trackingNumber));
  const instant = (column: string) => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
  const request = psql(`SELECT coalesce((SELECT json_build_object('reason', r.reason, 'note', r.note,`
    + ` 'orderVersion', r.order_version, 'actor', u.username, 'requestedAt', ${instant('r.requested_at')},`
    + ` 'hasRequestId', r.request_id IS NOT NULL) FROM ${schema}.cancellation_requests r`
    + ` LEFT JOIN ${schema}.users u ON u.id = r.actor_user_id WHERE r.order_id = ${order}), 'null'::json);`);
  const notes = psql(`SELECT coalesce(json_agg(json_build_object('note', n.note, 'orderVersion', n.order_version,`
    + ` 'actor', u.username, 'notedAt', ${instant('n.noted_at')}, 'hasRequestId', n.request_id IS NOT NULL)`
    + ` ORDER BY n.order_version), '[]'::json) FROM ${schema}.cancellation_request_notes n`
    + ` LEFT JOIN ${schema}.users u ON u.id = n.actor_user_id WHERE n.order_id = ${order};`);
  return { request: JSON.parse(request || 'null') as RequestRow | null, notes: JSON.parse(notes || '[]') as NoteRow[] };
}

/**
 * Everything a request or a note must leave unchanged (e2e plan section 4, R1): the accepted snapshot, the money, the
 * dispatched snapshot, the collections, the refund requests, the revisions, the status events, the assignments and the
 * outbox count. Only `orders.version` and the request and note rows may change, so they are not part of it.
 */
export function r1Fingerprint(trackingNumber: string): Record<string, unknown> {
  return {
    accepted: acceptedSnapshot([trackingNumber]),
    money: moneyFingerprint(trackingNumber),
    dispatched: dispatchedSnapshot(trackingNumber),
    collections: collectionRows(trackingNumber),
    refunds: refundRows(trackingNumber),
    revisions: revisionRows(trackingNumber),
    statusEvents: statusEvents(trackingNumber),
    assignments: assignmentRows(trackingNumber),
    outbox: notificationRowCounts(trackingNumber).outbox,
  };
}

// ───────────────────────────────────────────── Builder ─────────────────────────────────────────────

/** An Order a builder left with an open request: the version after the request, the reason and the stored note. */
export type RequestedOrder = FixtureOrder & { version: number; reason: CancellationReason; note: string };

/**
 * Records a request on `order` through the API as `staff` and asserts the end state as a positive control: `200`, a
 * staff detail whose `cancellationRequest` is open with the stripped note at `version + 1`, one request row (with the
 * actor and a request id), no note row, and the status, the R1 fingerprint unchanged. `extra` carries what the detail
 * must also show (a review state, a revision, a payment).
 */
export async function requestedOrder(staff: ApiSession, order: FixtureOrder, reason: CancellationReason = 'CUSTOMER_REQUEST',
  note: string = syntheticRequestNote(), extra: Omit<DetailExpectation, 'id' | 'version' | 'cancellationRequest'> = {}):
  Promise<RequestedOrder> {
  const before = orderVersion(order.trackingNumber);
  const fingerprint = r1Fingerprint(order.trackingNumber);
  const status = storedOrderOf(order.trackingNumber).status;
  const answer = await cancellationRequestApi(staff).request(order, before, reason, note);
  const detail = await expectStaffDetailResponse(answer, storedOrderOf(order.trackingNumber),
    { ...extra, id: order.orderId, version: before + 1, cancellationRequest: { reason, note, notes: [] } });
  expect(detail.status, 'the request does not move the status').toBe(status);
  expect(orderVersion(order.trackingNumber), 'the version moved by one').toBe(before + 1);
  const rows = cancelRequestRows(order.trackingNumber);
  expect(rows.request?.reason === reason && rows.request.note === note.trim(), 'one request row with the stripped note')
    .toBe(true);
  expect(rows.request?.hasRequestId && rows.request.actor !== null && rows.request.orderVersion === before + 1,
    'the row names the actor, the request id and the version').toBe(true);
  expect(rows.notes, 'no note row yet').toEqual([]);
  expect(r1Fingerprint(order.trackingNumber), 'the request changed nothing else').toEqual(fingerprint);
  return { ...order, version: before + 1, reason, note: note.trim() };
}

/**
 * Adds a coordination note to the open request of `order` through the API as `staff` and asserts the end state: `200`,
 * the detail lists `previous` and then the note (oldest first), `version + 1`, one more note row, R1 unchanged.
 */
export async function notedOrder(staff: ApiSession, order: RequestedOrder, previous: string[] = [],
  note: string = syntheticCoordinationNote(), extra: Omit<DetailExpectation, 'id' | 'version' | 'cancellationRequest'> = {}):
  Promise<RequestedOrder & { notes: string[] }> {
  const before = orderVersion(order.trackingNumber);
  const fingerprint = r1Fingerprint(order.trackingNumber);
  const answer = await cancellationRequestApi(staff).note(order, before, note);
  const notes = [...previous, note];
  await expectStaffDetailResponse(answer, storedOrderOf(order.trackingNumber), { ...extra, id: order.orderId,
    version: before + 1, cancellationRequest: { reason: order.reason, note: order.note, notes } });
  expect(orderVersion(order.trackingNumber), 'the version moved by one').toBe(before + 1);
  const rows = cancelRequestRows(order.trackingNumber);
  expect(rows.notes.map((row) => row.note), 'the note rows').toEqual(notes.map((text) => text.trim()));
  expect(rows.notes.at(-1)?.hasRequestId && rows.notes.at(-1)?.orderVersion === before + 1,
    'the newest note row names a request id and the version').toBe(true);
  expect(r1Fingerprint(order.trackingNumber), 'the note changed nothing else').toEqual(fingerprint);
  return { ...order, version: before + 1, notes };
}

// ───────────────────────────────────────────── Contract fixture ─────────────────────────────────────────────

/** The C1 examples of `tests/fixtures/cancellationRequestContract.json`, read once. */
export type CancellationFixture = {
  staffDetailOpen: StaffOrderDetail; staffDetailDelivered: StaffOrderDetail; staffDetailReturned: StaffOrderDetail;
  queueItemOpen: Record<string, unknown>; queueItemClosed: Record<string, unknown>;
  deliveryItemRequested: Record<string, unknown>; deliveryItemPlain: Record<string, unknown>;
  deliveredAnswer: Record<string, unknown>; failedAnswer: Record<string, unknown>;
  customerDetailRequested: Record<string, unknown>;
  commandBodies: { request: Record<string, unknown>; note: Record<string, unknown>; returned: Record<string, unknown> };
};
let cachedFixture: CancellationFixture | undefined;
export function cancellationFixture(): CancellationFixture {
  cachedFixture ??= JSON.parse(readFileSync(path.join(import.meta.dirname, '../fixtures/cancellationRequestContract.json'),
    'utf8')) as CancellationFixture;
  return cachedFixture;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Asserts that `actual` has the shape of the C1 `example`: the same keys in the same order at every object, the same
 * primitive type at every leaf (a `null` on either side matches any leaf, because the examples show one state) and, for
 * a non-empty example array, every element in the shape of the example's first element. Returns the differences as
 * paths (never values); `[]` when the shapes agree. Pure.
 */
export function shapeDifferences(actual: unknown, example: unknown, at = '$'): string[] {
  if (example === null || actual === null) return [];
  if (Array.isArray(example)) {
    if (!Array.isArray(actual)) return [`${at} is not an array`];
    return example.length === 0 ? [] : actual.flatMap((entry, index) => shapeDifferences(entry, example[0], `${at}[${index}]`));
  }
  if (isObject(example)) {
    if (!isObject(actual)) return [`${at} is not an object`];
    const [keys, exampleKeys] = [Object.keys(actual), Object.keys(example)];
    if (JSON.stringify(keys) !== JSON.stringify(exampleKeys)) return [`${at} keys or key order differ`];
    return exampleKeys.flatMap((key) => shapeDifferences(actual[key], example[key], `${at}.${key}`));
  }
  return typeof actual === typeof example ? [] : [`${at} has another type`];
}

/** Asserts that `body` has the shape of fixture example `name` (C1): exact keys, order and types, no value compared. */
export function expectFixtureShape(body: unknown, name: Exclude<keyof CancellationFixture, 'commandBodies'>): void {
  expect(shapeDifferences(body, cancellationFixture()[name]), `the answer has the shape of the ${name} example`).toEqual([]);
}

/**
 * Opens (or reloads) the staff detail of `order` once the network is idle (never a bare `goto`), through
 * `openStaffDetail`: the answer is awaited around the navigation and checked against the database, including the open
 * Cancellation Request when `cancellationRequest` is given. The one helper every Ticket 43 spec uses.
 */
export async function openRequestDetail(page: Page, order: { orderId: string; trackingNumber: string },
  cancellationRequest?: DetailExpectation['cancellationRequest']): Promise<StaffOrderDetail> {
  await page.waitForLoadState('networkidle');
  return openStaffDetail(page, order.orderId, storedOrderOf(order.trackingNumber),
    { version: orderVersion(order.trackingNumber), ...(cancellationRequest ? { cancellationRequest } : {}) });
}

/**
 * Keys the customer, guest and delivery answers never hold for a request (D9, D11): checked at any depth. `requestId` is
 * left out because every bounded error body carries it (`{code, message, requestId}`); `note` is left out because a
 * delivery `previousAttempt.note` is legitimate (the value scans cover notes).
 */
export const forbiddenRequestKeys = ['cancellationRequest', 'reason', 'notes', 'actor', 'outcome'];

/**
 * The forbidden request keys at any depth of the JSON `text`; `[]` for an empty answer. Any other text that is not JSON
 * throws, so a scan never passes without looking. Pure.
 */
export function requestKeysIn(text: string): string[] {
  const found = new Set<string>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (isObject(value)) {
      for (const [key, inner] of Object.entries(value)) {
        if (forbiddenRequestKeys.includes(key)) found.add(key);
        walk(inner);
      }
    }
  };
  if (text !== '') {
    let answer: unknown;
    // A fresh message: the parser's own quotes the answer, which may hold private data.
    try { answer = JSON.parse(text); } catch { throw new Error('requestKeysIn: the answer is not JSON'); }
    walk(answer);
  }
  return [...found].sort();
}

// ───────────────────────────────────────────── Requests ─────────────────────────────────────────────

const requestPath = /^\/api\/staff\/orders\/[^/]+\/cancellation-request$/;
const notePath = /^\/api\/staff\/orders\/[^/]+\/cancellation-request\/notes$/;

/** `POST /api/staff/orders/{id}/cancellation-request` on the API origin. */
export const isCancelRequestRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && requestPath.test(url.pathname);
/** `POST /api/staff/orders/{id}/cancellation-request/notes` on the API origin. */
export const isCoordinationNoteRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && notePath.test(url.pathname);

/** The next answered (not `401`) request response of the page; start it before pressing **Save request**. */
export function cancelRequestResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isCancelRequestRequest);
}
/** The next answered (not `401`) coordination-note response of the page; start it before pressing **Save note**. */
export function coordinationNoteResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isCoordinationNoteRequest);
}

type Recorded = { calls: { method: string; path: string; query: string }[] };
function countCalls(recorded: Recorded, match: RequestMatch): number {
  return recorded.calls.filter((call) => match(new URL(`${call.path}${call.query}`, apiUrl), call.method)).length;
}
/** How many request commands a `recordPage` record holds (each call is rebuilt on `apiUrl` before matching). */
export function countRequestCalls(recorded: Recorded): number {
  return countCalls(recorded, isCancelRequestRequest);
}
/** How many coordination-note commands a `recordPage` record holds. */
export function countNoteCalls(recorded: Recorded): number {
  return countCalls(recorded, isCoordinationNoteRequest);
}

// ───────────────────────────────────────────── Pages ─────────────────────────────────────────────

/** The polite status messages of `scope` (`role="status"` or `aria-live="polite"`), never an alert. */
function politeStatus(scope: Locator): Locator {
  return scope.locator('[role="status"], [aria-live="polite"]');
}
/** Any notice of `scope`: a polite status or an alert. */
function anyNotice(scope: Locator): Locator {
  return scope.locator('[role="status"], [aria-live="polite"], [role="alert"]');
}
/** A page button by its exact accessible name, never the same-named button inside a dialog. */
function pageButton(main: Locator, name: string): Locator {
  return main.getByRole('button', { name, exact: true })
    .and(main.locator('xpath=.//*[not(ancestor-or-self::dialog) and not(ancestor-or-self::*[@role="dialog"])]'));
}

/**
 * The staff detail's request parts (plan 10.1), extending `staffOutcomeUi` (so **Record return**, **Arrange retry**, the
 * History and the Delivery person card stay Ticket 40 and 41's): **Record cancellation request** and its dialog (the
 * "Who asked?" radio group, the request note and counter, **Save request**, **Back**), the notices, and the card
 * "Cancellation request" with its reason, note, time and actor, the "Coordination" notes, the open hint, the outcome
 * line and **Add coordination note** with its dialog.
 */
export function requestUi(page: Page) {
  const detail = staffOutcomeUi(page);
  const main = detail.main;
  const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: requestCopy.title, exact: true }) });
  const group = dialog.getByRole('radiogroup', { name: requestCopy.reasonLegend })
    .or(dialog.getByRole('group', { name: requestCopy.reasonLegend }));
  const noteDialog = page.getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: requestCopy.noteTitle, exact: true }) });
  const cardHeading = main.getByRole('heading', { name: requestCopy.cardTitle, exact: true });
  const card = cardHeading.locator('xpath=ancestor::*[self::section or self::article or self::aside'
    + ' or contains(@class,"card") or contains(@class,"alert")][1]');
  const notes = card.getByRole('listitem');
  return {
    ...detail,
    /** **Record cancellation request** on the page (never the dialog's title). */
    recordRequest: pageButton(main, requestCopy.button),
    requestDialog: dialog,
    requestHeading: dialog.getByRole('heading', { name: requestCopy.title, exact: true }),
    intro: dialog.getByText(exactly(requestCopy.intro)),
    reasonGroup: group,
    reasons: dialog.getByRole('radio'),
    reason: (reason: CancellationReason) => dialog.getByRole('radio', { name: requestCopy.reason(reason), exact: true }),
    note: dialog.getByRole('textbox', { name: requestCopy.noteLabel }),
    counter: (count: number) => dialog.getByText(exactly(requestCopy.noteCount(count))),
    noteProblem: (problem: 'required' | 'tooLong' | 'control') => dialog.getByText(exactly(requestCopy.noteProblem(problem))),
    save: dialog.getByRole('button', { name: requestCopy.save, exact: true }),
    back: dialog.getByRole('button', { name: requestCopy.back, exact: true }),
    checkInput: dialog.getByText(exactly(requestCopy.checkInput)),
    /** "Cancellation request recorded." in a polite status region. */
    recorded: politeStatus(main).filter({ hasText: exactly(requestCopy.recorded) }),
    requestWentThrough: anyNotice(main).filter({ hasText: exactly(requestCopy.wentThrough) }),
    noteAdded: politeStatus(main).filter({ hasText: exactly(requestCopy.noteAdded) }),
    noteWentThrough: anyNotice(main).filter({ hasText: exactly(requestCopy.noteWentThrough) }),
    staleNotice: anyNotice(main).filter({ hasText: exactly(requestCopy.stale) }),
    // The card.
    cardHeading,
    card,
    cardReason: (reason: CancellationReason) => card.getByText(exactly(requestCopy.reason(reason))),
    cardText: (text: string) => card.getByText(exactly(text)),
    cardBy: (at: string, actor: string) => card.getByText(exactly(byLine(at, actor))),
    coordinationHeading: card.getByText(exactly(requestCopy.coordinationTitle)),
    /** The notes listed under "Coordination" (list items of the card), oldest first. */
    notes,
    openHint: card.getByText(exactly(requestCopy.open)),
    openFailedHint: card.getByText(exactly(requestCopy.openFailed)),
    outcomeLine: (outcome: 'DELIVERED' | 'RETURNED') => card.getByText(exactly(requestCopy.outcome(outcome))),
    /** **Add coordination note** inside the card (never the dialog's). */
    addNote: pageButton(main, requestCopy.addNote),
    noteDialog,
    noteHeading: noteDialog.getByRole('heading', { name: requestCopy.noteTitle, exact: true }),
    coordinationNote: noteDialog.getByRole('textbox', { name: requestCopy.coordinationNoteLabel }),
    coordinationCounter: (count: number) => noteDialog.getByText(exactly(requestCopy.noteCount(count))),
    coordinationProblem: (problem: 'required' | 'tooLong' | 'control') =>
      noteDialog.getByText(exactly(requestCopy.noteProblem(problem))),
    saveNote: noteDialog.getByRole('button', { name: requestCopy.saveNote, exact: true }),
    noteBack: noteDialog.getByRole('button', { name: requestCopy.back, exact: true }),
  };
}
export type RequestUi = ReturnType<typeof requestUi>;

/**
 * Opens the request dialog of the open staff detail, picks `reason`, fills `note`, and presses **Save request**. Returns
 * the request answer the page received (not `401`), unchecked. `hold` runs after the dialog is ready (a race with another
 * browser).
 */
export async function recordRequestInPage(page: Page, reason: CancellationReason, note: string,
  hold?: () => Promise<void>): Promise<Response> {
  const ui = requestUi(page);
  await ui.recordRequest.click();
  await expect(ui.requestHeading).toBeVisible();
  await ui.reason(reason).check();
  await ui.note.fill(note);
  await expect(ui.save).toBeEnabled();
  if (hold) await hold();
  const answered = cancelRequestResponseWhere(page);
  await ui.save.click();
  return answered;
}

/**
 * Presses **Add coordination note** in the open card, fills `note` and presses **Save note**. Returns the note answer
 * the page received (not `401`), unchecked.
 */
export async function addNoteInPage(page: Page, note: string, hold?: () => Promise<void>): Promise<Response> {
  const ui = requestUi(page);
  await ui.addNote.click();
  await expect(ui.noteHeading).toBeVisible();
  await ui.coordinationNote.fill(note);
  await expect(ui.saveNote).toBeEnabled();
  if (hold) await hold();
  const answered = coordinationNoteResponseWhere(page);
  await ui.saveNote.click();
  return answered;
}

/** The queue row's chip: "Cancel requested" in the row of `trackingNumber` (UI-QUEUE, plan 10.2). */
export function queueRequestChip(page: Page, trackingNumber: string): Locator {
  return queueUi(page).row(trackingNumber).locator('.chip').filter({ hasText: exactly(requestCopy.chip) });
}

/**
 * The DeliveryPerson card's request parts (plan 10.4, D11): the chip "Cancel requested" in place of the ordinary
 * "Out for delivery" chip, the reason-neutral warning, and **Delivered** as a secondary button. Extends `outcomeUi`.
 */
export function requestCardUi(page: Page) {
  const outcome = outcomeUi(page);
  const delivery = deliveryUi(page);
  return {
    ...outcome,
    requestChip: (trackingNumber: string) => delivery.cardChip(trackingNumber).filter({ hasText: exactly(deliveryRequestCopy.chip) }),
    outChip: (trackingNumber: string) => delivery.cardChip(trackingNumber).filter({ hasText: exactly(deliveryRequestCopy.outChip) }),
    warning: (trackingNumber: string) => delivery.card(trackingNumber).getByText(deliveryRequestCopy.warning),
    /** The card's **Delivered** button carries the secondary style while a request is open, the primary one otherwise. */
    expectDeliveredStyle: async (trackingNumber: string, secondary: boolean): Promise<void> => {
      const button = outcome.deliveredButton(trackingNumber);
      await expect(button, 'the Delivered button style').toHaveClass(secondary ? /btn-secondary/ : /btn-primary/);
    },
  };
}
export type RequestCardUi = ReturnType<typeof requestCardUi>;

/**
 * The customer and guest Order page while a request is open (plan 10.3): the information line once, no Cancel button, no
 * support line and no note. After the outcome (`shown` false) the line is gone as well.
 */
export async function expectRequestLine(page: Page, shown: boolean): Promise<void> {
  const main = page.getByRole('main');
  await expect(main.getByText(exactly(customerRequestLine())), 'the request information line')
    .toHaveCount(shown ? 1 : 0);
  await expectCancelState(page, shown ? 'REQUESTED' : 'NONE');
  await expect(cancelUi(page).support, 'the support line is replaced').toHaveCount(0);
}
