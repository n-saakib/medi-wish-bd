// @vitest-environment jsdom
import { act, createElement, Fragment } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSession, type SessionSource } from '../src/auth/SessionProvider';
import { AccountCartSync } from '../src/cart/AccountCartSync';
import { readAccountCart, resetAccountCart } from '../src/cart/accountCartStore';
import { cartStorageKey, readCart, resetCartForTests, setCartQuantity, type CartLine } from '../src/cart/cartStore';
import { CheckoutView } from '../src/checkout/CheckoutView';
import { placementStorageKey, resetPlacementAttemptForTests } from '../src/checkout/placementAttempt';
import { openGatewayPage } from '../src/lib/checkout';
import {
  accountCartRoutes, apiErrorResponse, apiRoutes, cartQuoteRoute, deferred, restoredCustomer, restoredStaff,
  type FakeCartProduct,
} from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, setInputValue, settle, unmountAll } from './renderWithSession';

vi.mock('next/navigation', () => ({ usePathname: () => '/checkout', useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../src/lib/checkout', async (importOriginal) => ({ ...await importOriginal(), openGatewayPage: vi.fn() }));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));

const idA = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01';
const idB = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e02';
const storedId = '5f0c3b7a-8d21-4e6f-9a10-2b3c4d5e6f70';
const home = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const office = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4e';
const baseUrl = 'https://api.example.test';
const order = {
  trackingNumber: 'MW-7K3Q-92XD', status: 'PLACED', paymentMethod: 'COD', placedAt: '2026-12-06T09:15:30.123456Z',
  summary: { items: '27.00', saving: '3.00', deliveryFee: '17.25', total: '44.25' },
};
const typed = { recipientName: 'Sana Rahman', mobile: '01700000000', addressLine: 'House 1, Road 2', city: 'Dhaka' };
const saved = (id: string, label: string | null, addressLine: string, isDefault: boolean) =>
  ({ id, label, recipientName: 'Sana', mobile: '01700000000', addressLine, city: 'Dhaka', isDefault, version: 0 });
const bookBody = (items: ReturnType<typeof saved>[]) => ({
  accountState: 'ACTIVE', limit: 5, changeAllowance: { perWeek: 3, perMonth: 6, remainingThisWeek: 3, remainingThisMonth: 6 }, items,
});

type Route = (request: Request) => Response | Promise<Response>;
let catalog: Record<string, FakeCartProduct>;
let bindAnswer: Route;
let csrfAnswer: Route;
let feeAnswer: Route;
let guestAnswer: Route;
let optionsAnswer: Route;
let guestBodies: unknown[];
let api: ReturnType<typeof apiRoutes>;
let server: ReturnType<typeof accountCartRoutes>;
let addressItems: ReturnType<typeof saved>[];
let orderAnswer: (body: unknown) => Response | Promise<Response>;
let container: HTMLElement;

beforeEach(() => {
  sessionStorage.clear();
  resetCartForTests();
  resetAccountCart();
  resetPlacementAttemptForTests();
  catalog = {
    [idA]: { name: 'Cetrizol 10', saleUnit: 'Strip of 10 tablets', price: '27.00', saving: '3.00' },
    [idB]: { name: 'Napa', saleUnit: 'Strip of 10 tablets', price: '12.00' },
  };
  guestBodies = [];
  bindAnswer = () => new Response(null, { status: 204 });
  csrfAnswer = () => Response.json({ csrfToken: 'csrf' });
  feeAnswer = () => Response.json({ deliveryFee: '17.25' });
  optionsAnswer = () => Response.json({ passwordEmail: false });
  guestAnswer = () => Response.json({ order, replayed: false, guestPassword: 'ABCD-EFGH-JKMN', passwordEmail: false }, { status: 201 });
  api = apiRoutes({
    '/api/auth/csrf': (request) => csrfAnswer(request),
    '/api/checkout/delivery-fee': (request) => feeAnswer(request),
    '/api/checkout/options': (request) => optionsAnswer(request),
    '/api/cart/quote': cartQuoteRoute(() => catalog),
    '/api/checkout/guest-binding': (request) => bindAnswer(request),
    '/api/checkout/guest-orders': async (request) => {
      guestBodies.push(await request.clone().json());
      return guestAnswer(request);
    },
    '/api/checkout/guest-orders/payment-attempts': () => Response.json({ attempt: {
      state: 'OPEN', amount: '44.25', currency: 'BDT', gatewayUrl: 'https://gateway.example.test/gateway/synthetic' }, replayed: false },
    { status: 201 }),
  });
  server = accountCartRoutes({ lines: [{ productId: idA, quantity: 1, seenPrice: '27.00' }], catalog });
  addressItems = [saved(office, 'Office', 'Level 4, Gulshan Avenue', false), saved(home, null, 'House 9, Road 3', true)];
  orderAnswer = () => {
    server.lines = [];
    return Response.json({ order, replayed: false }, { status: 201 });
  };
  server.intercept = (method, path, body) => {
    if (path === '/api/user/me/addresses' && method === 'GET') return Response.json(bookBody(addressItems));
    if (path === '/api/user/me/orders') return orderAnswer(body);
    return undefined;
  };
});
afterEach(async () => {
  await unmountAll();
  resetAccountCart();
  vi.restoreAllMocks();
});

function setCart(lines: CartLine[]) {
  sessionStorage.setItem(cartStorageKey, JSON.stringify({ v: 1, lines }));
  resetCartForTests();
}
const cetrizol: CartLine = { productId: idA, quantity: 1, seenPrice: '27.00', name: 'Cetrizol 10', saleUnit: 'Strip of 10 tablets' };
const view = () => createElement(Fragment, null, createElement(AccountCartSync), createElement(CheckoutView, { api: { baseUrl, fetch: api.fetch } }));

async function mountGuest(lines: CartLine[] = [cetrizol]) {
  setCart(lines);
  container = await renderWithSession(view());
  await settle();
}
async function mountAccount(overrides: Partial<SessionSource> = {}, restored: typeof restoredCustomer | typeof restoredStaff = restoredCustomer) {
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restored), authenticatedFetch: server.authenticatedFetch, ...overrides,
  });
  container = await renderWithSession(view(), source);
  await settle();
}

const text = () => container.textContent ?? '';
const placeButton = () => container.querySelector<HTMLButtonElement>('button[type="submit"]');
const tryAgain = () => [...container.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Try again');
const click = async (target: HTMLElement | undefined | null) => {
  if (!target) throw new Error('Missing element');
  await act(async () => { target.click(); });
  await settle();
};
function fill(values: Partial<typeof typed> = typed) {
  for (const [field, value] of Object.entries(values)) setInputValue(container, `#checkout-${field}`, value);
}
const stored = () => JSON.parse(sessionStorage.getItem(placementStorageKey) ?? 'null') as { v: number; placementId: string; mode: string } | null;
const paths = () => api.paths();
const count = (path: string) => paths().filter((item) => item === path).length;
const accountPlacements = () => server.requests.filter((request) => request.path === '/api/user/me/orders');

describe('checkout form (U-F5)', () => {
  it('preselects the default saved address, names each radio, and reveals fields for New address', async () => {
    await mountAccount();
    const radios = [...container.querySelectorAll<HTMLInputElement>('input[name="checkout-address"]')];
    expect(radios.map((radio) => radio.closest('label')?.textContent)).toEqual([
      'Office · Level 4, Gulshan Avenue', 'House 9, Road 3', 'New address',
    ]);
    expect(radios.find((radio) => radio.checked)?.value).toBe(home);
    expect(container.querySelector('#checkout-recipientName')).toBeNull();
    await click(radios[2]);
    expect(container.querySelector('#checkout-recipientName')).not.toBeNull();
    expect(text()).not.toContain('Have an account?');
  });

  it('shows New address with fields when the book is empty', async () => {
    addressItems = [];
    await mountAccount();
    expect(container.querySelectorAll('input[name="checkout-address"]')).toHaveLength(0);
    expect(container.querySelector('#checkout-city')).not.toBeNull();
  });

  it('waits for the session restore without a request, then sends the stored account id', async () => {
    sessionStorage.setItem(placementStorageKey, JSON.stringify({ v: 1, placementId: storedId, mode: 'account' }));
    const restore = deferred<typeof restoredCustomer>();
    await mountAccount({ restoreSession: vi.fn().mockReturnValue(restore.promise) });
    expect(requiredElement(container, '[aria-busy="true"]').textContent).toBe('Updating prices…');
    expect(server.requests).toHaveLength(0);
    expect(paths()).toEqual([]);
    expect(stored()?.placementId).toBe(storedId);
    restore.resolve(restoredCustomer);
    await settle();
    await click(placeButton());
    expect(accountPlacements()[0].body).toEqual({
      placementId: storedId, paymentMethod: 'COD', lines: [{ productId: idA, quantity: 1 }], savedAddressId: home, expectedTotal: '44.25',
    });
  });

  it('lets a staff session place an account Order like a Customer', async () => {
    await mountAccount({}, restoredStaff);
    await click(placeButton());
    expect(accountPlacements()).toHaveLength(1);
    expect(requiredElement(container, 'h1').textContent).toBe('Order placed');
  });

  it('sends the typed, trimmed guest address and the displayed total', async () => {
    await mountGuest();
    expect(text()).toContain('Have an account? Sign in');
    expect(requiredElement(container, '.totals .grand').textContent).toBe('Total৳44.25');
    fill({ ...typed, recipientName: '  Sana Rahman ' });
    await click(placeButton());
    expect(paths().filter((path) => path.startsWith('/api/checkout/guest'))).toEqual([
      '/api/checkout/guest-binding', '/api/checkout/guest-orders',
    ]);
    expect(guestBodies[0]).toEqual({
      placementId: expect.stringMatching(/^[0-9a-f-]{36}$/), paymentMethod: 'COD',
      lines: [{ productId: idA, quantity: 1 }], address: typed, expectedTotal: '44.25',
    });
  });
});

describe('guest validation (U-F6)', () => {
  it('marks invalid fields, focuses the first and sends nothing', async () => {
    await mountGuest();
    fill({ recipientName: 'Sana', mobile: '0170000000', addressLine: '   ', city: 'Dhaka' });
    await click(placeButton());
    const mobile = requiredElement<HTMLInputElement>(container, '#checkout-mobile');
    expect(mobile.getAttribute('aria-invalid')).toBe('true');
    expect(mobile.getAttribute('aria-describedby')).toBe('checkout-mobile-error');
    expect(requiredElement(container, '#checkout-mobile-error').getAttribute('role')).toBe('alert');
    expect(requiredElement(container, '#checkout-addressLine').getAttribute('aria-invalid')).toBe('true');
    expect(requiredElement(container, '#checkout-recipientName').hasAttribute('aria-invalid')).toBe(false);
    expect(document.activeElement).toBe(mobile);
    expect(count('/api/checkout/guest-binding') + count('/api/checkout/guest-orders')).toBe(0);
  });
});

describe('checkout states (U-F7)', () => {
  it('shows the empty cart', async () => {
    await mountGuest([]);
    expect(text()).toContain('Your cart is empty');
    expect(placeButton()).toBeNull();
    expect(paths()).not.toContain('/api/checkout/delivery-fee');
  });

  it('disables Place order while an unavailable line remains, with a link to the cart', async () => {
    await mountGuest([cetrizol, { productId: '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e09', quantity: 2, seenPrice: '5.00', name: 'Gone', saleUnit: 'Bottle' }]);
    expect(text()).toContain('Remove unavailable Products from your cart before checkout.');
    expect(requiredElement(container, '.alert a[href="/cart"]')).toBeTruthy();
    expect(placeButton()?.disabled).toBe(true);
  });

  it('shows a closing account from the cart state without reading the address book', async () => {
    server.closing = true;
    await mountAccount();
    expect(text()).toContain("This account is closing and can't place new orders.");
    expect(placeButton()?.disabled).toBe(true);
    expect(server.requests.some((request) => request.path === '/api/user/me/addresses')).toBe(false);
  });

  it('shows a load failure with Try again, which reads again', async () => {
    let failFee = true;
    api = apiRoutes({
      '/api/checkout/delivery-fee': () => (failFee ? apiErrorResponse(503, 'UNAVAILABLE') : Response.json({ deliveryFee: '17.25' })),
      '/api/cart/quote': cartQuoteRoute(() => catalog),
    });
    await mountGuest();
    expect(text()).toContain("We couldn't load checkout. Try again.");
    expect(placeButton()).toBeNull();
    failFee = false;
    await click(tryAgain());
    expect(placeButton()?.disabled).toBe(false);
  });
});

describe('placement attempts (U-F8)', () => {
  it('sends one request for a double click and reads "Placing order…" while busy', async () => {
    const held = deferred<Response>();
    guestAnswer = () => held.promise;
    await mountGuest();
    fill();
    const button = placeButton()!;
    await act(async () => {
      button.click();
      button.click();
    });
    await settle();
    expect(button.textContent).toBe('Placing order…');
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.disabled).toBe(true);
    held.resolve(Response.json({ order, replayed: false, guestPassword: 'ABCD-EFGH-JKMN', passwordEmail: false }, { status: 201 }));
    await settle();
    expect(count('/api/checkout/guest-orders')).toBe(1);
    expect(count('/api/checkout/guest-binding')).toBe(1);
  });

  it('keeps the id on 400 and shows Check details', async () => {
    guestAnswer = () => apiErrorResponse(400, 'VALIDATION_FAILED');
    await mountGuest();
    fill();
    await click(placeButton());
    const id = stored()?.placementId;
    expect(id).toEqual(expect.any(String));
    expect(container.querySelector('.alert')?.textContent).toMatch(/Check/);
    guestAnswer = () => Response.json({ order, replayed: false, guestPassword: 'ABCD-EFGH-JKMN', passwordEmail: false }, { status: 201 });
    await click(placeButton());
    expect((guestBodies[1] as { placementId: string }).placementId).toBe(id);
    expect(count('/api/checkout/guest-binding')).toBe(1);
    expect(stored()).toBeNull();
  });

  it('locks the form after a network error, and Try again resends the same id and body', async () => {
    let fail = true;
    guestAnswer = () => (fail ? Promise.reject(new TypeError('Failed to fetch')) : Response.json({ order, replayed: true }));
    await mountGuest();
    fill();
    await click(placeButton());
    expect(text()).toContain("We couldn't confirm your order.");
    const field = requiredElement<HTMLInputElement>(container, '#checkout-recipientName');
    expect(field.value).toBe(typed.recipientName);
    expect(field.disabled).toBe(true);
    expect(placeButton()?.disabled).toBe(true);
    const retry = tryAgain()!;
    expect(retry.closest('.alert')).toBeNull();
    expect(stored()).not.toBeNull();
    fail = false;
    await click(retry);
    expect(guestBodies).toHaveLength(2);
    expect(guestBodies[1]).toEqual(guestBodies[0]);
    expect(count('/api/checkout/guest-binding')).toBe(1);
    expect(requiredElement(container, 'h1').textContent).toBe('Order placed');
    expect(stored()).toBeNull();
  });

  it('clears the guest id on a 403 outside an unknown outcome; the next press binds again', async () => {
    guestAnswer = () => apiErrorResponse(403, 'FORBIDDEN');
    await mountGuest();
    fill();
    await click(placeButton());
    expect(stored()).toBeNull();
    expect(text()).toContain("We couldn't confirm your order.");
    expect(requiredElement<HTMLInputElement>(container, '#checkout-city').disabled).toBe(false);
    await click(placeButton());
    expect(count('/api/checkout/guest-binding')).toBe(2);
  });

  it('keeps the id, lock and notice when Try again is answered 403', async () => {
    guestAnswer = () => Promise.reject(new TypeError('Failed to fetch'));
    await mountGuest();
    fill();
    await click(placeButton());
    const id = stored()?.placementId;
    guestAnswer = () => apiErrorResponse(403, 'FORBIDDEN');
    await click(tryAgain());
    expect(stored()?.placementId).toBe(id);
    expect(requiredElement<HTMLInputElement>(container, '#checkout-city').disabled).toBe(true);
    expect(text()).toContain("We couldn't confirm your order.");
  });

  it('keeps the lock and the frozen Summary while the account cart reloads to empty', async () => {
    const held = deferred<Response>();
    orderAnswer = () => held.promise;
    await mountAccount();
    await click(placeButton());
    server.lines = [];
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await settle();
    expect(readAccountCart().lines).toEqual([]);
    expect(placeButton()?.textContent).toBe('Placing order…');
    held.reject(new TypeError('Failed to fetch'));
    await settle();
    expect(requiredElement(container, '.totals .grand').textContent).toBe('Total৳44.25');
    expect(tryAgain()).toBeTruthy();
    expect(text()).not.toContain('Your cart is empty');
  });

  it('keeps the lock and Try again when the account turns closing during the lock', async () => {
    orderAnswer = () => Promise.reject(new TypeError('Failed to fetch'));
    await mountAccount();
    await click(placeButton());
    server.closing = true;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await settle();
    expect(readAccountCart().closing).toBe(true);
    expect(text()).not.toContain("This account is closing and can't place new orders.");
    expect(requiredElement(container, '.totals .grand').textContent).toBe('Total৳44.25');
    expect(placeButton()?.disabled).toBe(true);
    orderAnswer = () => Response.json({ order, replayed: true });
    await click(tryAgain());
    expect(accountPlacements()).toHaveLength(2);
    expect(accountPlacements()[1].body).toEqual(accountPlacements()[0].body);
  });

  it('ends a lock on sign-out and starts the guest form, keeping the account record', async () => {
    orderAnswer = () => Promise.reject(new TypeError('Failed to fetch'));
    function SignOut() { const session = useSession(); return createElement('button', { id: 'test-sign-out', onClick: () => void session.signOut() }, 'Test sign out'); }
    const source = createSessionSource({ restoreSession: vi.fn().mockResolvedValue(restoredCustomer), authenticatedFetch: server.authenticatedFetch });
    container = await renderWithSession(createElement(Fragment, null, createElement(SignOut), view()), source);
    await settle();
    await click(placeButton());
    const record = stored();
    expect(record?.mode).toBe('account');
    expect(tryAgain()).toBeTruthy();
    await click(requiredElement(container, '#test-sign-out'));
    expect(tryAgain()).toBeUndefined();
    expect(text()).toContain('Your cart is empty');
    expect(stored()).toEqual(record);
  });

  it('a failure before any request is built shows the failure without a lock', async () => {
    await mountAccount();
    vi.spyOn(crypto, 'randomUUID').mockImplementationOnce(() => { throw new Error('Not a secure context'); });
    await click(placeButton());
    expect(accountPlacements()).toHaveLength(0);
    expect(text()).toContain("We couldn't confirm your order.");
    expect(placeButton()?.disabled).toBe(false);
    await click(tryAgain());
    expect(accountPlacements()).toHaveLength(1);
    expect(requiredElement(container, 'h1').textContent).toBe('Order placed');
  });

  it('takes the expiry path on an account 401 during Try again, keeping the account record', async () => {
    orderAnswer = () => Promise.reject(new TypeError('Failed to fetch'));
    await mountAccount();
    await click(placeButton());
    const id = stored()?.placementId;
    expect(stored()?.mode).toBe('account');
    orderAnswer = () => apiErrorResponse(401, 'AUTHENTICATION_REQUIRED');
    await click(tryAgain());
    expect(stored()).toEqual({ v: 1, placementId: id, mode: 'account' });
    expect(tryAgain()).toBeUndefined();
    expect(paths().some((path) => path.startsWith('/api/checkout/guest'))).toBe(false);
  });

  it('ignores an account record in guest mode: binds first and replaces it', async () => {
    sessionStorage.setItem(placementStorageKey, JSON.stringify({ v: 1, placementId: storedId, mode: 'account' }));
    guestAnswer = () => apiErrorResponse(400, 'VALIDATION_FAILED');
    await mountGuest();
    fill();
    await click(placeButton());
    expect(paths().filter((path) => path.startsWith('/api/checkout/guest'))[0]).toBe('/api/checkout/guest-binding');
    expect(stored()?.mode).toBe('guest');
    expect(stored()?.placementId).not.toBe(storedId);
  });

  it('locks the form on a 5xx answer, keeping the id', async () => {
    guestAnswer = () => apiErrorResponse(503, 'UNAVAILABLE');
    await mountGuest();
    fill();
    await click(placeButton());
    expect(stored()).not.toBeNull();
    expect(requiredElement<HTMLInputElement>(container, '#checkout-city').disabled).toBe(true);
    expect(tryAgain()).toBeTruthy();
  });

  it('keeps the frozen Summary and body when the guest cart is re-quoted during the lock', async () => {
    const held = deferred<Response>();
    guestAnswer = () => held.promise;
    await mountGuest();
    fill();
    await click(placeButton());
    await act(async () => { setCartQuantity(idA, 2); });
    await settle();
    expect(count('/api/cart/quote')).toBe(2);
    expect(requiredElement(container, '.totals .grand').textContent).toBe('Total৳44.25');
    held.reject(new TypeError('Failed to fetch'));
    await settle();
    expect(requiredElement(container, '.totals .grand').textContent).toBe('Total৳44.25');
    guestAnswer = () => Response.json({ order, replayed: true });
    await click(tryAgain());
    expect(guestBodies[1]).toEqual(guestBodies[0]);
  });

  it('a failed CSRF read with a stored guest id sends nothing and locks nothing', async () => {
    guestAnswer = () => apiErrorResponse(400, 'VALIDATION_FAILED');
    await mountGuest();
    fill();
    await click(placeButton());
    const id = stored()?.placementId;
    csrfAnswer = () => Promise.reject(new TypeError('Failed to fetch'));
    await click(placeButton());
    expect(guestBodies).toHaveLength(1);
    expect(text()).toContain("We couldn't confirm your order.");
    expect(requiredElement<HTMLInputElement>(container, '#checkout-city').disabled).toBe(false);
    expect(placeButton()?.disabled).toBe(false);
    csrfAnswer = () => Response.json({ csrfToken: 'csrf' });
    guestAnswer = () => Response.json({ order, replayed: false, guestPassword: 'ABCD-EFGH-JKMN', passwordEmail: false }, { status: 201 });
    await click(tryAgain());
    expect((guestBodies[1] as { placementId: string }).placementId).toBe(id);
    expect(count('/api/checkout/guest-binding')).toBe(1);
  });

  it('stores nothing when binding fails; the next press binds again', async () => {
    sessionStorage.setItem(placementStorageKey, JSON.stringify({ v: 1, placementId: storedId, mode: 'account' }));
    bindAnswer = () => apiErrorResponse(503, 'UNAVAILABLE');
    await mountGuest();
    fill();
    await click(placeButton());
    expect(stored()).toEqual({ v: 1, placementId: storedId, mode: 'account' });
    expect(count('/api/checkout/guest-orders')).toBe(0);
    expect(text()).toContain("We couldn't confirm your order.");
    bindAnswer = () => new Response(null, { status: 204 });
    await click(placeButton());
    expect(count('/api/checkout/guest-binding')).toBe(2);
    expect(count('/api/checkout/guest-orders')).toBe(1);
  });
});

describe('placement answers (U-F9)', () => {
  it('CHECKOUT_CHANGED re-quotes and shows the new total, keeping the id and the typed fields', async () => {
    guestAnswer = () => {
      catalog[idA] = { ...catalog[idA], price: '30.00' };
      return apiErrorResponse(409, 'CHECKOUT_CHANGED');
    };
    await mountGuest();
    fill();
    await click(placeButton());
    const id = stored()?.placementId;
    expect(text()).toContain('New total ৳47.25');
    expect(requiredElement<HTMLInputElement>(container, '#checkout-addressLine').value).toBe(typed.addressLine);
    guestAnswer = () => Response.json({ order, replayed: false, guestPassword: 'ABCD-EFGH-JKMN', passwordEmail: false }, { status: 201 });
    await click(placeButton());
    expect(guestBodies[1]).toMatchObject({ placementId: id, expectedTotal: '47.25' });
  });

  it('CHECKOUT_CHANGED holds the alert and Place order until the reloaded fee arrives', async () => {
    const heldFee = deferred<Response>();
    guestAnswer = () => {
      feeAnswer = () => heldFee.promise;
      return apiErrorResponse(409, 'CHECKOUT_CHANGED');
    };
    await mountGuest();
    fill();
    await click(placeButton());
    expect(count('/api/cart/quote')).toBe(2);
    expect(text()).not.toContain('New total');
    expect(placeButton()?.disabled).toBe(true);
    heldFee.resolve(Response.json({ deliveryFee: '20.00' }));
    await settle();
    expect(text()).toContain('New total ৳47.00');
    expect(placeButton()?.disabled).toBe(false);
  });

  it('ACCOUNT_CLOSING shows the closing alert, disables Place order and keeps the id', async () => {
    orderAnswer = () => apiErrorResponse(409, 'ACCOUNT_CLOSING');
    await mountAccount();
    await click(placeButton());
    expect(text()).toContain("This account is closing and can't place new orders.");
    expect(placeButton()?.disabled).toBe(true);
    expect(stored()?.mode).toBe('account');
    expect(tryAgain()).toBeUndefined();
  });

  it('PLACEMENT_CONFLICT shows the existing Order, empties the guest cart and forgets the id', async () => {
    guestAnswer = () => Response.json({ code: 'PLACEMENT_CONFLICT', message: 'x', requestId: 'r', trackingNumber: 'MW-AAAA-BBBB' }, { status: 409 });
    await mountGuest();
    fill();
    await click(placeButton());
    expect(text()).toContain('Your order MW-AAAA-BBBB was already placed.');
    expect(text()).toContain('Your cart was emptied.');
    expect(requiredElement(container, '.secret-value code').textContent).toBe('MW-AAAA-BBBB');
    expect(readCart()).toEqual([]);
    expect(stored()).toBeNull();
    expect(count('/api/checkout/guest-binding')).toBe(1);
  });

  it('handles a conflict without a valid Tracking Number as an unknown outcome', async () => {
    guestAnswer = () => Response.json({ code: 'PLACEMENT_CONFLICT', message: 'x', requestId: 'r' }, { status: 409 });
    await mountGuest();
    fill();
    await click(placeButton());
    expect(stored()).not.toBeNull();
    expect(requiredElement<HTMLInputElement>(container, '#checkout-city').disabled).toBe(true);
    expect(tryAgain()).toBeTruthy();
  });

  it('an account conflict whose reloaded cart holds lines offers View cart', async () => {
    orderAnswer = () => Response.json({ code: 'PLACEMENT_CONFLICT', message: 'x', requestId: 'r', trackingNumber: 'MW-AAAA-BBBB' }, { status: 409 });
    await mountAccount();
    await click(placeButton());
    expect(text()).toContain('Your order MW-AAAA-BBBB was already placed.');
    expect(text()).not.toContain('Your cart was emptied.');
    expect(requiredElement(container, 'a[href="/cart"]').textContent).toBe('View cart');
  });

  it('an account 404 reloads the address book, preselects its default and keeps the id', async () => {
    orderAnswer = () => {
      addressItems = [saved(office, 'Office', 'Level 4, Gulshan Avenue', true)];
      return apiErrorResponse(404, 'NOT_FOUND');
    };
    await mountAccount();
    await click(placeButton());
    const id = stored()?.placementId;
    expect(container.querySelector('.alert')?.textContent).toMatch(/Check/);
    const radios = [...container.querySelectorAll<HTMLInputElement>('input[name="checkout-address"]')];
    expect(radios).toHaveLength(2);
    expect(radios.find((radio) => radio.checked)?.value).toBe(office);
    orderAnswer = () => Response.json({ order, replayed: false }, { status: 201 });
    await click(placeButton());
    expect(accountPlacements()[1].body).toMatchObject({ placementId: id, savedAddressId: office });
  });
});

describe('after an Order (U-F10)', () => {
  it('empties the guest cart and shows the password once', async () => {
    await mountGuest();
    fill();
    await click(placeButton());
    expect(readCart()).toEqual([]);
    expect(text()).toContain('ABCD-EFGH-JKMN');
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('ABCD-EFGH-JKMN');
  });

  it('reloads the account cart; no View cart once it is empty', async () => {
    await mountAccount();
    await click(placeButton());
    expect(readAccountCart().lines).toEqual([]);
    expect(container.querySelector('a[href="/cart"]')).toBeNull();
  });

  it('an account replay whose reloaded cart holds lines shows View cart and keeps the lines', async () => {
    orderAnswer = () => Response.json({ order, replayed: true });
    await mountAccount();
    await click(placeButton());
    expect(text()).toContain('was already placed.');
    expect(readAccountCart().lines?.map((line) => line.productId)).toEqual([idA]);
    expect(requiredElement(container, 'a[href="/cart"]').textContent).toBe('View cart');
  });

  it('shows no View cart while only the stale pre-answer cart is known', async () => {
    orderAnswer = () => Response.json({ order, replayed: true });
    await mountAccount();
    const held = deferred<Response>();
    const previous = server.intercept;
    server.intercept = (method, path, body) => (method === 'GET' && path === '/api/user/me/cart' ? held.promise : previous?.(method, path, body));
    await click(placeButton());
    expect(text()).toContain('was already placed.');
    expect(container.querySelector('a[href="/cart"]')).toBeNull();
    held.resolve(apiErrorResponse(503, 'UNAVAILABLE'));
    await settle();
    expect(container.querySelector('a[href="/cart"]')).toBeNull();
  });
});

describe('guest checkout email (Ticket 32 D12)', () => {
  const emailInput = () => container.querySelector<HTMLInputElement>('#checkout-email');
  const placedWithFlag = () => Response.json({ order, replayed: false, guestPassword: 'ABCD-EFGH-JKMN', passwordEmail: true }, { status: 201 });

  it('reads the options once in guest mode and hides the field while the option is off', async () => {
    await mountGuest();
    expect(count('/api/checkout/options')).toBe(1);
    expect(emailInput()).toBeNull();
    expect(text()).not.toContain('Email (optional)');
  });

  it('never reads the options for an account checkout', async () => {
    optionsAnswer = () => Response.json({ passwordEmail: true });
    await mountAccount();
    await click(container.querySelectorAll<HTMLInputElement>('input[type="radio"]')[2]);
    expect(paths()).not.toContain('/api/checkout/options');
    expect(emailInput()).toBeNull();
  });

  it('shows the labelled optional field after City and sends a trimmed email only when given', async () => {
    optionsAnswer = () => Response.json({ passwordEmail: true });
    guestAnswer = placedWithFlag;
    await mountGuest();
    const input = emailInput()!;
    expect([input.type, input.autocomplete, input.getAttribute('aria-describedby')]).toEqual(['email', 'email', 'checkout-email-hint']);
    expect(requiredElement(container, 'label[for="checkout-email"]').textContent).toBe('Email (optional)');
    expect(requiredElement(container, '#checkout-email-hint').textContent).toBe('Only used if you ask us to email your password.');
    const ids = [...container.querySelectorAll('#checkout-form input')].map((item) => item.id);
    expect(ids.indexOf('checkout-email')).toBe(ids.indexOf('checkout-city') + 1);
    fill();
    setInputValue(container, '#checkout-email', '  Sana@Example.test ');
    await click(placeButton());
    expect(guestBodies[0]).toMatchObject({ address: typed, email: 'Sana@Example.test' });
    expect(Object.keys(guestBodies[0] as object).sort()).toEqual(['address', 'email', 'expectedTotal', 'lines', 'paymentMethod', 'placementId']);
    expect([...container.querySelectorAll('button')].some((button) => button.textContent === 'Email it to me')).toBe(true);
  });

  it('omits the key when the field is blank', async () => {
    optionsAnswer = () => Response.json({ passwordEmail: true });
    await mountGuest();
    fill();
    setInputValue(container, '#checkout-email', '   ');
    await click(placeButton());
    expect(guestBodies).toHaveLength(1);
    expect(guestBodies[0]).not.toHaveProperty('email');
  });

  it('marks an invalid email, focuses it after the recipient fields and sends nothing', async () => {
    optionsAnswer = () => Response.json({ passwordEmail: true });
    await mountGuest();
    fill({ ...typed, mobile: '0170' });
    setInputValue(container, '#checkout-email', 'a@');
    await click(placeButton());
    expect(document.activeElement).toBe(requiredElement(container, '#checkout-mobile'));
    expect(emailInput()!.getAttribute('aria-invalid')).toBe('true');
    fill(typed);
    await click(placeButton());
    expect(document.activeElement).toBe(emailInput());
    expect(emailInput()!.getAttribute('aria-describedby')).toBe('checkout-email-hint checkout-email-error');
    expect(requiredElement(container, '#checkout-email-error').textContent).toBe('Check this field.');
    expect(count('/api/checkout/guest-binding') + count('/api/checkout/guest-orders')).toBe(0);
    setInputValue(container, '#checkout-email', 'sana@example.test');
    expect(emailInput()!.hasAttribute('aria-invalid')).toBe(false);
  });

  it.each([
    ['a rejected read', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['an error answer', () => apiErrorResponse(500, 'INTERNAL_ERROR')],
  ] as [string, Route][])('hides the field after %s and places without an email key', async (_, answer) => {
    optionsAnswer = answer;
    await mountGuest();
    expect(emailInput()).toBeNull();
    fill();
    await click(placeButton());
    expect(guestBodies).toHaveLength(1);
    expect(guestBodies[0]).not.toHaveProperty('email');
    expect(requiredElement(container, 'h1').textContent).toBe('Order placed');
  });
});

describe('payment method (Ticket 27 U-F2)', () => {
  const online = { ...order, paymentMethod: 'ONLINE' };
  const paymentRadios = () => [...container.querySelectorAll<HTMLInputElement>('input[name="checkout-payment"]')];
  const payButton = () => [...container.querySelectorAll('button')].find((button) => button.textContent === 'Pay ৳44.25 online');
  const chooseOnline = async () => click(paymentRadios()[1]);

  it('defaults to Cash on Delivery and names the online radio "Pay online" with the methods as its description', async () => {
    await mountGuest();
    const [cod, pay] = paymentRadios();
    expect(cod.checked).toBe(true);
    expect(cod.closest('label')?.className).toBe('choice is-selected');
    expect(pay.checked).toBe(false);
    expect(requiredElement(container, `#${pay.getAttribute('aria-labelledby')}`).textContent).toBe('Pay online');
    expect(requiredElement(container, `#${pay.getAttribute('aria-describedby')}`).textContent).toBe('bKash, Nagad, Rocket, card');
    expect(requiredElement(container, '[role="radiogroup"][aria-labelledby="checkout-payment"]')).toBeTruthy();
    await chooseOnline();
    expect(pay.closest('label')?.className).toBe('choice is-selected');
    expect(cod.closest('label')?.className).toBe('choice');
  });

  it('sends the chosen method and offers Pay on the placed ONLINE Order', async () => {
    guestAnswer = () => Response.json({ order: online, replayed: false, guestPassword: 'ABCD-EFGH-JKMN', passwordEmail: false }, { status: 201 });
    await mountGuest();
    await chooseOnline();
    fill();
    await click(placeButton());
    expect(guestBodies[0]).toMatchObject({ paymentMethod: 'ONLINE' });
    expect(payButton()).toBeTruthy();
  });

  it('disables the radios while sending and after an unknown outcome; Try again resends the frozen method', async () => {
    const held = deferred<Response>();
    orderAnswer = () => held.promise;
    await mountAccount();
    await chooseOnline();
    await click(placeButton());
    expect(paymentRadios().every((radio) => radio.disabled)).toBe(true);
    held.reject(new TypeError('Failed to fetch'));
    await settle();
    expect(paymentRadios().every((radio) => radio.disabled)).toBe(true);
    expect(paymentRadios()[1].checked).toBe(true);
    orderAnswer = () => Response.json({ order: { ...online, status: 'CONFIRMED' }, replayed: true });
    await click(tryAgain());
    expect(accountPlacements()).toHaveLength(2);
    expect(accountPlacements()[1].body).toEqual(accountPlacements()[0].body);
    expect(accountPlacements()[1].body).toMatchObject({ paymentMethod: 'ONLINE' });
    expect(requiredElement(container, 'h1').textContent).toBe('Order placed');
    expect(text()).toContain('was already placed.');
    expect(payButton()).toBeTruthy();
  });

  it('after a gateway page opens, pagehide discards the placed view, its password and Pay (U-F11)', async () => {
    guestAnswer = () => Response.json({ order: online, replayed: false, guestPassword: 'ABCD-EFGH-JKMN', passwordEmail: false }, { status: 201 });
    await mountGuest();
    await chooseOnline();
    fill();
    await click(placeButton());
    await click(payButton());
    expect(openGatewayPage).toHaveBeenCalledWith('https://gateway.example.test/gateway/synthetic');
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    await settle();
    expect(text()).not.toContain('ABCD-EFGH-JKMN');
    expect(text()).not.toContain('Order placed');
    expect([...container.querySelectorAll('button')].some((button) => button.textContent?.startsWith('Pay ৳') || button.textContent === 'Opening payment…'))
      .toBe(false);
  });
});
