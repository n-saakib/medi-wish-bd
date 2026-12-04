import { expect } from 'vitest';

import type { SessionUser } from '../src/lib/session';

/** The signed-in Customer the session fixtures use. */
export const signedInUser: SessionUser = {
  username: 'sana',
  mobile: '01700000000',
  email: null,
  role: 'CUSTOMER',
};

/** The same person as an Admin, whose session may use the staff area. */
export const adminUser: SessionUser = { ...signedInUser, role: 'ADMIN' };

/** The body the API returns for a sign-in or refresh. */
export function sessionBody(accessToken = 'synthetic-access-token', user: SessionUser = signedInUser) {
  return { accessToken, tokenType: 'Bearer', expiresIn: 900, user };
}

/** What `restoreSession` yields for a signed-in Customer. */
export const restoredCustomer = { user: signedInUser, staff: false } as const;

/** What `restoreSession` yields for a signed-in Admin. */
export const restoredStaff = { user: adminUser, staff: true } as const;

/** A promise plus the functions that settle it, to hold a request open mid-test. */
export function deferred<T = void>(): { promise: Promise<T>; resolve(value: T): void; reject(reason: unknown): void } {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets every pending promise callback run. */
export function flushTasks(): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

type Route = (request: Request) => Response | Promise<Response>;

/** Never answers, like a stalled server; rejects as `fetch` does once the operation timeout aborts it. */
export const stalledRoute: Route = (request) => new Promise<Response>((_, reject) => {
  request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true });
});

/**
 * A fake `fetch` answering each API path from its route. The CSRF bootstrap is routed by default; every request is
 * recorded, and an unrouted path fails the request.
 */
export function apiRoutes(routes: Record<string, Route>) {
  const requests: Request[] = [];
  const allRoutes: Record<string, Route> = {
    '/api/auth/csrf': () => Response.json({ csrfToken: 'csrf' }),
    ...routes,
  };
  return {
    requests,
    paths: () => requests.map((request) => new URL(request.url).pathname),
    fetch: async (input: URL, init: RequestInit) => {
      const request = new Request(input, init);
      requests.push(request);
      const route = allRoutes[new URL(request.url).pathname];
      if (!route) throw new Error(`Unexpected request: ${request.url}`);
      return route(request);
    },
  };
}

/**
 * Replaces `navigator.locks` with a recording exclusive lock that grants requests in order, like the browser's.
 * `held()` reports whether an operation currently holds it; `restore()` puts the original back.
 */
export function installFakeLocks() {
  const previous = Object.getOwnPropertyDescriptor(navigator, 'locks');
  const names: string[] = [];
  let holders = 0;
  let tail = Promise.resolve();
  const locks = {
    request: async (name: string, options: { mode: string }, callback: () => Promise<unknown>) => {
      names.push(name);
      expect(options.mode).toBe('exclusive');
      const earlier = tail;
      let release!: () => void;
      tail = new Promise<void>((resolve) => { release = resolve; });
      await earlier;
      holders += 1;
      try {
        return await callback();
      } finally {
        holders -= 1;
        release();
      }
    },
  };
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
  return {
    names,
    held: () => holders === 1,
    restore() {
      if (previous) Object.defineProperty(navigator, 'locks', previous);
      else Reflect.deleteProperty(navigator, 'locks');
    },
  };
}

/** A Product the fake cart quote prices (§4.2 of the Ticket 23 plan); `saving` is per Sale Unit, `price` after it. */
export type FakeCartProduct = {
  name: string;
  saleUnit: string;
  price: string;
  saving?: string;
  genericName?: string | null;
  image?: { url: string; altText: string | null; width: number; height: number } | null;
};

const paisa = (money: string) => BigInt(money.replace('.', ''));
const money = (value: bigint) => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;

/**
 * The `200` body of `POST /api/cart/quote` for `lines`, as the contract defines it: one line per request line in order,
 * lower-case ids, AVAILABLE lines for Products in `catalog` (line money = unit money × quantity) and UNAVAILABLE lines
 * with explicit nulls for the rest; the summary covers AVAILABLE lines only.
 */
export function cartQuoteBody(lines: { productId: string; quantity: number }[], catalog: Record<string, FakeCartProduct>,
  pricedOn = '2026-12-04') {
  let items = 0n;
  let saving = 0n;
  let available = 0;
  const quoted = lines.map(({ productId, quantity }) => {
    const id = productId.toLowerCase();
    const product = catalog[id];
    if (!product) {
      return { productId: id, quantity, status: 'UNAVAILABLE', product: null, price: null, lineTotal: null, lineSaving: null };
    }
    const unitSaving = product.saving ?? '0.00';
    const lineTotal = paisa(product.price) * BigInt(quantity);
    const lineSaving = paisa(unitSaving) * BigInt(quantity);
    items += lineTotal;
    saving += lineSaving;
    available += 1;
    return {
      productId: id, quantity, status: 'AVAILABLE',
      product: { name: product.name, genericName: product.genericName ?? null, saleUnit: product.saleUnit, image: product.image ?? null },
      price: {
        sellingPrice: money(paisa(product.price) + paisa(unitSaving)), mrp: null, price: product.price, saving: unitSaving,
        discount: unitSaving === '0.00' ? null : { targetType: 'PRODUCT', kind: 'FLAT', value: unitSaving },
      },
      lineTotal: money(lineTotal), lineSaving: money(lineSaving),
    };
  });
  return {
    lines: quoted,
    summary: { items: money(items), saving: money(saving), availableLines: available, unavailableLines: lines.length - available },
    pricedOn,
  };
}

/** A fake quote route that prices each request from `catalog()`, read when the request arrives. */
export function cartQuoteRoute(catalog: () => Record<string, FakeCartProduct>, pricedOn = () => '2026-12-04'): Route {
  return async (request) => {
    const body = await request.json() as { lines: { productId: string; quantity: number }[] };
    return Response.json(cartQuoteBody(body.lines, catalog(), pricedOn()));
  };
}
