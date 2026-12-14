import { boundedError, boundedText, invalidResponse, readJsonResponse } from './api';
import { keys } from './addresses';
import { isMoney } from './checkout';
import { noteProblem } from './noteText';
import { isCount, isInstant, isOrderId, isTrackingNumber, projectDelivery } from './orders';
import type { SessionClient } from './session';

/** The delivery list's tabs in page order (Ticket 41 D17): To deliver (`OUT_FOR_DELIVERY`, the default), then Ready to pick up. */
export const deliveryStatuses = ['OUT_FOR_DELIVERY', 'READY_FOR_DELIVERY'] as const;
export type DeliveryStatus = typeof deliveryStatuses[number];
/** One product line as the delivery person sees it: no prices, no generic name (D14). */
export type DeliveryLine = { name: string; saleUnit: string; quantity: number };
/** The Order's latest failed delivery attempt (Ticket 41 D13), whoever recorded it: its time and note. */
export type PreviousAttempt = { at: string; note: string };
/**
 * One assigned Order (Ticket 40 D14, §4.4): only what delivery needs. `pickupAllowed` is false for a Ready Order whose
 * review is not approved (OD10, no review detail) and always once Out for delivery; `cashToCollect` is the Order total
 * (OD9, COD only); `previousAttempt` is null until a delivery attempt has failed (Ticket 41 §4.2);
 * `cancellationRequested` (Ticket 43 D11) is true only for an Out Order with a Cancellation Request, and never in a
 * command answer for `DELIVERED` or `FAILED_DELIVERY`. A command answer may carry `DELIVERED` or `FAILED_DELIVERY`; a
 * list item is only Ready or Out.
 */
export type DeliveryOrder = {
  id: string; trackingNumber: string; version: number; status: DeliveryStatus | OutcomeStatus; pickupAllowed: boolean;
  recipientName: string; mobile: string; addressLine: string; city: string; lines: DeliveryLine[]; cashToCollect: string;
  previousAttempt: PreviousAttempt | null; cancellationRequested: boolean;
};
/** The status a delivery outcome command answers with (Ticket 41 §4.2). */
export type OutcomeStatus = 'DELIVERED' | 'FAILED_DELIVERY';
export type DeliveryOrderPage = { items: DeliveryOrder[]; page: number; size: number; totalItems: number };

type Session = Pick<SessionClient, 'authenticatedFetch'>;

const path = '/api/delivery/orders';
/**
 * Fifty lines whose name (160) and sale unit (80) are 3-byte UTF-8 characters reach about 38 KB per item, so an item is
 * bounded at 64 KiB and a page of twenty at twenty times that.
 */
const maxItemBytes = 64 * 1024;
const maxPageBytes = 20 * maxItemBytes;
const itemKeys = ['id', 'trackingNumber', 'version', 'status', 'pickupAllowed', 'recipientName', 'mobile', 'addressLine',
  'city', 'lines', 'cashToCollect', 'previousAttempt', 'cancellationRequested'];

const isDeliveryStatus = (value: unknown): value is DeliveryStatus => deliveryStatuses.includes(value as DeliveryStatus);

function projectLine(line: unknown): DeliveryLine | undefined {
  if (!keys(line, ['name', 'saleUnit', 'quantity']) || !boundedText(line.name, 160) || !boundedText(line.saleUnit, 80)
    || !isCount(line.quantity, 1) || line.quantity > 99) return undefined;
  return { name: line.name, saleUnit: line.saleUnit, quantity: line.quantity };
}

/**
 * `previousAttempt` (Ticket 41 D13): null, or exactly `{at, note}` with an instant and a note the shared note check
 * accepts; otherwise undefined.
 */
function projectPreviousAttempt(value: unknown): PreviousAttempt | null | undefined {
  if (value === null) return null;
  return keys(value, ['at', 'note']) && isInstant(value.at) && typeof value.note === 'string'
    && noteProblem(value.note) === null ? { at: value.at, note: value.note } : undefined;
}

/**
 * A delivery list item (§4.4): exactly the D14 keys, `previousAttempt` and `cancellationRequested`, a lower-case id, a
 * delivery status, no pickup once Out for delivery, a request only while Out, the Order's own delivery snapshot rules,
 * 1–50 lines of `{name, saleUnit, quantity}` and a 2-decimal cash amount; otherwise undefined.
 */
export function projectDeliveryOrder(body: unknown): DeliveryOrder | undefined {
  return isRecord(body) && isDeliveryStatus(body.status) ? projectItem(body) : undefined;
}

/**
 * A command answer (Ticket 41 §4.2): the same keys as a list item, with exactly the status `status`, no pickup allowed
 * and the version the command was sent at plus one; a Failed answer carries the attempt just recorded as its
 * `previousAttempt`. Otherwise undefined.
 */
export function projectOutcomeAnswer(body: unknown, status: OutcomeStatus, sentVersion: number): DeliveryOrder | undefined {
  if (!isRecord(body) || body.status !== status || body.version !== sentVersion + 1) return undefined;
  const item = projectItem(body);
  return item && (status === 'DELIVERED' || item.previousAttempt !== null) ? item : undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

function projectItem(body: Record<string, unknown>): DeliveryOrder | undefined {
  if (!keys(body, itemKeys) || !isOrderId(body.id) || !isTrackingNumber(body.trackingNumber) || !isCount(body.version)
    || (body.status !== 'DELIVERED' && body.status !== 'FAILED_DELIVERY' && !isDeliveryStatus(body.status))
    || typeof body.pickupAllowed !== 'boolean' || (body.status !== 'READY_FOR_DELIVERY' && body.pickupAllowed)
    || typeof body.cancellationRequested !== 'boolean' || (body.cancellationRequested && body.status !== 'OUT_FOR_DELIVERY')
    || !Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 50 || !isMoney(body.cashToCollect)) {
    return undefined;
  }
  const previousAttempt = projectPreviousAttempt(body.previousAttempt);
  const contact = projectDelivery({
    recipientName: body.recipientName, mobile: body.mobile, addressLine: body.addressLine, city: body.city,
  });
  const lines = body.lines.map(projectLine);
  if (!contact || lines.some((line) => !line) || previousAttempt === undefined) return undefined;
  return {
    id: body.id, trackingNumber: body.trackingNumber, version: body.version, status: body.status,
    pickupAllowed: body.pickupAllowed, ...contact, lines: lines as DeliveryLine[], cashToCollect: body.cashToCollect,
    previousAttempt, cancellationRequested: body.cancellationRequested,
  };
}

/** A delivery page (§4.4): exact keys, at most `size` items, each a delivery item; otherwise undefined. */
export function projectDeliveryOrderPage(body: unknown): DeliveryOrderPage | undefined {
  if (!keys(body, ['items', 'page', 'size', 'totalItems']) || !isCount(body.page) || !isCount(body.size, 1)
    || !isCount(body.totalItems) || !Array.isArray(body.items) || body.items.length > body.size) return undefined;
  const items = body.items.map(projectDeliveryOrder);
  if (items.some((item) => !item)) return undefined;
  return { items: items as DeliveryOrder[], page: body.page, size: body.size, totalItems: body.totalItems };
}

/**
 * `GET /api/delivery/orders?status={status}&page={page}` (D4, D15): the caller's own assignments in `status`. The item
 * count must agree with `totalItems` for the page asked for, and every item must have the tab's status.
 */
export function loadDeliveryOrders(session: Session, status: DeliveryStatus, page: number): Promise<DeliveryOrderPage> {
  return session.authenticatedFetch(`${path}?status=${status}&page=${page}`, { method: 'GET' }, async (response) => {
    if (response.status !== 200) throw await boundedError(response);
    const loaded = projectDeliveryOrderPage(await readJsonResponse(response, maxPageBytes));
    if (!loaded || loaded.page !== page
      || loaded.items.length !== Math.min(loaded.size, Math.max(0, loaded.totalItems - page * loaded.size))
      || loaded.items.some((item) => item.status !== status)) throw invalidResponse(response.status);
    return loaded;
  });
}

/**
 * `POST /api/delivery/orders/{orderId}/pickup` with exactly `{"version": n}` (D16): the picked-up item, or the bounded
 * error (`404` outside the caller's assignments, `409 STALE_UPDATE` for every other refusal, D11). `orderId` is a loaded
 * item's id. Never retried here: a lost answer may have committed.
 */
export function pickUpDeliveryOrder(session: Session, orderId: string, version: number): Promise<DeliveryOrder> {
  return session.authenticatedFetch(`${path}/${orderId}/pickup`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version }),
  }, async (response) => {
    if (response.status !== 200) throw await boundedError(response);
    const item = projectDeliveryOrder(await readJsonResponse(response, maxItemBytes));
    if (!item || item.id !== orderId) throw invalidResponse(response.status);
    return item;
  });
}

/**
 * `POST /api/delivery/orders/{orderId}/delivered` with exactly `{"version": n}` (Ticket 41 D3): the item as `DELIVERED`
 * at the next version, or the bounded error (`404` outside the caller's assignments, `409 STALE_UPDATE` for every other
 * refusal, D6). Any other answer is `INVALID_RESPONSE`. Never retried here: a lost answer may have committed.
 */
export function recordDelivered(session: Session, orderId: string, version: number): Promise<DeliveryOrder> {
  return session.authenticatedFetch(`${path}/${orderId}/delivered`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version }),
  }, (response) => readOutcome(response, orderId, 'DELIVERED', version));
}

/**
 * `POST /api/delivery/orders/{orderId}/failed` with exactly `{"version": n, "note": "…"}` (Ticket 41 D3, OD2): the item
 * as `FAILED_DELIVERY` at the next version, or the bounded error (`400` for a note the server refuses). `note` is the
 * caller's stripped note that `noteProblem` accepted. Never retried here.
 */
export function recordFailedAttempt(session: Session, orderId: string, version: number, note: string): Promise<DeliveryOrder> {
  return session.authenticatedFetch(`${path}/${orderId}/failed`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version, note }),
  }, (response) => readOutcome(response, orderId, 'FAILED_DELIVERY', version));
}

async function readOutcome(response: Response, orderId: string, status: OutcomeStatus, version: number): Promise<DeliveryOrder> {
  if (response.status !== 200) throw await boundedError(response);
  const item = projectOutcomeAnswer(await readJsonResponse(response, maxItemBytes), status, version);
  if (!item || item.id !== orderId) throw invalidResponse(response.status);
  return item;
}
