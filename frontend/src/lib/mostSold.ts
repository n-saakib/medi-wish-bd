import { keys } from './addresses';
import { boundedError, boundedText, invalidResponse, readJsonResponse } from './api';
import { isCalendarDate } from './discounts';
import { isCount } from './orders';
import { publicIdPattern } from './publicCards';
import { asOfPattern } from './reports';
import type { SessionClient } from './session';

/** One ranked Product of the staff read; `units` are Sale Units sold, unconverted. */
export type StaffMostSoldItem = { productId: string; name: string; saleUnit: string; units: number };
/**
 * The staff Most Sold read (Ticket 49 C2). `windowStart` and `windowEnd` are inclusive Asia/Dhaka dates of the Orders'
 * placed time. A ranking that was never calculated has `null` for all three of `calculatedAt`, `windowStart`, `windowEnd`.
 */
export type StaffMostSold = {
  calculatedAt: string | null; windowStart: string | null; windowEnd: string | null; items: StaffMostSoldItem[];
};

const maxItems = 12;
const windowDays = 30;
const dayMs = 86_400_000;

/** Refuses what the contract does not allow: see Ticket 49 C3. Returns the body unchanged when it passes. */
export function projectStaffMostSold(body: unknown): StaffMostSold | undefined {
  if (!keys(body, ['calculatedAt', 'windowStart', 'windowEnd', 'items']) || !Array.isArray(body.items) || body.items.length > maxItems) return undefined;
  const { calculatedAt, windowStart, windowEnd } = body;
  const absent = [calculatedAt, windowStart, windowEnd].filter((value) => value === null).length;
  if (absent !== 0 && absent !== 3) return undefined;
  if (absent === 0) {
    if (typeof calculatedAt !== 'string' || !asOfPattern.test(calculatedAt) || Number.isNaN(Date.parse(calculatedAt))
      || !isCalendarDate(windowStart) || !isCalendarDate(windowEnd)
      || (Date.parse(windowEnd) - Date.parse(windowStart)) / dayMs !== windowDays - 1) return undefined;
  }
  let previous = Infinity;
  for (const item of body.items) {
    if (!keys(item, ['productId', 'name', 'saleUnit', 'units']) || typeof item.productId !== 'string'
      || !publicIdPattern.test(item.productId) || !boundedText(item.name, 160) || !boundedText(item.saleUnit, 80)
      || !isCount(item.units, 1) || item.units > previous) return undefined;
    previous = item.units;
  }
  return body as StaffMostSold;
}

/** Reads the ranking once. Only a `200` that passes the projection is accepted; nothing is retried here. */
export function loadStaffMostSold(session: Pick<SessionClient, 'authenticatedFetch'>): Promise<StaffMostSold> {
  return session.authenticatedFetch('/api/staff/most-sold', {}, async (response) => {
    if (!response.ok) throw await boundedError(response);
    const ranking = response.status === 200 ? projectStaffMostSold(await readJsonResponse(response)) : undefined;
    if (!ranking) throw invalidResponse(response.status);
    return ranking;
  });
}
