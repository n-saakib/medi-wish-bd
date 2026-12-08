import { boundedError, boundedText, invalidResponse, readJsonResponse } from './api';
import { keys } from './addresses';
import {
  isMoney, isPaymentMethod, projectSummary, type CheckoutAddress, type OrderSummary, type PaymentMethod,
} from './checkout';
import {
  isCount, isInstant, isOrderId, isOrderStatus, isTrackingNumber, projectDelivery, type OrderStatus,
} from './orders';
import type { SessionClient } from './session';

/** A queue tab: one status, or `ALL` (no `status` key). */
export type StaffOrderFilter = OrderStatus | 'ALL';
export type OrderType = 'GUEST' | 'ACCOUNT';
export type ReviewState = 'PENDING' | 'NOT_REQUIRED';
export type StaffOrderItem = {
  id: string; trackingNumber: string; placedAt: string; orderType: OrderType; status: OrderStatus; review: ReviewState;
  paymentMethod: PaymentMethod; total: string;
};
export type StaffOrderPage = { items: StaffOrderItem[]; page: number; size: number; totalItems: number };
export type StaffOrderLine = {
  name: string; genericName: string | null; saleUnit: string; quantity: number; unitPrice: string; lineTotal: string;
  requiresReview: boolean;
};
/** One status change; `actor` is the staff username, or null for the placement and a deleted actor. */
export type StaffOrderEvent = { status: OrderStatus; at: string; actor: string | null };
export type StaffOrderDetail = {
  id: string; trackingNumber: string; version: number; orderType: OrderType; status: OrderStatus; review: ReviewState;
  payment: { method: PaymentMethod; state: 'NOT_COLLECTED' }; placedAt: string; lines: StaffOrderLine[]; summary: OrderSummary;
  delivery: CheckoutAddress; history: StaffOrderEvent[];
  /** Ticket 45: a guest Order's current credential version; null for an account Order. */
  guestAccess: { credentialVersion: number } | null;
};
/** A detail read: the Order, or `notFound` for a malformed id or a `404`. */
export type StaffOrderDetailResult = { kind: 'found'; order: StaffOrderDetail } | { kind: 'notFound' };

export type RegenerationMethod = 'PRODUCTS' | 'ADDRESS' | 'CALLBACK' | 'OTHER';
export type RegenerationOutcome = 'VERIFIED' | 'NOT_VERIFIED';
/** A guest password regeneration command (Ticket 45 plan D2); `note` is the stripped reason, at most 500 characters. */
export type GuestPasswordCommand = {
  commandId: string; credentialVersion: number; methods: RegenerationMethod[]; outcome: RegenerationOutcome; note: string;
};
/** The command's answer; `password` is the display form only in a fresh verified answer, otherwise null. */
export type GuestPasswordResult = {
  commandId: string; outcome: RegenerationOutcome; recordedAt: string; credentialVersion: number;
  password: string | null; replayed: boolean;
};

type Session = Pick<SessionClient, 'authenticatedFetch'>;

const path = '/api/staff/orders';
/**
 * Fifty lines whose stored name (160), generic name (200) and sale unit (80) are all 3-byte UTF-8 characters reach
 * about 74 KB, so the detail bound is 128 KiB rather than Ticket 33's 64 KiB.
 */
const maxDetailBytes = 128 * 1024;
const maxHistoryEntries = 50;

const isOrderType = (value: unknown): value is OrderType => value === 'GUEST' || value === 'ACCOUNT';
const isReviewState = (value: unknown): value is ReviewState => value === 'PENDING' || value === 'NOT_REQUIRED';
const isOutcome = (value: unknown): value is RegenerationOutcome => value === 'VERIFIED' || value === 'NOT_VERIFIED';
const isVersion = (value: unknown): value is number => isCount(value, 1) && value <= 2_147_483_647;
const guestPasswordPattern = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/;
const commandIdPattern = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** `guestAccess` (plan D9): exactly `{credentialVersion}` for a guest Order, `null` for an account Order. */
function projectGuestAccess(value: unknown, orderType: OrderType): StaffOrderDetail['guestAccess'] | undefined {
  if (orderType === 'ACCOUNT') return value === null ? null : undefined;
  return keys(value, ['credentialVersion']) && isVersion(value.credentialVersion)
    ? { credentialVersion: value.credentialVersion } : undefined;
}

/** A queue page (plan §4.2): exact keys, at most `size` items, each with known enums (method `COD` or `ONLINE`) and a 2-decimal total. */
export function projectStaffOrderPage(body: unknown): StaffOrderPage | undefined {
  if (!keys(body, ['items', 'page', 'size', 'totalItems']) || !isCount(body.page) || !isCount(body.size, 1)
    || !isCount(body.totalItems) || !Array.isArray(body.items) || body.items.length > body.size) return undefined;
  const items: StaffOrderItem[] = [];
  for (const item of body.items) {
    if (!keys(item, ['id', 'trackingNumber', 'placedAt', 'orderType', 'status', 'review', 'paymentMethod', 'total'])
      || !isOrderId(item.id) || !isTrackingNumber(item.trackingNumber) || !isInstant(item.placedAt)
      || !isOrderType(item.orderType) || !isOrderStatus(item.status) || !isReviewState(item.review)
      || !isPaymentMethod(item.paymentMethod) || !isMoney(item.total)) return undefined;
    items.push({
      id: item.id, trackingNumber: item.trackingNumber, placedAt: item.placedAt, orderType: item.orderType,
      status: item.status, review: item.review, paymentMethod: item.paymentMethod, total: item.total,
    });
  }
  return { items, page: body.page, size: body.size, totalItems: body.totalItems };
}

function projectLine(line: unknown): StaffOrderLine | undefined {
  if (!keys(line, ['name', 'genericName', 'saleUnit', 'quantity', 'unitPrice', 'lineTotal', 'requiresReview'])
    || !boundedText(line.name, 160) || (line.genericName !== null && !boundedText(line.genericName, 200))
    || !boundedText(line.saleUnit, 80) || !isCount(line.quantity, 1) || line.quantity > 99 || !isMoney(line.unitPrice)
    || !isMoney(line.lineTotal) || typeof line.requiresReview !== 'boolean') return undefined;
  return {
    name: line.name, genericName: line.genericName, saleUnit: line.saleUnit, quantity: line.quantity,
    unitPrice: line.unitPrice, lineTotal: line.lineTotal, requiresReview: line.requiresReview,
  };
}

function projectEvent(entry: unknown): StaffOrderEvent | undefined {
  if (!keys(entry, ['status', 'at', 'actor']) || !isOrderStatus(entry.status) || !isInstant(entry.at)
    || (entry.actor !== null && !boundedText(entry.actor, 50))) return undefined;
  return { status: entry.status, at: entry.at, actor: entry.actor };
}

/**
 * The staff detail (plan §4.3): exact keys at every level, known enums, payment `COD` or `ONLINE` with `NOT_COLLECTED`, 1–50 lines, the
 * Order's own delivery snapshot and a history of 1–50 entries that starts with the placement; otherwise undefined.
 */
export function projectStaffOrderDetail(body: unknown): StaffOrderDetail | undefined {
  if (!keys(body, ['id', 'trackingNumber', 'version', 'orderType', 'status', 'review', 'payment', 'placedAt', 'lines',
    'summary', 'delivery', 'history', 'guestAccess'])
    || !isOrderId(body.id) || !isTrackingNumber(body.trackingNumber) || !isCount(body.version)
    || !isOrderType(body.orderType) || !isOrderStatus(body.status) || !isReviewState(body.review)
    || !keys(body.payment, ['method', 'state']) || !isPaymentMethod(body.payment.method) || body.payment.state !== 'NOT_COLLECTED'
    || !isInstant(body.placedAt) || !Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 50
    || !keys(body.summary, ['items', 'saving', 'deliveryFee', 'total']) || !Array.isArray(body.history)
    || body.history.length < 1 || body.history.length > maxHistoryEntries) return undefined;
  const lines = body.lines.map(projectLine);
  const history = body.history.map(projectEvent);
  const summary = projectSummary(body.summary);
  const delivery = projectDelivery(body.delivery);
  const guestAccess = projectGuestAccess(body.guestAccess, body.orderType);
  if (lines.some((line) => !line) || history.some((entry) => !entry) || history[0]?.status !== 'PLACED' || !summary
    || !delivery || guestAccess === undefined) return undefined;
  return {
    id: body.id, trackingNumber: body.trackingNumber, version: body.version, orderType: body.orderType,
    status: body.status, review: body.review, payment: { method: body.payment.method, state: 'NOT_COLLECTED' }, placedAt: body.placedAt,
    lines: lines as StaffOrderLine[], summary, delivery, history: history as StaffOrderEvent[], guestAccess,
  };
}

/**
 * A regeneration answer (plan section 4): exact keys, a known outcome, and a password only in a fresh `VERIFIED`
 * answer, in the generated display form; otherwise undefined.
 */
export function projectGuestPasswordResult(body: unknown): GuestPasswordResult | undefined {
  if (!keys(body, ['commandId', 'outcome', 'recordedAt', 'credentialVersion', 'password', 'replayed'])
    || typeof body.commandId !== 'string' || !commandIdPattern.test(body.commandId) || !isOutcome(body.outcome)
    || !isInstant(body.recordedAt) || !isVersion(body.credentialVersion) || typeof body.replayed !== 'boolean')
    return undefined;
  const fresh = body.outcome === 'VERIFIED' && !body.replayed;
  const password = typeof body.password === 'string' && guestPasswordPattern.test(body.password) ? body.password : null;
  if (fresh ? password === null : body.password !== null) return undefined;
  return {
    commandId: body.commandId, outcome: body.outcome, recordedAt: body.recordedAt,
    credentialVersion: body.credentialVersion, password, replayed: body.replayed,
  };
}

/**
 * `GET /api/staff/orders?status={status}&page={page}` (no `status` for `ALL`). The count and the page are read in one
 * snapshot, so the item count must agree with `totalItems`, and a filtered page lists only its status.
 */
export function loadStaffOrderPage(session: Session, filter: StaffOrderFilter, page: number): Promise<StaffOrderPage> {
  const query = filter === 'ALL' ? `?page=${page}` : `?status=${filter}&page=${page}`;
  return session.authenticatedFetch(`${path}${query}`, { method: 'GET' }, async (response) => {
    if (response.status !== 200) throw await boundedError(response);
    const loaded = projectStaffOrderPage(await readJsonResponse(response));
    if (!loaded || loaded.page !== page
      || loaded.items.length !== Math.min(loaded.size, Math.max(0, loaded.totalItems - page * loaded.size))
      || (filter !== 'ALL' && loaded.items.some((item) => item.status !== filter))) throw invalidResponse(response.status);
    return loaded;
  });
}

/** Reads a detail or confirm answer for `orderId`: a `200` detail of that Order, or the bounded error. */
async function readDetail(response: Response, orderId: string): Promise<StaffOrderDetail> {
  if (response.status !== 200) throw await boundedError(response);
  const order = projectStaffOrderDetail(await readJsonResponse(response, maxDetailBytes));
  if (!order || order.id !== orderId) throw invalidResponse(response.status);
  return order;
}

/**
 * `GET /api/staff/orders/{orderId}`; a malformed id is `notFound` without a request. A `404` body is read to its end
 * (bounded, then discarded) so the request completes.
 */
export async function loadStaffOrderDetail(session: Session, orderId: string): Promise<StaffOrderDetailResult> {
  if (!isOrderId(orderId)) return { kind: 'notFound' };
  return session.authenticatedFetch(`${path}/${orderId}`, { method: 'GET' }, async (response) => {
    if (response.status === 404) {
      await boundedError(response);
      return { kind: 'notFound' };
    }
    return { kind: 'found', order: await readDetail(response, orderId) };
  });
}

/**
 * `POST /api/staff/orders/{orderId}/confirm` with exactly `{"version": n}`: the Confirmed detail, or the bounded error
 * (every refused confirm is `409 STALE_UPDATE`, plan D7). `orderId` is a loaded detail's id. Never retried here: a lost
 * answer may have committed.
 */
export function confirmStaffOrder(session: Session, orderId: string, version: number): Promise<StaffOrderDetail> {
  return session.authenticatedFetch(`${path}/${orderId}/confirm`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version }),
  }, (response) => readDetail(response, orderId));
}

/**
 * `POST /api/staff/orders/{orderId}/guest-password` with exactly the command (Ticket 45): its answer for this command
 * id, or the bounded error. Never retried here: the caller resends the same command after an uncertain failure, which
 * the server replays without the password.
 */
export function regenerateGuestPassword(session: Session, orderId: string, command: GuestPasswordCommand)
  : Promise<GuestPasswordResult> {
  const { commandId, credentialVersion, methods, outcome, note } = command;
  return session.authenticatedFetch(`${path}/${orderId}/guest-password`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ commandId, credentialVersion, methods, outcome, note }),
  }, async (response) => {
    if (response.status !== 200) throw await boundedError(response);
    const result = projectGuestPasswordResult(await readJsonResponse(response));
    if (!result || result.commandId.toLowerCase() !== commandId.toLowerCase()) throw invalidResponse(response.status);
    return result;
  });
}
