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

/** An account cart line held by the fake server: the seen price is `null` until the prices are marked seen. */
export type FakeAccountLine = { productId: string; quantity: number; seenPrice: string | null };
type FakeMerge = { merged: string[]; capped: string[]; notMerged: { productId: string; reason: 'UNAVAILABLE' | 'CART_FULL' }[] };

/** The `200` body of every `/api/user/me/cart` route (§4.2 of the Ticket 24 plan, plus `accountState`). */
export function accountCartBody(lines: FakeAccountLine[], catalog: Record<string, FakeCartProduct>,
  merge: (FakeMerge & { mergeId: string; replayed: boolean }) | null = null, pricedOn = '2026-12-04',
  accountState: 'ACTIVE' | 'CLOSURE_REQUESTED' = 'ACTIVE') {
  return {
    cart: cartQuoteBody(lines, catalog, pricedOn),
    seenPrices: lines.filter((line) => line.seenPrice !== null).map((line) => ({ productId: line.productId, price: line.seenPrice })),
    accountState,
    merge,
  };
}

const errorBody = (status: number, code: string) => Response.json({ code, message: 'Synthetic', requestId: 'request-1' }, { status });

/**
 * A fake account-cart server behind an `authenticatedFetch` with the session client's signature. It keeps the lines,
 * applies the merge rules once per merge id, refuses writes while `closing`, and records every request. `intercept`
 * may answer a request first (a failure or a held response); returning `undefined` lets the server answer.
 */
export function accountCartRoutes(options: { lines?: FakeAccountLine[]; catalog?: Record<string, FakeCartProduct>; pricedOn?: string } = {}) {
  const server = {
    lines: [...(options.lines ?? [])],
    catalog: { ...(options.catalog ?? {}) },
    pricedOn: options.pricedOn ?? '2026-12-04',
    closing: false,
    merges: new Map<string, FakeMerge>(),
    requests: [] as { method: string; path: string; body: unknown }[],
    intercept: undefined as undefined | ((method: string, path: string, body: unknown) => Response | Promise<Response> | undefined),
    calls: (method?: string) => server.requests.filter((request) => !method || request.method === method),
    answer(method: string, path: string, body: unknown): Response {
      const ok = (merge: ReturnType<typeof accountCartBody>['merge'] = null) =>
        Response.json(accountCartBody(server.lines, server.catalog, merge, server.pricedOn,
          server.closing ? 'CLOSURE_REQUESTED' : 'ACTIVE'));
      if (path === '/api/user/me/cart' && method === 'GET') return ok();
      if (method !== 'GET' && server.closing) return errorBody(409, 'ACCOUNT_CLOSING');
      const line = /^\/api\/user\/me\/cart\/lines\/([0-9a-f-]{36})$/.exec(path);
      if (line && method === 'PUT') {
        const quantity = (body as { quantity: number }).quantity;
        const held = server.lines.find((item) => item.productId === line[1]);
        if (held) held.quantity = quantity;
        else if (!server.catalog[line[1]]) return errorBody(404, 'NOT_FOUND');
        else if (server.lines.length >= 50) return errorBody(409, 'CART_FULL');
        else server.lines.push({ productId: line[1], quantity, seenPrice: null });
        return ok();
      }
      if (line && method === 'DELETE') {
        server.lines = server.lines.filter((item) => item.productId !== line[1]);
        return ok();
      }
      if (path === '/api/user/me/cart/seen-prices' && method === 'PUT') {
        for (const item of server.lines) if (server.catalog[item.productId]) item.seenPrice = server.catalog[item.productId].price;
        return ok();
      }
      if (path === '/api/user/me/cart/merges' && method === 'POST') {
        const { mergeId, lines } = body as { mergeId: string; lines: { productId: string; quantity: number }[] };
        const stored = server.merges.get(mergeId);
        if (stored) return ok({ mergeId, replayed: true, ...stored });
        const outcome: FakeMerge = { merged: [], capped: [], notMerged: [] };
        for (const guest of lines) {
          const id = guest.productId.toLowerCase();
          const held = server.lines.find((item) => item.productId === id);
          if (!server.catalog[id]) outcome.notMerged.push({ productId: id, reason: 'UNAVAILABLE' });
          else if (held) {
            if (held.quantity + guest.quantity > 99) outcome.capped.push(id);
            held.quantity = Math.min(99, held.quantity + guest.quantity);
            outcome.merged.push(id);
          } else if (server.lines.length < 50) {
            server.lines.push({ productId: id, quantity: guest.quantity, seenPrice: null });
            outcome.merged.push(id);
          } else outcome.notMerged.push({ productId: id, reason: 'CART_FULL' });
        }
        server.merges.set(mergeId, outcome);
        return ok({ mergeId, replayed: false, ...outcome });
      }
      return errorBody(404, 'NOT_FOUND');
    },
    async authenticatedFetch<T>(path: string, init: RequestInit, readResponse: (response: Response) => Promise<T>): Promise<T> {
      const method = init.method ?? 'GET';
      const body = typeof init.body === 'string' ? JSON.parse(init.body) as unknown : undefined;
      server.requests.push({ method, path, body });
      const response = (await server.intercept?.(method, path, body)) ?? server.answer(method, path, body);
      return readResponse(response);
    },
  };
  return server;
}

/**
 * The `200` body of `GET` and `POST /api/user/me/closure` (Ticket 46 section 4): exactly three keys. Ticket 47: `state`
 * can also be `CLOSED` (an immediate completion answers `{ state: 'CLOSED', requestedAt, openItems: 0 }`).
 */
export function closureBody(overrides: Partial<{ state: string; requestedAt: string | null; openItems: number }> = {}) {
  return { state: 'ACTIVE', requestedAt: null, openItems: 2, ...overrides };
}

/** An error answer in the API envelope. */
export function apiErrorResponse(status: number, code: string): Response {
  return errorBody(status, code);
}
/** The `cancellation` a customer projection carries for `status` under the default cutoff (Ticket 38 plan section 5). */
export function optionFor(status: string): 'SELF_SERVICE' | 'SUPPORT' | 'NONE' {
  if (status === 'PLACED' || status === 'CONFIRMED') return 'SELF_SERVICE';
  return status === 'READY_FOR_DELIVERY' || status === 'OUT_FOR_DELIVERY' || status === 'FAILED_DELIVERY' ? 'SUPPORT' : 'NONE';
}
/** One entry of the staff detail's `payment.collections` (Ticket 42 C4); the void fields are null while it is active. */
export type StaffCollectionBody = {
  amount: string; collectedAt: string; recordedAt: string; actor: string | null; note: string | null;
  voidedAt: string | null; voidedBy: string | null; voidReason: string | null;
};
/** The evidence of a recorded Refund on a `COMPLETED` entry (Ticket 36 A5). */
export type StaffRefundRecordBody = {
  amount: string; refundedOn: string; reference: string; note: string | null; recordedBy: string | null; recordedAt: string;
};
/** One entry of the staff detail's `payment.refunds` (Ticket 35 A7, Ticket 36 A5: `refund` is null unless `COMPLETED`). */
export type StaffRefundBody = {
  id: string; source: 'CUSTOMER' | 'COLLECTION_EXCESS'; state: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN' | 'COMPLETED';
  requestedAmount: string; customerReason: string | null; requestedAt: string; approvedAmount: string | null;
  decisionReason: string | null; decidedBy: string | null; decidedAt: string | null; refund: StaffRefundRecordBody | null;
};
/**
 * The refund half of a staff `payment` (Ticket 35 A7) for an Order with no request: nothing completed or open, everything
 * collected refundable, no pending request (`minApproval` null) and viewed by someone other than its customer.
 */
export function refundFields(collected = '0.00') {
  return {
    refunded: '0.00', openRefund: '0.00', refundable: collected, minApproval: null as string | null, ownOrder: false,
    refunds: [] as StaffRefundBody[],
  };
}
/** The customer `payment` of an unpaid Order with no request (Ticket 35 A6, Ticket 36 A4). */
export const unpaidCustomerPayment = () => ({
  paid: null as string | null, refunded: '0.00', canRequestRefund: false,
  refund: null as null | {
    state: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'REFUNDED'; amount: string | null; reason: string | null;
    decisionReason: string | null; requestedAt: string; earlierRejectionReason: string | null; refundedOn: string | null;
  },
});
/** A synthetic Order detail body of the Ticket 33 contract (plan §4.3); `index` makes the id and Tracking Number unique. */
export function orderDetailBody(index: number) {
  const digits = String(index).padStart(4, '0');
  return {
    id: `0a1b2c3d-4e5f-4a6b-8c7d-${String(index).padStart(12, '0')}`,
    trackingNumber: `MW-TEST-${digits}`,
    status: 'PLACED',
    cancellation: 'SELF_SERVICE',
    paymentMethod: 'COD',
    placedAt: '2026-12-06T09:15:30.123456Z',
    lines: [{ name: 'Napa Extra 500', saleUnit: 'Strip of 10 tablets', quantity: 2, originalQuantity: 2, unitPrice: '27.00',
      lineTotal: '54.00' }],
    summary: { items: '54.00', saving: '0.00', deliveryFee: '17.25', total: '71.25', originalTotal: '71.25' },
    delivery: { recipientName: 'Rahim Uddin', mobile: '01712345678', addressLine: 'House 12, Road 5', city: 'Dhaka' },
    payment: unpaidCustomerPayment(),
  };
}

/**
 * A fake Order history server for `apiRoutes`: the list answers the `page` of its request URL (20 per page, in the
 * given order), and each Order's detail path answers its body. Any other id is unrouted.
 */
export function orderRoutes(orders: ReturnType<typeof orderDetailBody>[]): Record<string, Route> {
  const routes: Record<string, Route> = {
    '/api/user/me/orders': (request) => {
      const page = Number(new URL(request.url).searchParams.get('page'));
      const items = orders.slice(page * 20, page * 20 + 20)
        .map(({ id, trackingNumber, status, placedAt, summary }) => ({ id, trackingNumber, status, placedAt, total: summary.total }));
      return Response.json({ items, page, size: 20, totalItems: orders.length });
    },
  };
  for (const order of orders) routes[`/api/user/me/orders/${order.id}`] = () => Response.json(order);
  return routes;
}

/**
 * A synthetic staff Order detail of the Ticket 34 contract (plan §4.3), widened by Ticket 39 (`revision` 1, no `revisions`, the line's `line`, `originalQuantity` and `originalLineTotal`, `summary.originalTotal`), with Ticket 40's unassigned `deliveryPerson` and
 * empty `assignments`, and Ticket 42's payment (C4: not collected, `payable` the total, no collections): a Placed account
 * Order at `version` 0 whose one line needs no review; `index` makes the id and Tracking Number unique.
 */
export function staffOrderBody(index: number) {
  const { id, trackingNumber, placedAt, summary, delivery } = orderDetailBody(index);
  return {
    id, trackingNumber, version: 0, revision: 1, orderType: 'ACCOUNT', status: 'PLACED', review: 'NOT_REQUIRED',
    payment: { method: 'COD', state: 'NOT_COLLECTED' as 'NOT_COLLECTED' | 'COLLECTED', payable: summary.total,
      collected: '0.00', excess: '0.00', collections: [] as StaffCollectionBody[], ...refundFields() }, placedAt,
    lines: [{ line: 1, name: 'Napa Extra 500', genericName: 'Paracetamol', saleUnit: 'Strip of 10 tablets', quantity: 2,
      originalQuantity: 2, unitPrice: '27.00', lineTotal: '54.00', originalLineTotal: '54.00', requiresReview: false }],
    summary, delivery, history: [{ status: 'PLACED', at: placedAt, actor: null as string | null, note: null as string | null, byCustomer: false }],
    revisions: [] as { revision: number; at: string; actor: string | null; note: string;
      changes: { line: number; from: number; to: number }[] }[],
    reviews: [] as { decision: string; contentsRevision: number; at: string; actor: string | null; reason: string | null }[],
    deliveryPerson: null as { username: string; eligible: boolean } | null,
    assignments: [] as { deliveryPerson: string | null; at: string; actor: string | null }[],
    cancellationRequest: null as {
      reason: 'CUSTOMER_REQUEST' | 'STORE_CAUSED'; note: string; at: string; actor: string | null;
      outcome: 'DELIVERED' | 'RETURNED' | null; notes: { note: string; at: string; actor: string | null }[];
    } | null,
  };
}

/**
 * A synthetic delivery item (Ticket 40 §4.4, Ticket 41 §4.2): a Ready Order whose pickup is allowed and that has no
 * previous failed attempt; `index` makes the id and Tracking Number unique.
 */
export function deliveryOrderBody(index: number) {
  const { id, trackingNumber, delivery } = orderDetailBody(index);
  return {
    id, trackingNumber, version: 2, status: 'READY_FOR_DELIVERY', pickupAllowed: true, ...delivery,
    lines: [{ name: 'Napa Extra 500', saleUnit: 'Strip of 10 tablets', quantity: 2 }], cashToCollect: '71.25',
    previousAttempt: null as { at: string; note: string } | null, cancellationRequested: false,
  };
}

/** The queue item the staff list shows for `order`. */
export function staffOrderItem(order: ReturnType<typeof staffOrderBody>) {
  const { id, trackingNumber, placedAt, orderType, status, review, summary } = order;
  return { id, trackingNumber, placedAt, orderType, status, review, cancellationRequested: false, paymentMethod: 'COD', total: summary.total };
}