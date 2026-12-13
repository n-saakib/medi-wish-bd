import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type APIRequest, type APIRequestContext, type APIResponse, type Locator, type Page, type Response } from '@playwright/test';
import { createTranslator } from 'next-intl';
import { formatDateTime, type RequestMatch } from './accountRecoverySupport';
import type { ApiSession } from './apiSession';
import { csrfToken, trackingNumberPattern } from './checkoutSupport';
import { answeredWhere } from './dispatchSupport';
import type { FixtureOrder } from './manualReviewSupport';
import { expectTrackedOrder, isCurrentRequest, trackingApi, type TrackedOrder } from './guestTrackingSupport';
import {
  customerStatusText, detailResponseWhere, detailUi, expectOrderDetail, orderHistoryRoutes, type CancellationOption,
  type CustomerOrderStatus, type OrderDetail,
} from './orderHistorySupport';
import { ProfileApi } from './profileSupport';
import {
  checkedTrackingNumber, expectStaffError, expectStaffJson, expectStaffOrderDetail, orderIdSql, orderVersion,
  staffDetailUi, staffOrderStatuses, storedOrderOf, type StaffOrderDetail, type StaffOrderStatus,
} from './staffOrdersSupport';
import { apiUrl, checkedTarget, psql } from './testApi';
import type { noteProblem } from '../../src/lib/noteText';

// Ticket 38: cancel an eligible Order under the current Admin cutoff. Test-owned contract of implementation plan §4
// (routes, bodies, keys), the §5 matrix, the copy of §10 read from `messages/en.json`, API clients, builders, SQL
// readers, request matchers and the page objects of the customer, guest, staff and Admin pages (e2e plan §5).

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

/** The routes of plan §4.1 and the Admin page. */
export const cancellationRoutes = {
  cutoff: '/api/admin/settings/cancellation-cutoff',
  customerCancel: (orderId: string) => `/api/user/me/orders/${orderId}/cancel`,
  guestCancel: '/api/guest-orders/current/cancel',
  staffCancel: (orderId: string) => `/api/staff/orders/${orderId}/cancel`,
  settingsPage: '/admin/settings',
} as const;

/** The cutoff values (D1), in rank order; the default is `READY_FOR_DELIVERY`. */
export const cutoffValues = ['CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY'] as const;
export type Cutoff = typeof cutoffValues[number];
export const defaultCutoff: Cutoff = 'READY_FOR_DELIVERY';

/** The setting answer (§4.2) and one `changes` entry: exactly these keys, sorted. */
export const settingKeys = ['changes', 'cutoff'];
export const changeKeys = ['actor', 'at', 'newCutoff', 'oldCutoff'];
/** `changes` holds at most the newest 20 (D20). */
export const changesLimit = 20;
export type CutoffChange = { at: string; oldCutoff: Cutoff; newCutoff: Cutoff; actor: string | null };
export type CutoffSetting = { cutoff: Cutoff; changes: CutoffChange[] };

/** The staff reason rule (D10, as Ticket 41's note): 1–500 UTF-16 units after strip. */
export const reasonMaxLength = 500;

/** The lifecycle rank the cutoff compares against (§5). */
const rank: Record<StaffOrderStatus, number> = {
  PLACED: 0, CONFIRMED: 1, READY_FOR_DELIVERY: 2, OUT_FOR_DELIVERY: 3, FAILED_DELIVERY: 4, DELIVERED: 5, RETURNED: 5,
  CANCELLED: 5,
};

/** The exact §5 cell: what the customer and guest views must carry for `status` under `cutoff`. Pure. */
export function expectedOption(status: CustomerOrderStatus, cutoff: Cutoff): CancellationOption {
  if (status === 'DELIVERED' || status === 'RETURNED' || status === 'CANCELLED') return 'NONE';
  if (status === 'OUT_FOR_DELIVERY' || status === 'FAILED_DELIVERY') return 'SUPPORT';
  return rank[status] < rank[cutoff] ? 'SELF_SERVICE' : 'SUPPORT';
}

/** Whether staff may cancel an Order in `status` (D4): Placed, Confirmed or Ready, whatever the cutoff. Pure. */
export function staffMayCancel(status: StaffOrderStatus): boolean {
  return status === 'PLACED' || status === 'CONFIRMED' || status === 'READY_FOR_DELIVERY';
}

// ───────────────────────────────────────────── Copy ─────────────────────────────────────────────

const englishMessages = JSON.parse(readFileSync(path.join(import.meta.dirname, '../../messages/en.json'), 'utf8')) as
  Record<string, unknown>;
type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * next-intl's translator over one namespace of `messages/en.json`: the pages' own copy. Keys are checked at run time
 * (a missing key throws), so a spec fails at its first copy read until the implementation adds the key.
 */
function translator(namespace: string): Translate {
  return createTranslator({
    locale: 'en', messages: englishMessages as never, namespace: namespace as never,
    onError: (error) => { throw error; },
  }) as unknown as Translate;
}

/**
 * The `messages/en.json` keys these helpers read: the T3 copy contract of implementation plan C20, which lists these
 * leaf keys. `staffOrders.cancel` is already the dialog's "Cancel" string, so the staff namespace is
 * `staffOrders.cancelOrder`. `cancel.support` is owner-pending (OQ2). `staffOrders.formerStaff` exists already and is
 * reused for a cutoff change whose Admin was deleted.
 */
export const cancellationCopyKeys = {
  storeSettings: [
    'cutoff.title', 'cutoff.current', 'cutoff.option.CONFIRMED', 'cutoff.option.READY_FOR_DELIVERY',
    'cutoff.option.OUT_FOR_DELIVERY', 'cutoff.default', 'cutoff.hint', 'cutoff.save', 'cutoff.saved', 'cutoff.history',
    'cutoff.colWhen', 'cutoff.colOld', 'cutoff.colNew', 'cutoff.colAdmin', 'cutoff.noChanges',
  ],
  orders: [
    'cancel.action', 'cancel.dialogTitle', 'cancel.dialogBody', 'cancel.keep', 'cancel.close', 'cancel.confirm', 'cancel.support',
    'cancel.cancelled', 'cancel.changed',
  ],
  staffOrders: [
    'cancelOrder.action', 'cancelOrder.dialogTitle', 'cancelOrder.dialogBody', 'cancelOrder.reasonLabel',
    'cancelOrder.counter', 'cancelOrder.keep', 'cancelOrder.confirm', 'cancelOrder.cancelled', 'cancelOrder.wentThrough',
    'cancelOrder.invalidReason', 'cancelOrder.reasonInvalid.required', 'cancelOrder.reasonInvalid.tooLong',
    'cancelOrder.reasonInvalid.control', 'historyEntry.CANCELLED_BY_CUSTOMER', 'historyEntry.CANCELLED_NOTE', 'formerStaff',
  ],
  customerMessages: ['events.ORDER_CANCELLED'],
} as const;

/** Values for the keys that take arguments, so `missingCopyKeys` can format every key. */
const sampleValues: Record<string, Record<string, string | number>> = {
  'cutoff.current': { label: 'x' },
  'cancelOrder.counter': { count: 0 },
  'historyEntry.CANCELLED_BY_CUSTOMER': { time: 'x' },
  'historyEntry.CANCELLED_NOTE': { time: 'x', actor: 'x', note: 'x' },
};

/** The keys of `cancellationCopyKeys` that `messages/en.json` lacks, as `namespace.key` (U-T1). */
export function missingCopyKeys(): string[] {
  const missing: string[] = [];
  for (const [namespace, keys] of Object.entries(cancellationCopyKeys)) {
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

const settingsText = () => translator('storeSettings');
const ordersText = () => translator('orders');
const staffText = () => translator('staffOrders');

/** The Admin cutoff card (§10.1). Read lazily, so importing this module never needs the new keys. */
export const cutoffCopy = {
  get title() { return settingsText()('cutoff.title'); },
  current: (value: Cutoff) => settingsText()('cutoff.current', { label: cutoffCopy.option(value) }),
  option: (value: Cutoff) => settingsText()(`cutoff.option.${value}`),
  get defaultChip() { return settingsText()('cutoff.default'); },
  get hint() { return settingsText()('cutoff.hint'); },
  get save() { return settingsText()('cutoff.save'); },
  get saved() { return settingsText()('cutoff.saved'); },
  get history() { return settingsText()('cutoff.history'); },
  get columns() {
    const t = settingsText();
    return [t('cutoff.colWhen'), t('cutoff.colOld'), t('cutoff.colNew'), t('cutoff.colAdmin')];
  },
  get noChanges() { return settingsText()('cutoff.noChanges'); },
  /** The Admin cell of a change whose Admin account was deleted (`actor` null): the existing `staffOrders.formerStaff`. */
  get formerAdmin() { return staffText()('formerStaff'); },
  /** The existing Moderator refusal of the page (Ticket 32). */
  get accessDenied() { return settingsText()('accessDenied'); },
};

/** The customer and guest cancel control, dialog and notices (§10.2); the support line is owner-pending (OQ2). */
export const cancelCopy = {
  get action() { return ordersText()('cancel.action'); },
  get dialogTitle() { return ordersText()('cancel.dialogTitle'); },
  get dialogBody() { return ordersText()('cancel.dialogBody'); },
  get keep() { return ordersText()('cancel.keep'); },
  /** The dialog's X button name (`orders.cancel.close`). */
  get close() { return ordersText()('cancel.close'); },
  get confirm() { return ordersText()('cancel.confirm'); },
  get support() { return ordersText()('cancel.support'); },
  get cancelled() { return ordersText()('cancel.cancelled'); },
  get changed() { return ordersText()('cancel.changed'); },
  /** Ticket 30's no-access notice, shown after a guest `401`. */
  get accessEnded() { return translator('tracking')('accessEnded'); },
};

/** The staff action, dialog, notices and History lines (§10.3). */
export const staffCancelCopy = {
  get action() { return staffText()('cancelOrder.action'); },
  get dialogTitle() { return staffText()('cancelOrder.dialogTitle'); },
  get dialogBody() { return staffText()('cancelOrder.dialogBody'); },
  get reasonLabel() { return staffText()('cancelOrder.reasonLabel'); },
  counter: (count: number) => staffText()('cancelOrder.counter', { count }),
  get keep() { return staffText()('cancelOrder.keep'); },
  get confirm() { return staffText()('cancelOrder.confirm'); },
  get cancelled() { return staffText()('cancelOrder.cancelled'); },
  get wentThrough() { return staffText()('cancelOrder.wentThrough'); },
  get invalidReason() { return staffText()('cancelOrder.invalidReason'); },
  /** The inline reason error for a `noteProblem` result (shown before anything is sent). */
  reasonProblem: (problem: NonNullable<ReturnType<typeof noteProblem>>) => staffText()(`cancelOrder.reasonInvalid.${problem}`),
  byCustomer: (time: string) => staffText()('historyEntry.CANCELLED_BY_CUSTOMER', { time }),
  withNote: (time: string, actor: string, note: string) => staffText()('historyEntry.CANCELLED_NOTE', { time, actor, note }),
  /** Ticket 34's stale notice, kept for a lost or refused staff cancel that was not this user's. */
  get stale() { return staffText()('stale'); },
};

/** The Ticket 52 label of the new event type. */
export function cancelledEventLabel(): string {
  return translator('customerMessages')('events.ORDER_CANCELLED');
}

/** No refund wording anywhere a customer looks (COD; AC3/AC5 refund parts N/A in release 1). */
export const refundWording = /refund/i;

// ───────────────────────────────────────────── Checks ─────────────────────────────────────────────

const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;

/** Asserts a setting body (§4.2) and returns it typed: exact keys, a known value, newest-first chained changes. Pure. */
export function expectSetting(body: unknown): CutoffSetting {
  expect(body !== null && typeof body === 'object' && !Array.isArray(body), 'the setting is a JSON object').toBe(true);
  expect(Object.keys(body as object).sort(), 'setting keys').toEqual(settingKeys);
  const setting = body as CutoffSetting;
  expect(cutoffValues.includes(setting.cutoff), 'cutoff is one of the three values').toBe(true);
  expect(Array.isArray(setting.changes), 'changes is an array').toBe(true);
  expect(setting.changes.length <= changesLimit, 'at most 20 changes').toBe(true);
  for (const [index, change] of setting.changes.entries()) {
    expect(Object.keys(change).sort(), `change ${index} keys`).toEqual(changeKeys);
    expect(instant.test(change.at), `change ${index} at is a UTC instant`).toBe(true);
    expect(cutoffValues.includes(change.oldCutoff) && cutoffValues.includes(change.newCutoff),
      `change ${index} values are known`).toBe(true);
    expect(change.oldCutoff !== change.newCutoff, `change ${index} changes the value`).toBe(true);
    expect(change.actor === null || (typeof change.actor === 'string' && change.actor !== ''), `change ${index} actor`)
      .toBe(true);
    if (index > 0) {
      const newer = setting.changes[index - 1];
      expect(Date.parse(newer.at) >= Date.parse(change.at), `change ${index} is not newer than change ${index - 1}`).toBe(true);
      expect(change.newCutoff, `change ${index} leads to change ${index - 1}`).toBe(newer.oldCutoff);
    }
  }
  if (setting.changes.length > 0) expect(setting.changes[0].newCutoff, 'the newest change is the value').toBe(setting.cutoff);
  return setting;
}

/** A `200` setting answer (`no-store`, request id, no cookie) that passes `expectSetting`. */
export async function expectSettingResponse(response: APIResponse | Response): Promise<CutoffSetting> {
  return expectSetting(await expectStaffJson(response, 200));
}

/** A `200` account cancel answer: an account `OrderDetail` of the stored Order, `CANCELLED`, option `NONE`. */
export async function expectCancelledDetail(response: APIResponse | Response, order: FixtureOrder,
  revised?: { quantities: number[] }): Promise<OrderDetail> {
  const body = await expectStaffJson(response, 200);
  const detail = expectOrderDetail(body, storedOrderOf(order.trackingNumber),
    { id: order.orderId, placedAt: order.placedAt, cancellation: 'NONE', ...(revised ? { quantities: revised.quantities } : {}) });
  expect(detail.status, 'the answer is Cancelled').toBe('CANCELLED');
  return detail;
}

/**
 * Asserts a customer or guest refusal: `409 STALE_UPDATE` with the bounded envelope. Returns the body without
 * `requestId`, so refusals for different causes can be compared (K20: identical bodies, no cutoff named).
 */
export async function expectRefusal(response: APIResponse | Response): Promise<Record<string, unknown>> {
  await expectStaffError(response, 409, 'STALE_UPDATE');
  const body = JSON.parse(await response.text()) as Record<string, unknown>;
  const text = JSON.stringify(body);
  for (const value of [...cutoffValues, 'cutoff', 'Cutoff']) {
    expect(text.includes(value), 'the refusal names no cutoff').toBe(false);
  }
  const rest = { ...body };
  delete rest.requestId;
  return rest;
}

// ───────────────────────────────────────────── API clients ─────────────────────────────────────────────

const json = { 'Content-Type': 'application/json' };

/** The cutoff routes over an Admin `session`: `read`, `set` (exactly `{cutoff}`) and `send` any body and type. */
export function cutoffApi(session: ApiSession) {
  return {
    read: (token?: string | null) => session.call('GET', cancellationRoutes.cutoff, token === undefined ? {} : { token }),
    set: (cutoff: unknown, token?: string | null) => session.call('PUT', cancellationRoutes.cutoff, {
      data: JSON.stringify({ cutoff }), headers: json, ...(token === undefined ? {} : { token }),
    }),
    send: (data: string, contentType = 'application/json', token?: string | null) => session.call('PUT',
      cancellationRoutes.cutoff, { data, headers: { 'Content-Type': contentType }, ...(token === undefined ? {} : { token }) }),
  };
}

/** The current setting, read by an Admin `session`. */
export async function readCutoff(session: ApiSession): Promise<CutoffSetting> {
  return expectSettingResponse(await cutoffApi(session).read());
}

/** Sets the cutoff as an Admin `session`; the answer must echo it. */
export async function setCutoff(session: ApiSession, cutoff: Cutoff): Promise<CutoffSetting> {
  const setting = await expectSettingResponse(await cutoffApi(session).set(cutoff));
  expect(setting.cutoff, 'the saved cutoff').toBe(cutoff);
  return setting;
}

/**
 * Runs `body` with the cutoff at `value` (e2e plan §4): asserts the starting value is the default, sets `value` and
 * restores the default in `finally` even when `body` fails. `withCutoff(admin, 'READY_FOR_DELIVERY', fn)` is the
 * restore-only guard of cases that change the cutoff through the UI (the same-value set is a no-op, D7). The cutoff
 * is global, so this relies on `workers: 1`.
 */
export async function withCutoff<T>(admin: ApiSession, value: Cutoff, body: () => Promise<T>): Promise<T> {
  expect((await readCutoff(admin)).cutoff, 'the cutoff starts at the default').toBe(defaultCutoff);
  if (value !== defaultCutoff) await setCutoff(admin, value);
  try {
    return await body();
  } finally {
    await setCutoff(admin, defaultCutoff);
  }
}

/** The three cancel commands (§4.1). Customer and guest send exactly `{}` (D5); staff sends `{version, reason}`. */
export const cancelApi = {
  /** `POST /api/user/me/orders/{orderId}/cancel` as `auth` (Bearer). */
  customer: async (auth: ProfileApi, orderId: string, data = '{}', contentType = 'application/json'):
    Promise<APIResponse> => auth.api.post(`${apiUrl}${cancellationRoutes.customerCancel(orderId)}`, {
    headers: await auth.headers({ 'Content-Type': contentType }), data,
  }),
  /**
   * `POST /api/guest-orders/current/cancel` from `http`, which holds the guest's `MW_GUEST_ORDER` cookie. Sends a CSRF
   * pair from `http`'s jar unless `csrf` is false.
   */
  guest: async (http: APIRequestContext, options: { csrf?: boolean; data?: string; contentType?: string } = {}):
    Promise<APIResponse> => http.post(`${apiUrl}${cancellationRoutes.guestCancel}`, {
    headers: { 'Content-Type': options.contentType ?? 'application/json',
      ...(options.csrf === false ? {} : { 'X-XSRF-TOKEN': await csrfToken(http) }) },
    data: options.data ?? '{}',
  }),
  /** `POST /api/staff/orders/{orderId}/cancel` as a staff `session`. */
  staff: (session: ApiSession, orderId: string, version: number, reason: string): Promise<APIResponse> =>
    session.call('POST', cancellationRoutes.staffCancel(orderId), { data: JSON.stringify({ version, reason }), headers: json }),
  /** Any body and type on the staff route; `token: null` sends no Authorization header. */
  staffRaw: (session: ApiSession, orderId: string, data: string, contentType = 'application/json',
    token?: string | null): Promise<APIResponse> => session.call('POST', cancellationRoutes.staffCancel(orderId),
    { data, headers: { 'Content-Type': contentType }, ...(token === undefined ? {} : { token }) }),
  /** An anonymous request from `http`: no credential at all (JSON body `{}` unless given). */
  anonymous: (http: APIRequestContext, route: string, data = '{}', method: 'GET' | 'POST' | 'PUT' = 'POST'):
    Promise<APIResponse> => http.fetch(`${apiUrl}${route}`, {
    method, ...(method === 'GET' ? {} : { data, headers: json }), failOnStatusCode: false,
  }),
};

/** A synthetic staff reason with a distinctive phrase (never a real person's words). */
export function syntheticCancelReason(): string {
  return `Synthetic support request ${Math.random().toString(36).slice(2, 10)}: duplicate order`;
}

/** An Order a builder left in a known state: its version is `orders.version`. */
export type CancelledOrder = FixtureOrder & { version: number };

/**
 * Cancels `order` and asserts the end state (positive control): as a Customer through `ProfileApi` (the owner's
 * self-service command) or as staff through an `ApiSession` (with `reason`, at the stored version). The stored status
 * is `CANCELLED`, the status row is the expected kind and the version moved by one.
 */
export async function cancelledOrder(actor: ProfileApi | ApiSession, order: FixtureOrder,
  reason = syntheticCancelReason()): Promise<CancelledOrder> {
  const before = orderVersion(order.trackingNumber);
  if (actor instanceof ProfileApi) {
    await expectCancelledDetail(await cancelApi.customer(actor, order.orderId), order);
  } else {
    const detail = expectStaffOrderDetail(await expectStaffJson(await cancelApi.staff(actor, order.orderId, before, reason)),
      storedOrderOf(order.trackingNumber), { id: order.orderId });
    expect(detail.status, 'the staff answer is Cancelled').toBe('CANCELLED');
  }
  const row = cancellationRow(order.trackingNumber);
  expect(row !== null, 'one CANCELLED status row').toBe(true);
  expect(row!.byCustomer, 'the row kind').toBe(actor instanceof ProfileApi);
  const version = orderVersion(order.trackingNumber);
  expect(version, 'the version moved by one').toBe(before + 1);
  return { ...order, version };
}

// ───────────────────────────────────────────── Database ─────────────────────────────────────────────

/** The `CANCELLED` status row of one Order (e2e plan §4). `actor` is a username; the note is returned for staff checks. */
export type CancellationRow = {
  fromStatus: StaffOrderStatus; actor: string | null; byCustomer: boolean; note: string | null; hasRequestId: boolean;
  orderVersion: number;
};

/** The Order's `CANCELLED` status row, or null; more than one fails. */
export function cancellationRow(trackingNumber: string): CancellationRow | null {
  const schema = checkedTarget('cancellationRow');
  const order = orderIdSql(schema, checkedTrackingNumber('cancellationRow', trackingNumber));
  const rows = JSON.parse(psql(`SELECT coalesce(json_agg(json_build_object('fromStatus', c.from_status,`
    + ` 'actor', u.username, 'byCustomer', c.by_customer, 'note', c.note, 'hasRequestId', c.request_id IS NOT NULL,`
    + ` 'orderVersion', c.order_version)), '[]'::json) FROM ${schema}.order_status_changes c`
    + ` LEFT JOIN ${schema}.users u ON u.id = c.actor_user_id`
    + ` WHERE c.order_id = ${order} AND c.to_status = 'CANCELLED';`) || '[]') as CancellationRow[];
  expect(rows.length <= 1, 'at most one CANCELLED status row').toBe(true);
  return rows[0] ?? null;
}

/** One `cancellation_cutoff_changes` row; `actor` is a username (null after the Admin is deleted). */
export type CutoffAuditRow = {
  oldCutoff: Cutoff; newCutoff: Cutoff; actor: string | null; occurredAt: string; hasRequestId: boolean;
};

/** Every cutoff change, newest first (`occurred_at DESC, id DESC`, as the `GET` orders them). */
export function cutoffAudit(): CutoffAuditRow[] {
  const schema = checkedTarget('cutoffAudit');
  return JSON.parse(psql(`SELECT coalesce(json_agg(json_build_object('oldCutoff', c.old_cutoff,`
    + ` 'newCutoff', c.new_cutoff, 'actor', u.username,`
    + ` 'occurredAt', to_char(c.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),`
    + ` 'hasRequestId', c.request_id IS NOT NULL) ORDER BY c.occurred_at DESC, c.id DESC), '[]'::json)`
    + ` FROM ${schema}.cancellation_cutoff_changes c LEFT JOIN ${schema}.users u ON u.id = c.actor_user_id;`) || '[]') as
    CutoffAuditRow[];
}

/** The stored status of an Order, read by Tracking Number. */
export function storedStatus(trackingNumber: string): StaffOrderStatus {
  if (!trackingNumberPattern.test(trackingNumber)) throw new Error('storedStatus accepts only a Tracking Number');
  const status = storedOrderOf(trackingNumber).status as StaffOrderStatus;
  expect(staffOrderStatuses.includes(status), 'a known status').toBe(true);
  return status;
}

// ───────────────────────────────────────────── Requests ─────────────────────────────────────────────

const commandPath = /^\/api\/user\/me\/orders\/[^/]+\/cancel$/;
const staffCommandPath = /^\/api\/staff\/orders\/[^/]+\/cancel$/;

/** `POST /api/user/me/orders/{id}/cancel` on the API origin. */
export const isCustomerCancelRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && commandPath.test(url.pathname);
/** `POST /api/guest-orders/current/cancel` on the API origin. */
export const isGuestCancelRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && url.pathname === cancellationRoutes.guestCancel;
/** `POST /api/staff/orders/{id}/cancel` on the API origin. */
export const isStaffCancelRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && staffCommandPath.test(url.pathname);
/** `PUT /api/admin/settings/cancellation-cutoff` on the API origin. */
export const isCutoffSaveRequest: RequestMatch = (url, method) => method === 'PUT' && url.origin === apiUrl
  && url.pathname === cancellationRoutes.cutoff;
/** `GET /api/admin/settings/cancellation-cutoff` on the API origin. */
export const isCutoffReadRequest: RequestMatch = (url, method) => method === 'GET' && url.origin === apiUrl
  && url.pathname === cancellationRoutes.cutoff;

/**
 * How many calls of a `recordPage` record `match` accepts. The record keeps only API-origin paths, so each call is
 * rebuilt on `apiUrl` before the origin-checking matchers see it.
 */
export function countCalls(recorded: { calls: { method: string; path: string; query: string }[] }, match: RequestMatch): number {
  return recorded.calls.filter((call) => match(new URL(`${call.path}${call.query}`, apiUrl), call.method)).length;
}

/** The next response of the page that `match` accepts, a `401` included (a guest `401` is an outcome). */
export function anyResponseWhere(page: Page, match: RequestMatch): Promise<Response> {
  return page.waitForResponse((response) => match(new URL(response.url()), response.request().method()), { timeout: 30_000 });
}

// ───────────────────────────────────────────── Pages ─────────────────────────────────────────────

function exactly(text: string): RegExp {
  return new RegExp(`^\\s*${text.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')}\\s*$`);
}
function startsWith(text: string): RegExp {
  return new RegExp(`^\\s*${text.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')}(\\s|$)`);
}
/** A page button by its exact accessible name, excluding the same-named button inside a dialog. */
function pageButton(main: Locator, name: string): Locator {
  return main.getByRole('button', { name, exact: true })
    .and(main.locator('xpath=.//*[not(ancestor-or-self::dialog) and not(ancestor-or-self::*[@role="dialog"])]'));
}
/** The polite status messages of `main` (`role="status"` or `aria-live="polite"`), never an alert. */
function politeStatus(main: Locator): Locator {
  return main.locator('[role="status"], [aria-live="polite"]');
}
/** Any notice of `main`: a polite status or an alert. */
function anyNotice(main: Locator): Locator {
  return main.locator('[role="status"], [aria-live="polite"], [role="alert"]');
}

/** The customer and guest cancel parts of the Order view (§10.2): button, dialog, support line and notices. */
export function cancelUi(page: Page) {
  const main = page.getByRole('main');
  const view = detailUi(page);
  const dialog = page.getByRole('dialog').filter({ hasText: cancelCopy.dialogTitle });
  return {
    main,
    view,
    action: pageButton(main, cancelCopy.action),
    dialog,
    dialogHeading: dialog.getByRole('heading', { name: cancelCopy.dialogTitle, exact: true }),
    dialogBody: dialog.getByText(exactly(cancelCopy.dialogBody)),
    keep: dialog.getByRole('button', { name: cancelCopy.keep, exact: true }),
    /** The X button: closes like **Keep order**. */
    close: dialog.getByRole('button', { name: cancelCopy.close, exact: true }),
    confirm: dialog.getByRole('button', { name: cancelCopy.confirm, exact: true }),
    /** The owner-pending support line: matched by its `en.json` text, never by a phone number. */
    support: main.getByText(exactly(cancelCopy.support)),
    /** "Order cancelled." in a polite status region (§10.2). */
    cancelled: politeStatus(main).filter({ hasText: exactly(cancelCopy.cancelled) }),
    changed: anyNotice(main).filter({ hasText: exactly(cancelCopy.changed) }),
    chip: (status: CustomerOrderStatus) => view.chip.filter({ hasText: exactly(customerStatusText(status)) }),
  };
}
export type CancelUi = ReturnType<typeof cancelUi>;

/**
 * Presses **Cancel order**, checks the dialog statement (no refund wording) and confirms. Returns the cancel answer the
 * page received for `match` (a guest `401` included), unchecked, so a `409` or `401` can be asserted.
 */
export async function cancelInPage(page: Page, match: RequestMatch = isCustomerCancelRequest): Promise<Response> {
  const ui = cancelUi(page);
  await ui.action.click();
  await expect(ui.dialogHeading).toBeVisible();
  await expect(ui.dialogBody).toBeVisible();
  expect(refundWording.test(await ui.dialog.innerText()), 'no refund wording in the dialog').toBe(false);
  const answered = match === isGuestCancelRequest ? anyResponseWhere(page, match) : answeredWhere(page, match);
  await ui.confirm.click();
  return answered;
}

/** Asserts the view's cancel state for `option`: the button, the support line or neither. */
export async function expectCancelState(page: Page, option: CancellationOption): Promise<void> {
  const ui = cancelUi(page);
  await expect(ui.action, `the Cancel control for ${option}`).toHaveCount(option === 'SELF_SERVICE' ? 1 : 0);
  await expect(ui.support, `the support line for ${option}`).toHaveCount(option === 'SUPPORT' ? 1 : 0);
}

/** The staff detail's cancel parts (§10.3), extending `staffDetailUi`. */
export function staffCancelUi(page: Page) {
  const detail = staffDetailUi(page);
  const main = detail.main;
  const dialog = page.getByRole('dialog').filter({ hasText: staffCancelCopy.dialogBody });
  const notice = anyNotice(main);
  const reason = dialog.getByRole('textbox', { name: staffCancelCopy.reasonLabel });
  return {
    ...detail,
    cancelAction: pageButton(main, staffCancelCopy.action),
    cancelDialog: dialog,
    cancelHeading: dialog.getByRole('heading', { name: staffCancelCopy.dialogTitle, exact: true }),
    reason,
    counter: (count: number) => dialog.getByText(exactly(staffCancelCopy.counter(count))),
    keep: dialog.getByRole('button', { name: staffCancelCopy.keep, exact: true }),
    confirmCancel: dialog.getByRole('button', { name: staffCancelCopy.confirm, exact: true }),
    /** "Order cancelled." in a polite status region (§10.3). */
    cancelled: politeStatus(main).filter({ hasText: exactly(staffCancelCopy.cancelled) }),
    cancelWentThrough: notice.filter({ hasText: exactly(staffCancelCopy.wentThrough) }),
    invalidReason: dialog.getByText(exactly(staffCancelCopy.invalidReason)),
    staleNotice: notice.filter({ hasText: exactly(staffCancelCopy.stale) }),
    /** The History line of a self-service cancellation at `at` (formatted as the page formats it). */
    byCustomerLine: (at: string) => detail.history.getByText(exactly(staffCancelCopy.byCustomer(formatDateTime(at)))),
    /** The History line of a staff cancellation. */
    noteLine: (at: string, actor: string, note: string) =>
      detail.history.getByText(exactly(staffCancelCopy.withNote(formatDateTime(at), actor, note))),
  };
}
export type StaffCancelUi = ReturnType<typeof staffCancelUi>;

/**
 * Opens the staff cancel dialog, types `reason` and confirms; returns the cancel answer (not `401`), unchecked. When
 * `hold` is given, the confirm waits for it after the dialog is ready (a race with another browser).
 */
export async function staffCancelInPage(page: Page, reason: string, hold?: () => Promise<void>): Promise<Response> {
  const ui = staffCancelUi(page);
  await ui.cancelAction.click();
  await expect(ui.cancelHeading).toBeVisible();
  await ui.reason.fill(reason);
  if (hold) await hold();
  const answered = answeredWhere(page, isStaffCancelRequest);
  await ui.confirmCancel.click();
  return answered;
}

/** The Admin cutoff card and its Change history (§10.1). */
export function cutoffUi(page: Page) {
  const main = page.getByRole('main');
  const card = main.locator('section').filter({ has: page.getByRole('heading', { name: cutoffCopy.title, exact: true }) });
  const radio = (value: Cutoff) => card.getByRole('radio', { name: startsWith(cutoffCopy.option(value)) });
  const history = main.locator('details').filter({ has: page.locator('summary').filter({ hasText: exactly(cutoffCopy.history) }) });
  return {
    main,
    card,
    cards: main.locator('section.card'),
    heading: card.getByRole('heading', { name: cutoffCopy.title, exact: true }),
    /** The card head's "Current: {label}" chip. */
    currentChip: card.locator('.chip').filter({ hasText: /^\s*Current: / }),
    current: (value: Cutoff) => card.locator('.chip').filter({ hasText: exactly(cutoffCopy.current(value)) }),
    /** The options' fieldset (implicit role `group`); E2E-38-21 checks its legend names it. */
    group: card.getByRole('group'),
    radio,
    radios: card.getByRole('radio'),
    /** The Default chip inside the option label of `value` (the radio sits in its label, as the design). */
    defaultChipOf: (value: Cutoff) => card.locator('label')
      .filter({ has: page.getByRole('radio', { name: startsWith(cutoffCopy.option(value)) }) })
      .locator('.chip').filter({ hasText: exactly(cutoffCopy.defaultChip) }),
    defaultChips: card.locator('.chip').filter({ hasText: exactly(cutoffCopy.defaultChip) }),
    hint: card.getByText(exactly(cutoffCopy.hint)),
    save: card.getByRole('button', { name: cutoffCopy.save, exact: true }),
    saved: main.getByRole('status').filter({ hasText: exactly(cutoffCopy.saved) }),
    alert: card.getByRole('alert'),
    history,
    historySummary: history.locator('summary'),
    historyTable: history.getByRole('table'),
    /** The data rows (rows with cells, not the column-header row). */
    historyRows: history.getByRole('row').filter({ has: page.getByRole('cell') }),
    noChanges: history.getByText(exactly(cutoffCopy.noChanges)),
    accessDenied: main.getByRole('alert').filter({ hasText: exactly(cutoffCopy.accessDenied) }),
  };
}
export type CutoffUi = ReturnType<typeof cutoffUi>;

/** Opens `/admin/settings` once the network is idle and returns the checked cutoff read the page made. */
export async function openSettings(page: Page): Promise<CutoffSetting> {
  await page.waitForLoadState('networkidle');
  const read = answeredWhere(page, isCutoffReadRequest);
  await page.goto(cancellationRoutes.settingsPage);
  return expectSettingResponse(await read);
}

/** Reloads the settings page once the network is idle and returns the checked cutoff read. */
export async function reloadSettings(page: Page): Promise<CutoffSetting> {
  await page.waitForLoadState('networkidle');
  const read = answeredWhere(page, isCutoffReadRequest);
  await page.reload();
  return expectSettingResponse(await read);
}

/** Selects `value` on the open settings page and presses **Save cutoff**; returns the checked save answer. */
export async function saveCutoffInPage(page: Page, value: Cutoff): Promise<CutoffSetting> {
  const ui = cutoffUi(page);
  await ui.radio(value).check();
  await expect(ui.save).toBeEnabled();
  const saved = answeredWhere(page, isCutoffSaveRequest);
  await ui.save.click();
  const setting = await expectSettingResponse(await saved);
  expect(setting.cutoff, 'the saved value').toBe(value);
  await expect(ui.saved).toBeVisible();
  await expect(ui.current(value)).toBeVisible();
  return setting;
}

/** Opens a closed `<details>` by its summary and waits until it is open. */
export async function openDetails(details: Locator): Promise<void> {
  if (!await details.evaluate((element) => (element as HTMLDetailsElement).open)) await details.locator('summary').click();
  await expect.poll(() => details.evaluate((element) => (element as HTMLDetailsElement).open)).toBe(true);
}

/** The Change history rows as text cells (When, Old, New, Admin), in page order. */
export async function historyCells(ui: CutoffUi): Promise<string[][]> {
  const rows = await ui.historyRows.all();
  const cells: string[][] = [];
  for (const row of rows) cells.push((await row.locator('td, th').allInnerTexts()).map((text) => text.trim()));
  return cells;
}

/**
 * The rows the Change history must show for `audit` (newest 20): formatted time, old and new labels, and the Admin's
 * username, or `cutoffCopy.formerAdmin` when the account was deleted. Pure.
 */
export function expectedHistoryCells(audit: CutoffAuditRow[]): string[][] {
  return audit.slice(0, changesLimit).map((row) => [formatDateTime(row.occurredAt), cutoffCopy.option(row.oldCutoff),
    cutoffCopy.option(row.newCutoff), row.actor ?? cutoffCopy.formerAdmin]);
}

/** Asserts the staff detail answer of a Cancelled Order: the last entry is the expected kind. Pure over `detail`. */
export function expectCancelledHistory(detail: StaffOrderDetail, expected: { byCustomer: true } |
  { byCustomer: false; actor: string; note: string }): void {
  const last = detail.history.at(-1)!;
  expect(last.status, 'the last entry is CANCELLED').toBe('CANCELLED');
  expect(last.byCustomer, 'byCustomer').toBe(expected.byCustomer);
  if (expected.byCustomer) {
    expect(last.actor === null && last.note === null, 'no actor or note on a customer cancellation').toBe(true);
  } else {
    expect(last.actor, 'the staff actor').toBe(expected.actor);
    expect(last.note === expected.note.trim(), 'the stripped reason is the note').toBe(true);
  }
}

/**
 * Opens (or reloads) the account Order page of `order` once the network is idle and returns the checked detail read,
 * with `cancellation` equal to `option` when given (the exact §5 cell for the current cutoff).
 */
export async function openCustomerOrder(page: Page, order: FixtureOrder, option?: CancellationOption,
  revised?: { quantities: number[] }): Promise<OrderDetail> {
  await page.waitForLoadState('networkidle');
  const answered = detailResponseWhere(page);
  if (new URL(page.url()).pathname === orderHistoryRoutes.detailPage(order.orderId)) await page.reload();
  else await page.goto(orderHistoryRoutes.detailPage(order.orderId));
  const response = await answered;
  const detail = expectOrderDetail(await expectStaffJson(response, 200), storedOrderOf(order.trackingNumber),
    { id: order.orderId, placedAt: order.placedAt, ...(option === undefined ? {} : { cancellation: option }),
      ...(revised ? { quantities: revised.quantities } : {}) });
  await expect(cancelUi(page).chip(detail.status)).toBeVisible();
  return detail;
}

/** Reloads the guest view once the network is idle and returns the `GET current` answer (a `401` included). */
export async function reloadGuestView(page: Page): Promise<Response> {
  await page.waitForLoadState('networkidle');
  const read = anyResponseWhere(page, isCurrentRequest);
  await page.reload();
  return read;
}

/**
 * A guest's own request context holding the `MW_GUEST_ORDER` grant of `order` (a `204` lookup with its password) and
 * the CSRF cookie. The caller disposes it.
 */
export async function guestSession(playwright: { request: APIRequest }, order: { trackingNumber: string; password: string }):
  Promise<APIRequestContext> {
  const http = await playwright.request.newContext({ baseURL: apiUrl });
  try {
    const looked = await trackingApi(http).lookup({ trackingNumber: order.trackingNumber, password: order.password });
    expect(looked.status(), 'the guest lookup').toBe(204);
    return http;
  } catch (error) {
    await http.dispose();
    throw error;
  }
}

/** A `200` guest cancel answer: a `TrackedOrder` of the stored Order, `CANCELLED`, option `NONE`. */
export async function expectCancelledTracked(response: APIResponse | Response, order: FixtureOrder): Promise<TrackedOrder> {
  const tracked = expectTrackedOrder(await expectStaffJson(response, 200), storedOrderOf(order.trackingNumber),
    { placedAt: order.placedAt, cancellation: 'NONE' });
  expect(tracked.status, 'the answer is Cancelled').toBe('CANCELLED');
  return tracked;
}
