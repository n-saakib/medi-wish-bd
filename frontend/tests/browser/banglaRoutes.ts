/*
 * Ticket 65: the committed route table of the English-leak and raw-key sweep (E2E-65-02, A-65-04, A-65-03). One row per
 * route file under `src/app` (34 pages, `(store)/error.tsx`, `(store)/not-found.tsx` and the root `not-found.tsx`).
 * `banglaSweep.spec.ts` visits each row as its actor, and `tests/sweepRoutes.test.ts` fails when a route file has no
 * row. Dynamic segments are placeholder tokens the spec replaces with the id of the seeded record.
 */

export type RouteActor = 'guest' | 'customer' | 'deliveryPerson' | 'moderator' | 'admin';
/** The record a row needs seeded before it can be visited. */
export type RouteSeed = 'none' | 'product' | 'category' | 'order' | 'guestOrder' | 'staffOrder' | 'user';
/** How an `error.tsx` or `not-found.tsx` row is reached. */
export type ForcedState = 'apiFailure' | 'notFound';

export type BanglaRoute = {
  /** The route file, relative to `src/app`. */
  file: string;
  /** The URL to visit; `:token` segments are replaced from the seed. */
  path: string;
  actor: RouteActor;
  seed: RouteSeed;
  forcedState?: ForcedState;
};

/** An id that no record has, for the not-found rows. */
export const unknownId = '00000000-0000-4000-8000-000000000000';

export const banglaRoutes: readonly BanglaRoute[] = [
  { file: '(auth)/recover-access/page.tsx', path: '/recover-access', actor: 'guest', seed: 'none' },
  { file: '(auth)/register/page.tsx', path: '/register', actor: 'guest', seed: 'none' },
  { file: '(auth)/sign-in/page.tsx', path: '/sign-in', actor: 'guest', seed: 'none' },
  { file: '(delivery)/delivery/page.tsx', path: '/delivery', actor: 'deliveryPerson', seed: 'staffOrder' },
  { file: '(staff)/admin/settings/page.tsx', path: '/admin/settings', actor: 'admin', seed: 'none' },
  { file: '(staff)/admin/users/[userId]/page.tsx', path: '/admin/users/:userId', actor: 'admin', seed: 'user' },
  { file: '(staff)/admin/users/page.tsx', path: '/admin/users', actor: 'admin', seed: 'user' },
  { file: '(staff)/staff/categories/page.tsx', path: '/staff/categories', actor: 'moderator', seed: 'category' },
  { file: '(staff)/staff/dashboard/page.tsx', path: '/staff/dashboard', actor: 'moderator', seed: 'staffOrder' },
  { file: '(staff)/staff/discounts/page.tsx', path: '/staff/discounts', actor: 'admin', seed: 'product' },
  { file: '(staff)/staff/guest-orders/page.tsx', path: '/staff/guest-orders', actor: 'moderator', seed: 'guestOrder' },
  { file: '(staff)/staff/orders/[orderId]/page.tsx', path: '/staff/orders/:orderId', actor: 'moderator', seed: 'staffOrder' },
  { file: '(staff)/staff/orders/page.tsx', path: '/staff/orders', actor: 'moderator', seed: 'staffOrder' },
  { file: '(staff)/staff/page.tsx', path: '/staff', actor: 'moderator', seed: 'none' },
  { file: '(staff)/staff/products/[productId]/page.tsx', path: '/staff/products/:productId', actor: 'moderator', seed: 'product' },
  { file: '(staff)/staff/products/import/page.tsx', path: '/staff/products/import', actor: 'moderator', seed: 'none' },
  { file: '(staff)/staff/products/new/page.tsx', path: '/staff/products/new', actor: 'moderator', seed: 'category' },
  { file: '(staff)/staff/products/page.tsx', path: '/staff/products', actor: 'moderator', seed: 'product' },
  { file: '(staff)/staff/reports/page.tsx', path: '/staff/reports', actor: 'moderator', seed: 'staffOrder' },
  { file: '(store)/account/addresses/page.tsx', path: '/account/addresses', actor: 'customer', seed: 'none' },
  { file: '(store)/account/closure/page.tsx', path: '/account/closure', actor: 'customer', seed: 'order' },
  { file: '(store)/account/orders/[orderId]/page.tsx', path: '/account/orders/:orderId', actor: 'customer', seed: 'order' },
  { file: '(store)/account/orders/page.tsx', path: '/account/orders', actor: 'customer', seed: 'order' },
  { file: '(store)/account/page.tsx', path: '/account', actor: 'customer', seed: 'none' },
  { file: '(store)/account/profile/page.tsx', path: '/account/profile', actor: 'customer', seed: 'none' },
  { file: '(store)/cart/page.tsx', path: '/cart', actor: 'guest', seed: 'product' },
  { file: '(store)/categories/[categoryId]/page.tsx', path: '/categories/:categoryId', actor: 'guest', seed: 'product' },
  { file: '(store)/categories/page.tsx', path: '/categories', actor: 'guest', seed: 'category' },
  { file: '(store)/checkout/page.tsx', path: '/checkout', actor: 'guest', seed: 'product' },
  { file: '(store)/error.tsx', path: '/', actor: 'guest', seed: 'none', forcedState: 'apiFailure' },
  { file: '(store)/not-found.tsx', path: `/products/${unknownId}`, actor: 'guest', seed: 'none', forcedState: 'notFound' },
  { file: '(store)/page.tsx', path: '/', actor: 'guest', seed: 'product' },
  { file: '(store)/products/[productId]/page.tsx', path: '/products/:productId', actor: 'guest', seed: 'product' },
  { file: '(store)/search/page.tsx', path: '/search?q=:productName', actor: 'guest', seed: 'product' },
  { file: '(store)/track/order/page.tsx', path: '/track/order', actor: 'guest', seed: 'guestOrder' },
  { file: '(store)/track/page.tsx', path: '/track', actor: 'guest', seed: 'none' },
  { file: 'not-found.tsx', path: '/no-such-page', actor: 'guest', seed: 'none', forcedState: 'notFound' },
];

/** The route file of a row, relative to `frontend`. */
export function routeFileFor(row: BanglaRoute): string {
  return `src/app/${row.file}`;
}
