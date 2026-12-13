/**
 * An Order's fulfillment status as the API prints it (Ticket 34 adds `CONFIRMED`; Ticket 37 adds `CANCELLED`, which a
 * rejected Order shows with no reason, owner OQ4; Ticket 40 adds `READY_FOR_DELIVERY` and `OUT_FOR_DELIVERY`, shown
 * as status text only, D20; Ticket 41 adds `FAILED_DELIVERY`, `DELIVERED` and `RETURNED`, D20). Its own module so
 * `checkout.ts` and `orders.ts` can share it without importing each other (Ticket 38).
 */
export type OrderStatus = 'PLACED' | 'CONFIRMED' | 'READY_FOR_DELIVERY' | 'OUT_FOR_DELIVERY' | 'FAILED_DELIVERY' | 'DELIVERED'
  | 'RETURNED' | 'CANCELLED';

const orderStatuses: readonly unknown[] = ['PLACED', 'CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY',
  'DELIVERED', 'RETURNED', 'CANCELLED'];
export const isOrderStatus = (value: unknown): value is OrderStatus => orderStatuses.includes(value);
