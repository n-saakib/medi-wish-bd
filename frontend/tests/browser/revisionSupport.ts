import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type APIResponse, type Locator, type Page, type Response } from '@playwright/test';
import { createTranslator } from 'next-intl';
import { formatDateTime, type RequestMatch } from './accountRecoverySupport';
import type { ApiSession } from './apiSession';
import { createCategory, token, type ApiActor, type Product } from './catalogSupport';
import { seedCartProduct, type QuoteRequestLine } from './cartSupport';
import {
  orderIdOf, placeAccountOrderThroughApi, placeGuestOrderThroughApi, syntheticRecipient, type Recipient,
} from './checkoutSupport';
import { discountApi, discountDraft, type Discount } from './discountSupport';
import { answeredWhere } from './dispatchSupport';
import {
  approveResponseWhere, reviewLines, reviewUi, type FixtureOrder, type ReviewProducts,
} from './manualReviewSupport';
import { detailUi, revisedFigures, type RevisedFigures } from './orderHistorySupport';
import { word } from './searchSupport';
import {
  checkedTrackingNumber, expectStaffDetailResponse, expectStaffError, expectStaffJson, orderIdSql, orderVersion,
  staffDetailUi, staffOrdersApi, storedOrderOf, type DetailExpectation, type ReviewState, type StaffOrderDetail,
} from './staffOrdersSupport';
import type { Customer } from './support';
import { apiUrl, checkedTarget, psql } from './testApi';

// Ticket 39: record support-agreed Product removals and quantity reductions. Test-owned contract of implementation plan
// section 4 (route, body, keys), the copy of C17 read from `messages/en.json`, the totals oracle, an API client,
// fixtures and builders (e2e plan section 4), SQL readers, request matchers and the page objects of the staff dialog,
// the contents card and the customer and guest views (e2e plan section 5). Not a spec.
//
// Privacy: assertion messages name the step or the key, never a value. Agreement notes, product names and Tracking
// Numbers are synthetic and stay out of messages.

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

/** The revision command (plan 4.1): Moderator and Admin, body `{version, changes: [{line, quantity}], note}`. */
export const revisionRoutes = {
  revise: (orderId: string) => `/api/staff/orders/${orderId}/revise`,
} as const;

/** The note rule (D10, as Ticket 41's note): 1-500 UTF-16 units after strip. */
export const noteMaxLength = 500;
/** One request carries 1-50 changes, each for a different Order line (plan 4.5). */
export const maxChangesPerRequest = 50;
/** An Order holds at most 20 revisions (D12), so `revision` runs from 1 to 21. */
export const revisionLimit = 20;

/** One requested change: the Order's `line` number (1..50) and its new `quantity` (0..98, below the current one). */
export type RevisionChange = { line: number; quantity: number };

/** The totals oracle of plan 3 (D5): `revisedFigures` over the accepted snapshot, re-exported under the plan's name. */
export function expectedRevisedTotals(stored: Parameters<typeof revisedFigures>[0], quantities: number[]): RevisedFigures {
  return revisedFigures(stored, quantities);
}

/** The `revised` expectation of `expectStaffOrderDetail` for an Order revised `revisions` times, now at `quantities`. */
export type RevisionState = { revisions: number; quantities: number[] };

// ───────────────────────────────────────────── Copy ─────────────────────────────────────────────

const englishMessages = JSON.parse(readFileSync(path.join(import.meta.dirname, '../../messages/en.json'), 'utf8')) as
  Record<string, unknown>;
type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * next-intl's translator over one namespace of `messages/en.json`: the pages' own copy. A missing key throws, so a spec
 * fails at its first copy read until the implementation adds the key.
 */
function translator(namespace: string): Translate {
  return createTranslator({
    locale: 'en', messages: englishMessages as never, namespace: namespace as never,
    onError: (error) => { throw error; },
  }) as unknown as Translate;
}

/**
 * The `messages/en.json` keys these helpers read: implementation plan C17 (T3 copy contract). The plan pins the key
 * names, not the argument names; these helpers assume the arguments of `sampleValues`, so a renamed argument shows up
 * in U-T1 as a missing key and nowhere else.
 */
export const revisionCopyKeys = {
  staffOrders: [
    'revise.button', 'revise.title', 'revise.intro', 'revise.product', 'revise.now', 'revise.newQuantity',
    'revise.newQuantityLabel', 'revise.noteLabel', 'revise.notePlaceholder', 'revise.noteCount',
    'revise.noteInvalid.required', 'revise.noteInvalid.tooLong', 'revise.noteInvalid.control', 'revise.quantityInvalid',
    'revise.newTotal', 'revise.reviewAgain', 'revise.removeAll', 'revise.save', 'revise.keep', 'revise.close',
    'revise.revised', 'revise.wentThrough', 'revise.checkInput', 'contents.current', 'contents.original',
    'contents.originalValue', 'contents.deliveryFeeFixed', 'contents.currentTotal', 'contents.removed', 'contents.change',
    'historyEntry.revision', 'historyEntry.agreement', 'historyEntry.reducedChange', 'historyEntry.removedChange',
    'historyEntry.changeSeparator', 'stale', 'history', 'historyEntry.CANCELLED_NOTE',
    'historyEntry.CANCELLED_BY_CUSTOMER',
  ],
  manualReview: ['approveContents'],
  orders: ['lines.removed', 'lines.reduced', 'originally', 'totalToPay'],
  customerMessages: ['events.ORDER_REVISED'],
  delivery: ['changed', 'notReady'],
} as const;

/** Values for the keys that take arguments, so `missingCopyKeys` can format every key. */
const sampleValues: Record<string, Record<string, string | number>> = {
  'revise.newQuantityLabel': { product: 'x' },
  'revise.noteCount': { count: 0 },
  'revise.newTotal': { total: 'x', was: 'x' },
  'revise.save': { revision: 2 },
  'contents.current': { revision: 2 },
  'contents.change': { from: 3, to: 2 },
  'historyEntry.revision': { revision: 2, changes: 'x', time: 'x', actor: 'x' },
  'historyEntry.agreement': { note: 'x' },
  'historyEntry.reducedChange': { name: 'x', change: 'x' },
  'historyEntry.removedChange': { name: 'x' },
  'historyEntry.CANCELLED_NOTE': { time: 'x', actor: 'x', note: 'x' },
  'historyEntry.CANCELLED_BY_CUSTOMER': { time: 'x' },
  approveContents: { revision: 2 },
  'lines.reduced': { original: 3 },
  originally: { total: 'x' },
};

/** The keys of `revisionCopyKeys` that `messages/en.json` lacks, as `namespace.key` (U-T1). */
export function missingCopyKeys(): string[] {
  const missing: string[] = [];
  for (const [namespace, keys] of Object.entries(revisionCopyKeys)) {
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
const ordersText = () => translator('orders');

/** The staff dialog, notices and button (C17 `staffOrders.revise.*`). Read lazily, so importing never needs the keys. */
export const reviseCopy = {
  get button() { return staffText()('revise.button'); },
  get title() { return staffText()('revise.title'); },
  get intro() { return staffText()('revise.intro'); },
  get product() { return staffText()('revise.product'); },
  get now() { return staffText()('revise.now'); },
  get newQuantity() { return staffText()('revise.newQuantity'); },
  newQuantityLabel: (product: string) => staffText()('revise.newQuantityLabel', { product }),
  get noteLabel() { return staffText()('revise.noteLabel'); },
  get notePlaceholder() { return staffText()('revise.notePlaceholder'); },
  noteCount: (count: number) => staffText()('revise.noteCount', { count }),
  /** The inline note error for a `noteProblem` result (shown before anything is sent). */
  noteProblem: (problem: 'required' | 'tooLong' | 'control') => staffText()(`revise.noteInvalid.${problem}`),
  get quantityInvalid() { return staffText()('revise.quantityInvalid'); },
  newTotal: (total: string, was: string) => staffText()('revise.newTotal', { total, was }),
  get reviewAgain() { return staffText()('revise.reviewAgain'); },
  get removeAll() { return staffText()('revise.removeAll'); },
  /** The save button's name: "Save revision v{revision}" for the revision the save would create. */
  save: (revision: number) => staffText()('revise.save', { revision }),
  get keep() { return staffText()('revise.keep'); },
  get close() { return staffText()('revise.close'); },
  get revised() { return staffText()('revise.revised'); },
  get wentThrough() { return staffText()('revise.wentThrough'); },
  get checkInput() { return staffText()('revise.checkInput'); },
  /** Ticket 34's stale notice, shown for a refused or lost revision that was not this user's. */
  get stale() { return staffText()('stale'); },
};

/** The contents card of a revised Order (C17 `staffOrders.contents.*`). */
export const contentsCopy = {
  current: (revision: number) => staffText()('contents.current', { revision }),
  get original() { return staffText()('contents.original'); },
  get originalValue() { return staffText()('contents.originalValue'); },
  get deliveryFeeFixed() { return staffText()('contents.deliveryFeeFixed'); },
  get currentTotal() { return staffText()('contents.currentTotal'); },
  get removed() { return staffText()('contents.removed'); },
  change: (from: number, to: number) => staffText()('contents.change', { from, to }),
};

/** The History lines of a revision and of the agreement note (C17 `staffOrders.historyEntry.*`). */
export const revisionHistoryCopy = {
  revision: (revision: number, changes: string, time: string, actor: string) =>
    staffText()('historyEntry.revision', { revision, changes, time, actor }),
  agreement: (note: string) => staffText()('historyEntry.agreement', { note }),
  /** Ticket 38's staff cancellation line, shown when a revised Order is then cancelled. */
  cancelledWithNote: (time: string, actor: string, note: string) =>
    staffText()('historyEntry.CANCELLED_NOTE', { time, actor, note }),
  cancelledByCustomer: (time: string) => staffText()('historyEntry.CANCELLED_BY_CUSTOMER', { time }),
};

/** The Manual review card's Approve button once the Order was revised (D20): "Approve contents v{revision}". */
export function approveContentsLabel(revision: number): string {
  return translator('manualReview')('approveContents', { revision });
}

/** The customer and guest views' markers (C17 `orders.*`, plan 10.2). */
export const customerRevisionCopy = {
  get removed() { return ordersText()('lines.removed'); },
  reduced: (original: number) => ordersText()('lines.reduced', { original }),
  originally: (total: string) => ordersText()('originally', { total }),
  get totalToPay() { return ordersText()('totalToPay'); },
};

/** The Ticket 52 label of the new event type. */
export function revisedEventLabel(): string {
  return translator('customerMessages')('events.ORDER_REVISED');
}

/** Ticket 41's delivery-card copy this ticket's cases read: the changed notice and the not-ready line (plan 10.3). */
export const deliveryRevisionCopy = {
  get changed() { return translator('delivery')('changed'); },
  get notReady() { return translator('delivery')('notReady'); },
};

/** No refund wording anywhere a customer or Moderator looks (COD, release 1: nothing was collected before dispatch). */
export const refundWording = /refund/i;

// ───────────────────────────────────────────── Text helpers ─────────────────────────────────────────────

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
/** `text` as a whole-string regular expression (surrounding white space tolerated). */
export function exactly(text: string): RegExp {
  return new RegExp(`^\\s*${escaped(text)}\\s*$`);
}
/** `pattern` without its whole-string anchors: it matches the text anywhere in a longer text. */
function unanchored(pattern: RegExp): RegExp {
  return new RegExp(pattern.source.replace(/^\^\\s\*/, '').replace(/\\s\*\$$/, ''));
}
/** The money display of the staff and customer pages: the taka sign, an optional space, thousands separators. */
export function takaPattern(amount: string): string {
  const [whole, fraction] = amount.split('.');
  return `৳\\s?${escaped(whole.replace(/\B(?=(\d{3})+(?!\d))/g, ','))}\\.${fraction}`;
}
/** The amount in `text` as the page prints it ("৳ 1,234.50" or "৳1,234.50"). */
export function takaRegExp(amount: string): RegExp {
  return new RegExp(takaPattern(amount));
}

/**
 * A regular expression for a message `template` whose arguments were replaced by `markers` (one private character
 * each): the fixed text matches literally, each marker matches `fills[marker]` (default: any text). Pure.
 */
function templatePattern(template: string, fills: Record<string, string> = {}): RegExp {
  const parts = template.split(/([\u0001-\u0008])/);
  return new RegExp(`^\\s*${parts.map((part) => /^[\u0001-\u0008]$/.test(part) ? (fills[part] ?? '.+') : escaped(part))
    .join('')}\\s*$`);
}
const marks = ['\u0001', '\u0002', '\u0003', '\u0004'] as const;

/** The pattern of the staff dialog's new-total line for `total` (was `was`), whatever spacing the taka sign gets. */
export function newTotalPattern(total: string, was: string): RegExp {
  return templatePattern(staffText()('revise.newTotal', { total: marks[0], was: marks[1] }),
    { [marks[0]]: takaPattern(total), [marks[1]]: takaPattern(was) });
}
/** The pattern of the customer's "Originally ..." line for `total`. */
export function originallyPattern(total: string): RegExp {
  return templatePattern(ordersText()('originally', { total: marks[0] }), { [marks[0]]: takaPattern(total) });
}
/** The pattern of any save button name: "Save revision v{n}". */
export function savePattern(): RegExp {
  return templatePattern(staffText()('revise.save', { revision: marks[0] }), { [marks[0]]: '\\d+' });
}

// ───────────────────────────────────────────── Synthetic data ─────────────────────────────────────────────

/** A synthetic agreement note with a distinctive phrase (never a real person's words). */
export function syntheticAgreementNote(): string {
  return `Synthetic agreement ${Math.random().toString(36).slice(2, 10)}: customer agreed to fewer items`;
}

/** The three Products of the e2e plan's section 4 seeder, in one fresh Category. */
export type RevisionProducts = {
  categoryId: string; pack: Product; flagged: Product; plain: Product; packDiscount: Discount;
};

/**
 * A fresh Category with `pack` (unflagged, "Strip of 10 tablets", price 30.00 under an active Admin 10% Discount, so
 * the accepted unit price is 27.00 and the unit saving 3.00), `flagged` (`requireValidation`, "Box of 20 capsules",
 * 26.00) and `plain` (unflagged, no Discount, 19.00). Every price is under 100, so no message adds a thousands
 * separator to a line; each call makes its own Category, so two cases never share a Product.
 */
export async function seedRevisionProducts(admin: ApiActor, label = 'Revision'): Promise<RevisionProducts> {
  const category = await createCategory(admin, `${label} ${token()}`);
  const pack = await seedCartProduct(admin, category.id, `${word()} pack`, '30.00', null,
    { requireValidation: false, saleUnit: 'Strip of 10 tablets' });
  const packDiscount = await discountApi(admin).create(discountDraft('PRODUCT', pack.id, { kind: 'PERCENTAGE', value: '10' }));
  const flagged = await seedCartProduct(admin, category.id, `${word()} flagged`, '26.00', null,
    { requireValidation: true, saleUnit: 'Box of 20 capsules' });
  const plain = await seedCartProduct(admin, category.id, `${word()} plain`, '19.00', null, { requireValidation: false });
  return { categoryId: category.id, pack, flagged, plain, packDiscount };
}

/** The placement lines of the three fixture Orders (e2e plan section 4). Pure. */
export type RevisionKind = 'threePack' | 'twoPackOnePlain' | 'flaggedTwoPackTwo' | 'plainThree';
export function revisionLines(kind: RevisionKind, products: RevisionProducts): QuoteRequestLine[] {
  const pack = (quantity: number) => ({ productId: products.pack.id, quantity });
  const plain = (quantity: number) => ({ productId: products.plain.id, quantity });
  const flagged = (quantity: number) => ({ productId: products.flagged.id, quantity });
  switch (kind) {
    case 'threePack': return [pack(3), plain(1)];
    case 'twoPackOnePlain': return [pack(2), plain(1)];
    case 'flaggedTwoPackTwo': return [flagged(2), pack(2)];
    case 'plainThree': return [plain(3)];
  }
}
/** The line numbers (1-based, placement order) of each kind's Products. */
export const lineOf = { first: 1, second: 2 } as const;

/** An account fixture Order of `kind` for `customer` through the real placement API. */
export async function accountRevisionOrder(http: Parameters<typeof placeAccountOrderThroughApi>[0], customer: Customer,
  kind: RevisionKind, products: RevisionProducts, recipient: Recipient = syntheticRecipient()): Promise<FixtureOrder> {
  const placed = await placeAccountOrderThroughApi(http, customer, revisionLines(kind, products), recipient);
  return {
    trackingNumber: placed.order.trackingNumber, orderId: orderIdOf(placed.order.trackingNumber),
    placedAt: placed.order.placedAt,
  };
}

/** `pack` x 3 and `plain` x 1 for `customer` (E2E-39-01, 11, 15 and the API cases). */
export function threePackOrder(http: Parameters<typeof placeAccountOrderThroughApi>[0], customer: Customer,
  products: RevisionProducts, recipient?: Recipient): Promise<FixtureOrder> {
  return accountRevisionOrder(http, customer, 'threePack', products, recipient);
}

/**
 * `plain` x 3 for `customer` from a plain Product that has no Discount (the Sanity fixture, e2e plan section 4): the
 * Products come from `seedReviewProducts`, so no Discount is seeded and the oracle is `unitPrice` x quantity.
 */
export async function plainThreeOrder(http: Parameters<typeof placeAccountOrderThroughApi>[0], customer: Customer,
  products: Pick<ReviewProducts, 'flagged' | 'plain'>, recipient: Recipient = syntheticRecipient()): Promise<FixtureOrder> {
  const placed = await placeAccountOrderThroughApi(http, customer, reviewLines('plain', products, 3), recipient);
  return {
    trackingNumber: placed.order.trackingNumber, orderId: orderIdOf(placed.order.trackingNumber),
    placedAt: placed.order.placedAt,
  };
}

/** A guest fixture Order of `kind`; the password stays in test memory and is never printed. */
export async function guestRevisionOrder(playwright: Parameters<typeof placeGuestOrderThroughApi>[0], kind: RevisionKind,
  products: RevisionProducts, recipient: Recipient = syntheticRecipient()): Promise<FixtureOrder & { password: string }> {
  const placed = await placeGuestOrderThroughApi(playwright, revisionLines(kind, products), recipient);
  return { ...placed, orderId: orderIdOf(placed.trackingNumber) };
}

// ───────────────────────────────────────────── API client ─────────────────────────────────────────────

const json = { 'Content-Type': 'application/json' };

/** The body of a revision request, exactly as plan 4.1 words it. */
export function revisionBody(version: number, changes: RevisionChange[], note: string): Record<string, unknown> {
  return { version, changes, note };
}

/**
 * The revision command over a staff `session`; each call returns the raw response. `revise` sends the exact body of
 * plan 4.1; `raw` sends any body and content type, and `token: null` sends no Authorization header (e2e plan 8.2: every
 * 401 and 403 request carries a valid JSON body, so the answer proves the authorization order).
 */
export function revisionApi(session: ApiSession) {
  return {
    revise: (order: Pick<FixtureOrder, 'orderId'>, version: number, changes: RevisionChange[], note: string):
      Promise<APIResponse> => session.call('POST', revisionRoutes.revise(order.orderId), {
      data: JSON.stringify(revisionBody(version, changes, note)), headers: json,
    }),
    raw: (path: string, data: string, contentType = 'application/json', token?: string | null): Promise<APIResponse> =>
      session.call('POST', path, { data, headers: { 'Content-Type': contentType }, ...(token === undefined ? {} : { token }) }),
  };
}
export type RevisionApi = ReturnType<typeof revisionApi>;

// ───────────────────────────────────────────── Builders ─────────────────────────────────────────────

/** An Order a builder left revised: its stored `version`, the revision state and the last note. */
export type RevisedOrder = FixtureOrder & RevisionState & { version: number; note: string };

/** The starting state of an Order never revised: its placed quantities. */
export function placedState(trackingNumber: string): RevisionState {
  return { revisions: 0, quantities: storedOrderOf(trackingNumber).lines.map((line) => line.quantity) };
}

/**
 * Revises `order` through the API as `staff` and asserts the end state as a positive control (e2e plan section 4): the
 * answer is the staff detail of the stored Order at the new quantities (exact totals, a chain of `revisions` ending
 * in this one), `orders.version` moved by one, `orders.revision_number` is one more, and one revision record names the
 * changed lines. `targets` maps a line number to its new quantity; `from` is the state before (default: as placed).
 * Pass `review` when the revision changes the review state (a material change sets `PENDING`).
 */
export async function revisedOrder(staff: ApiSession, order: FixtureOrder, targets: Record<number, number>,
  options: { from?: RevisionState; note?: string; review?: ReviewState } = {}): Promise<RevisedOrder> {
  const stored = storedOrderOf(order.trackingNumber);
  const from = options.from ?? placedState(order.trackingNumber);
  const note = options.note ?? syntheticAgreementNote();
  const quantities = [...from.quantities];
  const changes: RevisionChange[] = [];
  for (const [line, quantity] of Object.entries(targets)) {
    const index = stored.lines.findIndex((candidate) => candidate.lineNumber === Number(line));
    expect(index >= 0, 'the target names a line of the Order').toBe(true);
    quantities[index] = quantity;
    changes.push({ line: Number(line), quantity });
  }
  changes.sort((a, b) => a.line - b.line);
  const before = orderVersion(order.trackingNumber);
  const expectation: DetailExpectation = { id: order.orderId, ...(options.review === undefined ? {} : { review: options.review }) };
  const opened = await expectStaffDetailResponse(await staffOrdersApi(staff).detail(order.orderId), stored,
    { ...expectation, version: before, revised: from });
  const answer = await revisionApi(staff).revise(order, opened.version, changes, note);
  const detail = await expectStaffDetailResponse(answer, stored, {
    ...expectation, version: before + 1, revised: { revisions: from.revisions + 1, quantities },
  });
  expect(detail.revision, 'the revision moved by one').toBe(from.revisions + 2);
  expect(detail.revisions.at(-1)?.note === note.trim(), 'the revision carries the stripped note').toBe(true);
  expect(orderVersion(order.trackingNumber), 'the version moved by one').toBe(before + 1);
  expect(storedRevisionNumber(order.trackingNumber), 'orders.revision_number moved by one').toBe(from.revisions + 2);
  const rows = revisionRows(order.trackingNumber);
  expect(rows.length, 'one revision record per revision').toBe(from.revisions + 1);
  expect(rows.at(-1)!.lines.filter((line) => line.quantity < line.previousQuantity).length,
    'the record names the changed lines').toBe(changes.length);
  return { ...order, revisions: from.revisions + 1, quantities, version: before + 1, note: note.trim() };
}

// ───────────────────────────────────────────── Database ─────────────────────────────────────────────

/** One `order_revision_lines` row of a revision record. */
export type RevisionLineRow = { line: number; previousQuantity: number; quantity: number; lineTotal: string };
/** One `order_revisions` record, oldest first; `actor` is a username, the note is read as its length only. */
export type RevisionRow = {
  revision: number; orderVersion: number; items: string; saving: string; deliveryFee: string; total: string;
  noteLength: number; actor: string | null; occurredAt: string; hasRequestId: boolean; lines: RevisionLineRow[];
};

/** The revision records of the Order with `trackingNumber`, oldest first, each with one row per Order line. */
export function revisionRows(trackingNumber: string): RevisionRow[] {
  const schema = checkedTarget('revisionRows');
  const order = orderIdSql(schema, checkedTrackingNumber('revisionRows', trackingNumber));
  const rows = psql(`SELECT coalesce(json_agg(json_build_object('revision', r.revision_number,`
    + ` 'orderVersion', r.order_version, 'items', r.items_total::text, 'saving', r.saving_total::text,`
    + ` 'deliveryFee', r.delivery_fee::text, 'total', r.total::text, 'noteLength', char_length(r.note),`
    + ` 'actor', u.username, 'occurredAt', to_char(r.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),`
    + ` 'hasRequestId', r.request_id IS NOT NULL, 'lines', (SELECT coalesce(json_agg(json_build_object(`
    + `'line', l.line_number, 'previousQuantity', l.previous_quantity, 'quantity', l.quantity,`
    + ` 'lineTotal', l.line_total::text) ORDER BY l.line_number), '[]'::json) FROM ${schema}.order_revision_lines l`
    + ` WHERE l.order_id = r.order_id AND l.revision_number = r.revision_number)) ORDER BY r.revision_number), '[]'::json)`
    + ` FROM ${schema}.order_revisions r LEFT JOIN ${schema}.users u ON u.id = r.actor_user_id WHERE r.order_id = ${order};`);
  return JSON.parse(rows || '[]') as RevisionRow[];
}

/** The Order's `orders.revision_number` (1 = as placed). */
export function storedRevisionNumber(trackingNumber: string): number {
  const schema = checkedTarget('storedRevisionNumber');
  const value = psql(`SELECT revision_number FROM ${schema}.orders`
    + ` WHERE tracking_number = '${checkedTrackingNumber('storedRevisionNumber', trackingNumber)}';`);
  if (!/^[0-9]+$/.test(value)) throw new Error('storedRevisionNumber found no Order');
  return Number(value);
}

/** The plain-text diagnostics that must never carry an agreement note: the `ORDER_REVISED` outbox payloads. */
export function revisedOutboxCount(trackingNumber: string): number {
  const schema = checkedTarget('revisedOutboxCount');
  const order = orderIdSql(schema, checkedTrackingNumber('revisedOutboxCount', trackingNumber));
  const value = psql(`SELECT count(*) FROM ${schema}.outbox_events WHERE order_id = ${order} AND event_type = 'ORDER_REVISED';`);
  if (!/^[0-9]+$/.test(value)) throw new Error('revisedOutboxCount found no outbox projection');
  return Number(value);
}

// ───────────────────────────────────────────── Checks ─────────────────────────────────────────────

/**
 * Asserts a `409 STALE_UPDATE` revision refusal: the bounded envelope, no cause named (a stale version, a status past
 * Ready and the revision cap answer alike, plan 4.5). Returns the body without `requestId`, so refusals of different
 * causes can be compared.
 */
export async function expectRevisionRefusal(response: APIResponse | Response): Promise<Record<string, unknown>> {
  await expectStaffError(response, 409, 'STALE_UPDATE');
  const body = JSON.parse(await response.text()) as Record<string, unknown>;
  const rest = { ...body };
  delete rest.requestId;
  return rest;
}

/** Asserts a `400 INVALID_REQUEST` refusal with the bounded envelope. */
export async function expectInvalidRevision(response: APIResponse | Response): Promise<void> {
  await expectStaffError(response, 400, 'INVALID_REQUEST');
}

/** Asserts the History expectation of a revised Order's detail: the revision numbers and the (unchanged) status chain. */
export function expectRevisionChain(detail: StaffOrderDetail, revisions: number): void {
  expect(detail.revisions.map((entry) => entry.revision), 'the revision numbers').toEqual(
    Array.from({ length: revisions }, (_, index) => index + 2));
  expect(detail.revision, 'revision').toBe(revisions + 1);
}

// ───────────────────────────────────────────── Requests ─────────────────────────────────────────────

const revisePath = /^\/api\/staff\/orders\/[^/]+\/revise$/;

/** `POST /api/staff/orders/{id}/revise` on the API origin. */
export const isRevisionRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && revisePath.test(url.pathname);

/** The next answered (not `401`) revision response of the page; start it before pressing save. */
export function reviseResponseWhere(page: Page): Promise<Response> {
  return answeredWhere(page, isRevisionRequest);
}

/**
 * How many calls of a `recordPage` record `match` accepts. The record keeps only API-origin paths, so each call is
 * rebuilt on `apiUrl` before the origin-checking matchers see it.
 */
export function countRevisionCalls(recorded: { calls: { method: string; path: string; query: string }[] }): number {
  return recorded.calls.filter((call) => isRevisionRequest(new URL(`${call.path}${call.query}`, apiUrl), call.method)).length;
}

// ───────────────────────────────────────────── Pages ─────────────────────────────────────────────

/** A page button by its exact accessible name, excluding the same-named button inside a dialog. */
function pageButton(main: Locator, name: string | RegExp): Locator {
  return main.getByRole('button', { name, exact: typeof name === 'string' ? true : undefined })
    .and(main.locator('xpath=.//*[not(ancestor-or-self::dialog) and not(ancestor-or-self::*[@role="dialog"])]'));
}
/** The polite status messages of `scope` (`role="status"` or `aria-live="polite"`), never an alert. */
function politeStatus(scope: Locator): Locator {
  return scope.locator('[role="status"], [aria-live="polite"]');
}
/** Any notice of `scope`: a polite status or an alert. */
function anyNotice(scope: Locator): Locator {
  return scope.locator('[role="status"], [aria-live="polite"], [role="alert"]');
}

/**
 * The staff detail's revision parts (plan 10.1), extending `staffDetailUi`: the **Reduce or remove** button, the
 * dialog "Reduce or remove products" with one numeric text input per line still above 0, the agreement note and its counter,
 * the polite new-total panel and its "review needed again" line, the save and dismiss controls, and the notices.
 */
export function reviseUi(page: Page) {
  const detail = staffDetailUi(page);
  const main = detail.main;
  const dialog = page.getByRole('dialog').filter({ hasText: reviseCopy.title });
  const polite = politeStatus(dialog);
  return {
    ...detail,
    reduceAction: pageButton(main, reviseCopy.button),
    reviseDialog: dialog,
    reviseHeading: dialog.getByRole('heading', { name: reviseCopy.title, exact: true }),
    intro: dialog.getByText(exactly(reviseCopy.intro)),
    /** Every quantity input (`type=text`, `inputmode=numeric`; the note is a textarea), one per line above 0, in line order. */
    inputs: dialog.locator('input'),
    /** The input labelled "New quantity for {product}". */
    input: (product: string) => dialog.getByRole('textbox', { name: reviseCopy.newQuantityLabel(product), exact: true }),
    note: dialog.getByRole('textbox', { name: reviseCopy.noteLabel }),
    counter: (count: number) => dialog.getByText(exactly(reviseCopy.noteCount(count))),
    /**
     * The polite live region of the dialog (the new total and the review line). Plan 10.1 may put both lines in one
     * region, so each is matched as a part of the region's text, never as its whole text.
     */
    polite,
    newTotal: (total: string, was: string) => polite.filter({ hasText: unanchored(newTotalPattern(total, was)) }),
    reviewAgain: polite.filter({ hasText: unanchored(exactly(reviseCopy.reviewAgain)) }),
    removeAll: dialog.getByText(exactly(reviseCopy.removeAll)),
    quantityInvalid: dialog.getByText(exactly(reviseCopy.quantityInvalid)),
    noteProblem: (problem: 'required' | 'tooLong' | 'control') => dialog.getByText(exactly(reviseCopy.noteProblem(problem))),
    save: (revision: number) => dialog.getByRole('button', { name: reviseCopy.save(revision), exact: true }),
    anySave: dialog.getByRole('button', { name: savePattern() }),
    keep: dialog.getByRole('button', { name: reviseCopy.keep, exact: true }),
    /** The X button: closes like **Keep order**. */
    close: dialog.getByRole('button', { name: reviseCopy.close, exact: true }),
    checkInput: dialog.getByText(exactly(reviseCopy.checkInput)),
    /** "Order revised." in a polite status region. */
    revised: politeStatus(main).filter({ hasText: exactly(reviseCopy.revised) }),
    reviseWentThrough: anyNotice(main).filter({ hasText: exactly(reviseCopy.wentThrough) }),
    staleNotice: anyNotice(main).filter({ hasText: exactly(reviseCopy.stale) }),
    /** The Manual review card's Approve button once the Order is revised (D20), never the dialog's. */
    approveContents: (revision: number) => pageButton(main, approveContentsLabel(revision)),
    /** The History line of a revision at `at` by `actor` with `changes` as the page words them. */
    revisionLine: (revision: number, changes: string, at: string, actor: string) =>
      detail.history.getByText(exactly(revisionHistoryCopy.revision(revision, changes, formatDateTime(at), actor))),
    /** Any History line of revision `revision`, whatever its changes, time and actor. */
    anyRevisionLine: (revision: number) => detail.history.getByText(templatePattern(
      staffText()('historyEntry.revision', { revision, changes: marks[0], time: marks[1], actor: marks[2] }))),
    agreementLine: (note: string) => detail.history.getByText(exactly(revisionHistoryCopy.agreement(note))),
  };
}
export type ReviseUi = ReturnType<typeof reviseUi>;

/**
 * Opens the dialog, sets each input labelled for a product name in `quantities`, fills the note, and presses the save
 * button of `revision` (the revision it creates). Returns the revision answer the page received (not `401`), unchecked.
 * When `hold` is given, the save waits for it after the dialog is ready (a race with another browser).
 */
export async function reviseInPage(page: Page, quantities: Record<string, number>, note: string, revision: number,
  hold?: () => Promise<void>): Promise<Response> {
  const ui = reviseUi(page);
  await ui.reduceAction.click();
  await expect(ui.reviseHeading).toBeVisible();
  for (const [product, quantity] of Object.entries(quantities)) await ui.input(product).fill(String(quantity));
  await ui.note.fill(note);
  await expect(ui.save(revision)).toBeEnabled();
  if (hold) await hold();
  const answered = reviseResponseWhere(page);
  await ui.save(revision).click();
  return answered;
}

/**
 * Approves a revised Order through the page (D20): presses the Manual review card's **Approve contents v{revision}**,
 * checks the dialog and presses its **Approve**; returns the approve answer (not checked).
 */
export async function approveRevisedInPage(page: Page, revision: number): Promise<Response> {
  const ui = reviewUi(page);
  await reviseUi(page).approveContents(revision).click();
  await expect(ui.approveHeading).toBeVisible();
  const answered = approveResponseWhere(page);
  await ui.dialogApprove.click();
  return answered;
}

/** The staff contents card of a revised Order (plan 10.1): Current and Original tabs, Removed chips and totals. */
export function contentsUi(page: Page) {
  const main = page.getByRole('main');
  const tablist = main.getByRole('tablist');
  const tab = (name: string) => main.getByRole('tab', { name, exact: true });
  const panel = main.getByRole('tabpanel');
  return {
    main,
    tablist,
    tabs: tablist.getByRole('tab'),
    currentTab: (revision: number) => tab(contentsCopy.current(revision)),
    originalTab: tab(contentsCopy.original),
    panel,
    /** Every row of the panel: one table row or line item per Order line. */
    rows: panel.locator('tbody tr, .line-item'),
    /** The panel's row of a product: a table row or line item holding its name. */
    row: (name: string) => panel.locator('tbody tr, .line-item').filter({ hasText: name }),
    /** The "Removed" chip of a product's row. */
    removedChip: (name: string) => panel.locator('tbody tr, .line-item').filter({ hasText: name }).locator('.chip')
      .filter({ hasText: exactly(contentsCopy.removed) }),
    /** The "{from} → {to}" text of a reduced or removed line. */
    changeText: (name: string, from: number, to: number) => panel.locator('tbody tr, .line-item')
      .filter({ hasText: name }).getByText(contentsCopy.change(from, to)),
    /** The totals block: "Original order value", "Delivery fee (fixed)" and "Current total" each beside its amount. */
    totals: main.locator(':is(.totals, dl, table)').filter({ hasText: contentsCopy.currentTotal }),
  };
}
export type ContentsUi = ReturnType<typeof contentsUi>;

/** Asserts a totals line of the contents card: `label` followed by `amount` in the card's totals. */
export async function expectTotalsLine(page: Page, label: string, amount: string): Promise<void> {
  await expect(contentsUi(page).totals.first(), `the totals line ${label}`)
    .toContainText(new RegExp(`${escaped(label)}\\s*${takaPattern(amount)}`));
}

/** The customer and guest revised lines (plan 10.2): removed and reduced markers, "Total to pay", "Originally". */
export function revisedLinesUi(page: Page) {
  const view = detailUi(page);
  const main = page.getByRole('main');
  return {
    view,
    main,
    removedLines: main.locator('.line-item.is-removed'),
    /** A product's line item by name. */
    line: (name: string) => main.locator('.line-item').filter({ hasText: name }),
    removedMarker: (name: string) => main.locator('.line-item').filter({ hasText: name })
      .getByText(exactly(customerRevisionCopy.removed)),
    reducedMarker: (name: string, original: number) => main.locator('.line-item').filter({ hasText: name })
      .getByText(exactly(customerRevisionCopy.reduced(original))),
    totalToPay: main.getByText(customerRevisionCopy.totalToPay, { exact: true }),
    originally: (total: string) => main.getByText(originallyPattern(total)),
    anyOriginally: main.getByText(templatePattern(ordersText()('originally', { total: marks[0] }))),
  };
}
export type RevisedLinesUi = ReturnType<typeof revisedLinesUi>;

/**
 * Asserts the revised customer or guest page: each line (by product name, in `names` order) is the right shape for its
 * `quantities` against the placed `originals`, "Total to pay" is shown, and "Originally ..." names the placed total
 * exactly when it differs from the payable. Never shows a note or an actor (`forbidden` texts must be absent).
 */
export async function expectRevisedCustomerView(page: Page, expected: {
  names: string[]; originals: number[]; quantities: number[]; figures: RevisedFigures; forbidden?: string[];
}): Promise<void> {
  const ui = revisedLinesUi(page);
  await expect(ui.totalToPay, 'Total to pay is shown').toBeVisible();
  for (const [index, name] of expected.names.entries()) {
    const quantity = expected.quantities[index];
    const original = expected.originals[index];
    await expect(ui.removedMarker(name), `line ${index} removed marker`).toHaveCount(quantity === 0 ? 1 : 0);
    await expect(ui.reducedMarker(name, original), `line ${index} reduced marker`)
      .toHaveCount(quantity > 0 && quantity < original ? 1 : 0);
  }
  await expect(ui.removedLines, 'removed lines').toHaveCount(expected.quantities.filter((quantity) => quantity === 0).length);
  const differs = expected.figures.total !== expected.figures.originalTotal;
  await expect(ui.originally(expected.figures.originalTotal), 'the Originally line').toHaveCount(differs ? 1 : 0);
  for (const text of expected.forbidden ?? []) {
    await expect(main(page), 'the page shows no staff-only text').not.toContainText(text);
  }
}

function main(page: Page): Locator {
  return page.getByRole('main');
}

/** Re-exported for the specs: the pure checks and the staff detail's JSON reader. */
export { expectStaffJson };
