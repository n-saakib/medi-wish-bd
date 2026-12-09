import { boundedError, boundedText, invalidResponse, readJsonResponse } from './api';
import { keys } from './addresses';
import { isMoney } from './checkout';
import { isCount, isOrderId, isTrackingNumber, projectDelivery } from './orders';
import type { SessionClient } from './session';

/** The delivery list's tabs (Ticket 40 D15): Ready to pick up, then On the way. */
export const deliveryStatuses = ['READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY'] as const;
export type DeliveryStatus = typeof deliveryStatuses[number];
/** One product line as the delivery person sees it: no prices, no generic name (D14). */
export type DeliveryLine = { name: string; saleUnit: string; quantity: number };
/**
 * One assigned Order (Ticket 40 D14, §4.4): only what delivery needs. `pickupAllowed` is false for a Ready Order whose
 * review is not approved (OD10, no review detail) and always once Out for delivery; `cashToCollect` is the Order total
 * (OD9, COD only).
 */
export type DeliveryOrder = {
  id: string; trackingNumber: string; version: number; status: DeliveryStatus; pickupAllowed: boolean;
  recipientName: string; mobile: string; addressLine: string; city: string; lines: DeliveryLine[]; cashToCollect: string;
};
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
  'city', 'lines', 'cashToCollect'];

const isDeliveryStatus = (value: unknown): value is DeliveryStatus => deliveryStatuses.includes(value as DeliveryStatus);

function projectLine(line: unknown): DeliveryLine | undefined {
  if (!keys(line, ['name', 'saleUnit', 'quantity']) || !boundedText(line.name, 160) || !boundedText(line.saleUnit, 80)
    || !isCount(line.quantity, 1) || line.quantity > 99) return undefined;
  return { name: line.name, saleUnit: line.saleUnit, quantity: line.quantity };
}

/**
 * A delivery item (§4.4): exactly the D14 keys, a lower-case id, a delivery status, no pickup once Out for delivery,
 * the Order's own delivery snapshot rules, 1–50 lines of `{name, saleUnit, quantity}` and a 2-decimal cash amount;
 * otherwise undefined.
 */
export function projectDeliveryOrder(body: unknown): DeliveryOrder | undefined {
  if (!keys(body, itemKeys) || !isOrderId(body.id) || !isTrackingNumber(body.trackingNumber) || !isCount(body.version)
    || !isDeliveryStatus(body.status) || typeof body.pickupAllowed !== 'boolean'
    || (body.status === 'OUT_FOR_DELIVERY' && body.pickupAllowed) || !Array.isArray(body.lines)
    || body.lines.length < 1 || body.lines.length > 50 || !isMoney(body.cashToCollect)) return undefined;
  const contact = projectDelivery({
    recipientName: body.recipientName, mobile: body.mobile, addressLine: body.addressLine, city: body.city,
  });
  const lines = body.lines.map(projectLine);
  if (!contact || lines.some((line) => !line)) return undefined;
  return {
    id: body.id, trackingNumber: body.trackingNumber, version: body.version, status: body.status,
    pickupAllowed: body.pickupAllowed, ...contact, lines: lines as DeliveryLine[], cashToCollect: body.cashToCollect,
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
