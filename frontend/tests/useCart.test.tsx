// @vitest-environment jsdom
import { act, createElement, Fragment, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSession, type SessionContextValue } from '../src/auth/SessionProvider';
import { AccountCartSync } from '../src/cart/AccountCartSync';
import { readAccountCart, resetAccountCart } from '../src/cart/accountCartStore';
import { addToCart, cartStorageKey, readCart, resetCartForTests } from '../src/cart/cartStore';
import { resetMergeNoticeForTests } from '../src/cart/mergeNotice';
import { useActiveCart, type ActiveCart } from '../src/cart/useCart';
import { accountCartRoutes, deferred, restoredCustomer, type FakeAccountLine, type FakeCartProduct } from './fakeApi';
import { createSessionSource, renderWithSession, settle, unmountAll } from './renderWithSession';

vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: vi.fn() }) }));

const idA = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01';
const idB = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e02';
const product = (name: string, price: string): FakeCartProduct => ({ name, saleUnit: 'Strip of 10 tablets', price });
const shown = { name: 'Napa', saleUnit: 'Strip of 10 tablets', price: '12.00' };

let server: ReturnType<typeof accountCartRoutes>;
type Probed = { cart: ActiveCart; session: SessionContextValue };
let probed: () => Probed;
/** What the probe rendered last. */
const latest = {
  get cart() { return probed().cart; },
  get session() { return probed().session; },
};

const app = (strict = false) => {
  let seen: Probed | undefined;
  function Probe() {
    seen = { cart: useActiveCart(), session: useSession() };
    return null;
  }
  probed = () => {
    if (!seen) throw new Error('The cart probe did not render');
    return seen;
  };
  const tree = createElement(Fragment, null, createElement(AccountCartSync), createElement(Probe));
  return strict ? createElement(StrictMode, null, tree) : tree;
};
const signedIn = (restore: () => Promise<unknown> = () => Promise.resolve(restoredCustomer),
  overrides: Parameters<typeof createSessionSource>[0] = {}) =>
  createSessionSource({ restoreSession: vi.fn(restore) as never, authenticatedFetch: server.authenticatedFetch, ...overrides });
const routes = () => server.requests.map((request) => `${request.method} ${request.path}`);

function serve(lines: FakeAccountLine[]) {
  server = accountCartRoutes({ lines, catalog: { [idA]: product('Cetrizol 10', '27.00'), [idB]: product('Napa', '12.00') } });
}

beforeEach(() => {
  sessionStorage.clear();
  resetCartForTests();
  resetMergeNoticeForTests();
  resetAccountCart();
  serve([{ productId: idA, quantity: 98, seenPrice: '27.00' }]);
});
afterEach(async () => {
  await unmountAll();
  resetAccountCart();
  vi.restoreAllMocks();
});

describe('useActiveCart (T24 U-F24–U-F27)', () => {
  it('T24 U-F24 signed out it is the guest cart and the account API is never called', async () => {
    addToCart(idA, 1, product('Cetrizol 10', '27.00'));
    // A source that could answer the account cart, so the empty request list below means something.
    await renderWithSession(app(), signedIn(() => Promise.resolve(null)));
    const stored = expect.objectContaining({ productId: idA, quantity: 1 });
    expect(latest.cart).toMatchObject({ account: false, lines: [stored], count: 1, loading: false, failed: false });
    act(() => { expect(latest.cart.add(idB, 2, shown)).toBe('added'); });
    expect(readCart()).toEqual([stored, expect.objectContaining({ productId: idB, quantity: 2 })]);
    expect(latest.cart.count).toBe(2);
    expect(server.requests).toEqual([]);
    expect(readAccountCart().status).toBe('idle');
  });

  it('T24 U-F25 signed in, the lines are unknown and the count is 0 until the account cart loads', async () => {
    const held = deferred<Response>();
    server.intercept = () => held.promise;
    await renderWithSession(app(), signedIn());
    expect(latest.cart).toMatchObject({ account: true, lines: null, count: 0, loading: true, failed: false });
    expect(latest.cart.add(idB, 1, shown)).toBe('invalid');
    held.resolve(server.answer('GET', '/api/user/me/cart', undefined));
    await settle();
    expect(latest.cart).toMatchObject({ account: true, lines: [expect.objectContaining({ productId: idA, quantity: 98 })], count: 1, loading: false });
  });

  it('T24 U-F25 a failed read leaves the count at 0 and marks the cart failed', async () => {
    server.intercept = () => Promise.reject(new Error('offline'));
    await renderWithSession(app(), signedIn());
    expect(latest.cart).toMatchObject({ account: true, lines: null, count: 0, loading: false, failed: true });
  });

  it('T24 U-F26 Add sends the absolute quantity, capped at 99, and a new Product as 1', async () => {
    await renderWithSession(app(), signedIn());
    let outcome: string | undefined;
    await act(async () => { outcome = latest.cart.add(idA, 5, product('Cetrizol 10', '27.00')); });
    expect(outcome).toBe('capped');
    await settle();
    await act(async () => { outcome = latest.cart.add(idB.toUpperCase(), 1, shown); });
    expect(outcome).toBe('added');
    await settle();
    expect(server.requests.slice(1).map(({ method, path, body }) => [method, path, body])).toEqual([
      ['PUT', `/api/user/me/cart/lines/${idA}`, { quantity: 99 }],
      ['PUT', `/api/user/me/cart/lines/${idB}`, { quantity: 1 }],
    ]);
    expect(latest.cart.count).toBe(2);
  });

  it('T24 U-F26 a 51st Product is refused as full without a request', async () => {
    serve(Array.from({ length: 50 }, (_, index) => ({ productId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, quantity: 1, seenPrice: null })));
    await renderWithSession(app(), signedIn());
    expect(latest.cart.count).toBe(50);
    const before = server.requests.length;
    expect(latest.cart.add(idB, 1, shown)).toBe('full');
    await settle();
    expect(server.requests).toHaveLength(before);
  });

  it('T24 U-F27 once the account is known to be closing, Add sends nothing and says so', async () => {
    await renderWithSession(app(), signedIn());
    server.closing = true;
    await act(async () => { latest.cart.setQuantity(idA, 97); });
    await settle();
    expect(latest.cart.closing).toBe(true);
    const before = server.requests.length;
    expect(latest.cart.add(idB, 1, shown)).toBe('closing');
    await settle();
    expect(server.requests).toHaveLength(before);
  });
});

describe('AccountCartSync (T24 U-F28)', () => {
  it('merges the guest lines once per session, even under StrictMode, and then holds no guest cart', async () => {
    addToCart(idB, 2, shown);
    await renderWithSession(app(true), signedIn());
    expect(routes()).toEqual(['POST /api/user/me/cart/merges']);
    expect(sessionStorage.getItem(cartStorageKey)).toBeNull();
    expect(latest.cart.lines).toEqual([
      expect.objectContaining({ productId: idA, quantity: 98 }), expect.objectContaining({ productId: idB, quantity: 2 }),
    ]);
  });

  it('reads the cart again when the tab becomes visible, and forgets it on sign-out without another call', async () => {
    const logout = deferred<void>();
    await renderWithSession(app(), signedIn(undefined, { signOut: () => logout.promise }));
    expect(routes()).toEqual(['GET /api/user/me/cart']);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await settle();
    expect(routes()).toEqual(['GET /api/user/me/cart', 'GET /api/user/me/cart']);

    let signingOut: Promise<void> | undefined;
    await act(async () => { signingOut = latest.session.signOut(); });
    await settle();
    // While the logout is still in flight the account cart is already forgotten.
    expect(readAccountCart().status).toBe('idle');
    expect(latest.cart).toMatchObject({ account: false, lines: [], count: 0 });
    await act(async () => { logout.resolve(); await signingOut; });
    await settle();
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await settle();
    expect(server.requests).toHaveLength(2);
    delete (document as unknown as Record<string, unknown>).visibilityState;
  });
});
