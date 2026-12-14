import { boundedError, boundedText, invalidResponse, readJsonResponse } from './api';
import { keys, safeText } from './addresses';
import { isMoney, projectSummary, trackingNumberPattern, type CheckoutAddress, type OrderSummary } from './checkout';
import { isCalendarDate } from './discounts';
import { noteProblem } from './noteText';
import { isOrderStatus, type OrderStatus } from './orderStatus';
import type { SessionClient } from './session';

export { isOrderStatus, type OrderStatus };

/**
 * What the customer may do about cancelling an Order now (Ticket 38 D3): cancel it (`SELF_SERVICE`), contact support
 * (`SUPPORT`, at or past the Admin's cutoff, or after dispatch), wait for the open request to stop the parcel (`REQUESTED`,
 * Ticket 43) or nothing (`NONE`, a finished Order).
 */
export type CancellationOption = 'SELF_SERVICE' | 'SUPPORT' | 'REQUESTED' | 'NONE';
export type OrderListItem = { id: string; trackingNumber: string; status: OrderStatus; placedAt: string; total: string };
export type OrderPage = { items: OrderListItem[]; page: number; size: number; totalItems: number };
/**
 * One Order line (Ticket 39): `quantity` is the current quantity, 0 for a line removed with the customer's agreement, and
 * `originalQuantity` the placed one.
 */
export type OrderLine = {
  name: string; saleUnit: string; quantity: number; originalQuantity: number; unitPrice: string; lineTotal: string;
};
/** The Order's money (Ticket 39): the current figures, and `originalTotal` the total as placed. */
export type RevisedSummary = OrderSummary & { originalTotal: string };
/** The customer's view of a refund request (Ticket 35 A6): `REQUESTED` while staff have not decided it; Ticket 36 adds `REFUNDED`. */
export type CustomerRefundState = 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'REFUNDED';
/**
 * The latest visible refund request: `amount` is the approved amount (exactly when `APPROVED`) or the refunded amount
 * (when `REFUNDED`), `reason` the customer's own text (null for an excess-cash request), `decisionReason` the staff reason
 * (exactly when `REJECTED`), `earlierRejectionReason` the reason of the rejection that opened this excess-cash request
 * (Q22b), otherwise null, and `refundedOn` (Ticket 36 A4) the date the money was handed back, exactly when `REFUNDED`.
 */
export type CustomerRefund = {
  state: CustomerRefundState; amount: string | null; reason: string | null; decisionReason: string | null;
  requestedAt: string; earlierRejectionReason: string | null; refundedOn: string | null;
};
/**
 * Ticket 35 A6 and Ticket 36 A4: what the customer paid in cash, how much of it was refunded (`0.00` when nothing was),
 * whether a refund may be requested now, and the latest request.
 */
export type CustomerPayment = { paid: string | null; refunded: string; canRequestRefund: boolean; refund: CustomerRefund | null };
export type OrderDetail = {
  id: string; trackingNumber: string; status: OrderStatus; cancellation: CancellationOption; paymentMethod: 'COD';
  placedAt: string; lines: OrderLine[]; summary: RevisedSummary; delivery: CheckoutAddress; payment: CustomerPayment;
};
/** A guest's tracked Order (Ticket 30 plan D11): Ticket 33's detail without the internal `id`. */
export type TrackedOrder = Omit<OrderDetail, 'id'>;
/** A detail read: the Order, or `notFound` for a malformed id or a `404` (another User's, a guest or no such Order). */
export type OrderDetailResult = { kind: 'found'; order: OrderDetail } | { kind: 'notFound' };

type Session = Pick<SessionClient, 'authenticatedFetch'>;

const path = '/api/user/me/orders';
const orderIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const maxTimestampLength = 40;
/** Fifty lines can pass the default 16 KiB success-body bound. */
export const maxDetailBytes = 64 * 1024;

/** Whether `value` is an Order id as the API prints it: a lower-case canonical UUID. */
export function isOrderId(value: unknown): value is string {
  return typeof value === 'string' && orderIdPattern.test(value);
}

export const isCount = (value: unknown, minimum = 0): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
/** An ISO-8601 instant of at most 40 characters that `Date.parse` reads. */
export const isInstant = (value: unknown): value is string =>
  boundedText(value, maxTimestampLength) && !Number.isNaN(Date.parse(value));
export const isTrackingNumber = (value: unknown): value is string => typeof value === 'string' && trackingNumberPattern.test(value);
/**
 * Whether `option` fits `status` (Ticket 38 D3): a finished Order offers `NONE`, only a pre-dispatch Order offers
 * `SELF_SERVICE`, and every other Order offers `SUPPORT`, or `REQUESTED` (Ticket 43 D9) while a Cancellation Request is open.
 */
function cancellationFits(status: OrderStatus, option: CancellationOption): boolean {
  if (status === 'DELIVERED' || status === 'RETURNED' || status === 'CANCELLED') return option === 'NONE';
  if (status === 'PLACED' || status === 'CONFIRMED' || status === 'READY_FOR_DELIVERY') {
    return option === 'SELF_SERVICE' || option === 'SUPPORT';
  }
  return option === 'SUPPORT' || option === 'REQUESTED';
}
/**
 * The customer status chip class (Ticket 41 D20, OD7): success for Delivered, warn for a failed attempt, danger for a
 * Cancelled or Returned Order, info otherwise. The chip holds its text, so status is not shown by colour alone.
 */
export const orderStatusChipClass = (status: OrderStatus): string =>
  status === 'DELIVERED' ? 'chip chip-success' : status === 'FAILED_DELIVERY' ? 'chip chip-warn'
    : status === 'CANCELLED' || status === 'RETURNED' ? 'chip chip-danger' : 'chip chip-info';

/** One tracker step's state (Ticket 41 D21). */
export type ProgressStepState = 'done' | 'current' | 'todo';
/** The tracker's five steps: Placed, Confirmed, Ready, On the way, Delivered. */
export const progressStepCount = 5;
const currentStep: Partial<Record<OrderStatus, number>> = {
  PLACED: 0, CONFIRMED: 1, READY_FOR_DELIVERY: 2, OUT_FOR_DELIVERY: 3, FAILED_DELIVERY: 3,
};

/**
 * The customer tracker's five step states for `status` (Ticket 41 D21, OD7): earlier steps `done`, the status's own
 * step `current` (a failed attempt keeps step 4, "On the way", current), later steps `todo`; Delivered has all five
 * `done`; `null` (no tracker) for Cancelled and Returned. Pure.
 */
export function progressSteps(status: OrderStatus): ProgressStepState[] | null {
  if (status === 'CANCELLED' || status === 'RETURNED') return null;
  const current = currentStep[status] ?? progressStepCount;
  return Array.from({ length: progressStepCount }, (_, index) => (index < current ? 'done' : index === current ? 'current' : 'todo'));
}

/** A list page (plan §4.2): exact keys, at most `size` items, each with a known status and a 2-decimal total; otherwise undefined. */
export function projectOrderPage(body: unknown): OrderPage | undefined {
  if (!keys(body, ['items', 'page', 'size', 'totalItems']) || !isCount(body.page) || !isCount(body.size, 1)
    || !isCount(body.totalItems) || !Array.isArray(body.items) || body.items.length > body.size) return undefined;
  const items: OrderListItem[] = [];
  for (const item of body.items) {
    if (!keys(item, ['id', 'trackingNumber', 'status', 'placedAt', 'total']) || !isOrderId(item.id)
      || !isTrackingNumber(item.trackingNumber) || !isOrderStatus(item.status) || !isInstant(item.placedAt) || !isMoney(item.total)) {
      return undefined;
    }
    items.push({ id: item.id, trackingNumber: item.trackingNumber, status: item.status, placedAt: item.placedAt, total: item.total });
  }
  return { items, page: body.page, size: body.size, totalItems: body.totalItems };
}

/** Whole minor units (paisa) of a 2-decimal money string; BigInt, so no money passes through floating point. */
export function moneyMinor(money: string): bigint {
  const [whole, fraction = ''] = money.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

/**
 * Whether a line's figures fit a revision (Ticket 39 D5): the quantity is 0 to the placed quantity (1 to 99), and a
 * removed line totals `0.00`. Pure.
 */
export function revisedQuantityFits(quantity: unknown, originalQuantity: unknown, lineTotal: unknown): boolean {
  return isCount(originalQuantity, 1) && originalQuantity <= 99 && isCount(quantity) && quantity <= originalQuantity
    && (quantity > 0 || lineTotal === '0.00');
}

function projectLine(line: unknown): OrderLine | undefined {
  if (!keys(line, ['name', 'saleUnit', 'quantity', 'originalQuantity', 'unitPrice', 'lineTotal'])
    || !boundedText(line.name, 160) || !boundedText(line.saleUnit, 80)
    || !revisedQuantityFits(line.quantity, line.originalQuantity, line.lineTotal) || !isMoney(line.unitPrice)
    || !isMoney(line.lineTotal)) return undefined;
  return {
    name: line.name, saleUnit: line.saleUnit, quantity: line.quantity as number, originalQuantity: line.originalQuantity as number,
    unitPrice: line.unitPrice, lineTotal: line.lineTotal,
  };
}

/**
 * The Order's money of the customer, guest and staff views (Ticket 39 C14): exactly the four figures of the placement
 * answer plus `originalTotal`, the total as placed, which the current `total` never exceeds; otherwise undefined.
 */
export function projectRevisedSummary(value: unknown): RevisedSummary | undefined {
  if (!keys(value, ['items', 'saving', 'deliveryFee', 'total', 'originalTotal']) || !isMoney(value.originalTotal)) return undefined;
  const summary = projectSummary(value);
  return summary && moneyMinor(summary.total) <= moneyMinor(value.originalTotal)
    ? { ...summary, originalTotal: value.originalTotal } : undefined;
}

/** An Order's own delivery snapshot: exact keys, safe bounded text and an 11-digit mobile; otherwise undefined. */
export function projectDelivery(value: unknown): CheckoutAddress | undefined {
  if (!keys(value, ['recipientName', 'mobile', 'addressLine', 'city']) || !safeText(value.recipientName, 100)
    || typeof value.mobile !== 'string' || !/^[0-9]{11}$/.test(value.mobile) || !safeText(value.addressLine, 200)
    || !safeText(value.city, 60)) return undefined;
  return { recipientName: value.recipientName, mobile: value.mobile, addressLine: value.addressLine, city: value.city };
}

const trackedOrderKeys = [
  'trackingNumber', 'status', 'cancellation', 'paymentMethod', 'placedAt', 'lines', 'summary', 'delivery', 'payment',
];

/** Whole minor units of a 2-decimal money string (already checked by `isMoney`). */
const minorUnits = (money: string): bigint => BigInt(money.replace('.', ''));
const refundStates: readonly unknown[] = ['REQUESTED', 'APPROVED', 'REJECTED', 'REFUNDED'];
/** A stored reason: the shared note rule (1-500 units after strip) and already stripped, as the server stores it. */
const isReason = (value: unknown): value is string => typeof value === 'string' && noteProblem(value) === null;

function projectRefund(value: unknown): CustomerRefund | undefined {
  if (!keys(value, ['state', 'amount', 'reason', 'decisionReason', 'requestedAt', 'earlierRejectionReason', 'refundedOn'])
    || !refundStates.includes(value.state) || !isInstant(value.requestedAt)
    || (value.amount !== null && !isMoney(value.amount)) || (value.reason !== null && !isReason(value.reason))
    || (value.refundedOn !== null && !isCalendarDate(value.refundedOn))
    || (value.decisionReason !== null && !isReason(value.decisionReason))
    || (value.earlierRejectionReason !== null && !isReason(value.earlierRejectionReason))) return undefined;
  const state = value.state as CustomerRefundState;
  if ((state === 'APPROVED' || state === 'REFUNDED') !== (value.amount !== null) || (state === 'REJECTED') !== (value.decisionReason !== null)
    || (state === 'REFUNDED') !== (value.refundedOn !== null)
    || (value.earlierRejectionReason !== null && (state !== 'REQUESTED' || value.reason !== null))) return undefined;
  return {
    state, amount: value.amount as string | null, reason: value.reason as string | null,
    decisionReason: value.decisionReason as string | null, requestedAt: value.requestedAt,
    earlierRejectionReason: value.earlierRejectionReason as string | null, refundedOn: value.refundedOn as string | null,
  };
}

/**
 * The customer `payment` (Ticket 35 A6, Ticket 36 A4): exact keys and the consistency rules in minor units. `refunded` is a
 * money string; above zero it needs `paid` and is at most `paid` (a recorded refund keeps the collection active).
 * `canRequestRefund` needs cash left (`paid` above `refunded`) and no open request (`REJECTED` or `REFUNDED` or none); an
 * approved amount is above zero and at most `paid` less `refunded`; a refunded amount is at most `refunded`; `paid` may be
 * null beside a `REQUESTED` or `REJECTED` request that outlived a void. Otherwise undefined.
 */
function projectCustomerPayment(value: unknown): CustomerPayment | undefined {
  if (!keys(value, ['paid', 'refunded', 'canRequestRefund', 'refund'])) return undefined;
  if ((value.paid !== null && !isMoney(value.paid)) || !isMoney(value.refunded) || typeof value.canRequestRefund !== 'boolean') {
    return undefined;
  }
  const refund = value.refund === null ? null : projectRefund(value.refund);
  if (refund === undefined) return undefined;
  const paid = value.paid as string | null;
  const refunded = minorUnits(value.refunded);
  if (refunded > 0n && (paid === null || refunded > minorUnits(paid))) return undefined;
  if (value.canRequestRefund && (paid === null || minorUnits(paid) <= refunded
    || (refund !== null && refund.state !== 'REJECTED' && refund.state !== 'REFUNDED'))) return undefined;
  if (refund?.state === 'APPROVED' && (paid === null || minorUnits(refund.amount as string) === 0n
    || minorUnits(refund.amount as string) > minorUnits(paid) - refunded)) return undefined;
  if (refund?.state === 'REFUNDED' && (minorUnits(refund.amount as string) === 0n || minorUnits(refund.amount as string) > refunded)) {
    return undefined;
  }
  return { paid, refunded: value.refunded, canRequestRefund: value.canRequestRefund, refund };
}

/**
 * The checks shared by both detail views: a known status with a fitting cancellation option (Ticket 38), `COD` only,
 * 1–50 stored lines, then summary, delivery and the Ticket 35 `payment`.
 */
function projectOrderContents(body: Record<string, unknown>): TrackedOrder | undefined {
  if (!isTrackingNumber(body.trackingNumber) || !isOrderStatus(body.status)
    || (body.cancellation !== 'SELF_SERVICE' && body.cancellation !== 'SUPPORT' && body.cancellation !== 'REQUESTED'
      && body.cancellation !== 'NONE')
    || !cancellationFits(body.status, body.cancellation)
    || body.paymentMethod !== 'COD' || !isInstant(body.placedAt) || !Array.isArray(body.lines)
    || body.lines.length < 1 || body.lines.length > 50) return undefined;
  const lines = body.lines.map(projectLine);
  const summary = projectRevisedSummary(body.summary);
  const delivery = projectDelivery(body.delivery);
  const payment = projectCustomerPayment(body.payment);
  if (lines.some((line) => !line) || !summary || !delivery || !payment) return undefined;
  return {
    trackingNumber: body.trackingNumber, status: body.status, cancellation: body.cancellation, paymentMethod: 'COD',
    placedAt: body.placedAt, lines: lines as OrderLine[], summary, delivery, payment,
  };
}

/** An Order's details (plan §4.3): exact keys, a known status, `COD` only, 1–50 stored lines; otherwise undefined. */
export function projectOrderDetail(body: unknown): OrderDetail | undefined {
  if (!keys(body, ['id', ...trackedOrderKeys]) || !isOrderId(body.id)) return undefined;
  const order = projectOrderContents(body);
  return order && { id: body.id, ...order };
}

/** A guest's tracked Order (Ticket 30 §4.3): the detail checks with exactly the D11 keys, so an `id` is refused. */
export function projectTrackedOrder(body: unknown): TrackedOrder | undefined {
  return keys(body, trackedOrderKeys) ? projectOrderContents(body) : undefined;
}

/**
 * `GET /api/user/me/orders?page={page}`: this account's Orders, newest first, 20 per page. The count and the page are
 * read in one snapshot, so the item count must agree with `totalItems` for the page asked for.
 */
export function loadOrderPage(session: Session, page: number): Promise<OrderPage> {
  return session.authenticatedFetch(`${path}?page=${page}`, { method: 'GET' }, async (response) => {
    if (response.status !== 200) throw await boundedError(response);
    const loaded = projectOrderPage(await readJsonResponse(response));
    if (!loaded || loaded.page !== page
      || loaded.items.length !== Math.min(loaded.size, Math.max(0, loaded.totalItems - page * loaded.size))) {
      throw invalidResponse(response.status);
    }
    return loaded;
  });
}

/**
 * `GET /api/user/me/orders/{orderId}`; a malformed id is `notFound` without a request. A `404` body is read to its end
 * (bounded, then discarded) so the request completes instead of leaving its connection waiting on an unread body.
 */
export async function loadOrderDetail(session: Session, orderId: string): Promise<OrderDetailResult> {
  if (!isOrderId(orderId)) return { kind: 'notFound' };
  return session.authenticatedFetch(`${path}/${orderId}`, { method: 'GET' }, async (response) => {
    if (response.status === 404) {
      await boundedError(response);
      return { kind: 'notFound' };
    }
    if (response.status !== 200) throw await boundedError(response);
    const order = projectOrderDetail(await readJsonResponse(response, maxDetailBytes));
    if (!order || order.id !== orderId) throw invalidResponse(response.status);
    return { kind: 'found', order };
  });
}

/**
 * `POST /api/user/me/orders/{orderId}/cancel` with exactly `{}` (Ticket 38 D5: no version; the server re-checks the
 * status and the current cutoff): the cancelled detail, or `notFound` for a malformed id or a `404`. A refused cancel is
 * `409 STALE_UPDATE`, thrown with the bounded error. Never retried here: a lost answer may have committed.
 */
export async function cancelOrder(session: Session, orderId: string): Promise<OrderDetailResult> {
  if (!isOrderId(orderId)) return { kind: 'notFound' };
  return session.authenticatedFetch(`${path}/${orderId}/cancel`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  }, async (response) => {
    if (response.status === 404) {
      await boundedError(response);
      return { kind: 'notFound' };
    }
    if (response.status !== 200) throw await boundedError(response);
    const order = projectOrderDetail(await readJsonResponse(response, maxDetailBytes));
    if (!order || order.id !== orderId) throw invalidResponse(response.status);
    return { kind: 'found', order };
  });
}

/**
 * `POST /api/user/me/orders/{orderId}/refund-request` with exactly `{"reason"}` (Ticket 35 A1, A2): the Order's detail
 * with the request, or the bounded error (`409 STALE_UPDATE` when nothing is refundable). `reason` is the caller's
 * stripped text that `noteProblem` accepted. Idempotent on the server (an open request is answered as it is), so a
 * lost answer is sent again; never retried here. The answer is read with the 64 KiB detail bound.
 */
export function requestRefund(session: Session, orderId: string, reason: string): Promise<OrderDetail> {
  return session.authenticatedFetch(`${path}/${orderId}/refund-request`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }),
  }, async (response) => {
    if (response.status !== 200) throw await boundedError(response);
    const order = projectOrderDetail(await readJsonResponse(response, maxDetailBytes));
    if (!order || order.id !== orderId) throw invalidResponse(response.status);
    return order;
  });
}
