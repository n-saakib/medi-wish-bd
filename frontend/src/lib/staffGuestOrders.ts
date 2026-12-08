import { boundedError, boundedText, invalidResponse, readJsonResponse } from './api';
import { keys } from './addresses';
import { isMoney } from './checkout';
import { isMobile } from './identifiers';
import { isCount, isInstant, isOrderId, isOrderStatus, isTrackingNumber, type OrderStatus } from './orders';
import type { SessionClient } from './session';

/** One guest Order row (plan D7): only what identifies the Order; its contents come from the staff detail. */
export type GuestOrderItem = {
  id: string; trackingNumber: string; placedAt: string; recipientName: string; mobile: string; status: OrderStatus;
  total: string;
};
export type GuestOrderPage = { items: GuestOrderItem[]; page: number; size: number; totalItems: number };
/** Normalized filters; an absent key is no filter. */
export type GuestOrderFilters = { mobile?: string; trackingNumber?: string };

type Session = Pick<SessionClient, 'authenticatedFetch'>;

const path = '/api/staff/guest-orders/search';
const maxMobileInputLength = 32;
const maxRecipientLength = 100;

/**
 * A checkout mobile as the API accepts it (plan D4): ASCII only, spaces and hyphens removed, `+` only first, a
 * `+880`/`880` prefix before 10 digits becomes `0`; the result is 11 digits. Otherwise null.
 */
export function normalizeGuestMobile(value: string): string | null {
  if (value.length > maxMobileInputLength || !/^[\x21-\x7e ]*$/.test(value)) return null;
  const stripped = value.replace(/[ -]/g, '');
  const plus = stripped.startsWith('+');
  const digits = plus ? stripped.slice(1) : stripped;
  if (!/^[0-9]+$/.test(digits)) return null;
  const local = /^880[0-9]{10}$/.test(digits) ? `0${digits.slice(3)}` : digits;
  return !(plus && local === digits) && isMobile(local) ? local : null;
}

/** An 11-digit mobile as shown: `01711000000` becomes `+880 1711-000000`. */
export function formatGuestMobile(mobile: string): string {
  return `+880 ${mobile.slice(1, 5)}-${mobile.slice(5)}`;
}

/** A search page (plan §4): exact keys, at most `size` items, each with a known status, an 11-digit mobile and money. */
export function projectGuestOrderPage(body: unknown): GuestOrderPage | undefined {
  if (!keys(body, ['items', 'page', 'size', 'totalItems']) || !isCount(body.page) || !isCount(body.size, 1)
    || !isCount(body.totalItems) || !Array.isArray(body.items) || body.items.length > body.size) return undefined;
  const items: GuestOrderItem[] = [];
  for (const item of body.items) {
    if (!keys(item, ['id', 'trackingNumber', 'placedAt', 'recipientName', 'mobile', 'status', 'total'])
      || !isOrderId(item.id) || !isTrackingNumber(item.trackingNumber) || !isInstant(item.placedAt)
      || !boundedText(item.recipientName, maxRecipientLength) || item.recipientName.length === 0
      || typeof item.mobile !== 'string' || !isMobile(item.mobile) || !isOrderStatus(item.status)
      || !isMoney(item.total)) return undefined;
    items.push({
      id: item.id, trackingNumber: item.trackingNumber, placedAt: item.placedAt, recipientName: item.recipientName,
      mobile: item.mobile, status: item.status, total: item.total,
    });
  }
  return { items, page: body.page, size: body.size, totalItems: body.totalItems };
}

/**
 * `POST /api/staff/guest-orders/search` with the normalized filters (an absent filter is omitted) and `page`. The body
 * keeps mobiles out of URLs; the count and the page come from one snapshot, so the item count must agree with
 * `totalItems`. Failures keep only code and status.
 */
export function searchGuestOrders(session: Session, filters: GuestOrderFilters, page: number): Promise<GuestOrderPage> {
  const body: Record<string, string | number> = { page };
  if (filters.mobile) body.mobile = filters.mobile;
  if (filters.trackingNumber) body.trackingNumber = filters.trackingNumber;
  return session.authenticatedFetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, async (response) => {
    if (response.status !== 200) throw await boundedError(response);
    const loaded = projectGuestOrderPage(await readJsonResponse(response));
    if (!loaded || loaded.page !== page
      || loaded.items.length !== Math.min(loaded.size, Math.max(0, loaded.totalItems - page * loaded.size))
      || (filters.mobile && loaded.items.some((item) => item.mobile !== filters.mobile))
      || (filters.trackingNumber && loaded.items.some((item) => item.trackingNumber !== filters.trackingNumber))) {
      throw invalidResponse(response.status);
    }
    return loaded;
  });
}
