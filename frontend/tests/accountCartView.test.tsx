// @vitest-environment jsdom
import { act, createElement, Fragment, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSession } from '../src/auth/SessionProvider';
import { AccountCartSync } from '../src/cart/AccountCartSync';
import { AddToCartButton } from '../src/cart/AddToCartButton';
import { AddToCartForm } from '../src/cart/AddToCartForm';
import { readAccountCart, resetAccountCart } from '../src/cart/accountCartStore';
import { CartLink } from '../src/cart/CartLink';
import { CartView } from '../src/cart/CartView';
import type { ApiFetch } from '../src/lib/api';
import { addToCart, cartStorageKey, readMergeId, resetCartForTests } from '../src/cart/cartStore';
import { resetMergeNoticeForTests } from '../src/cart/mergeNotice';
import {
  accountCartRoutes, apiErrorResponse, deferred, restoredCustomer, restoredStaff, type FakeAccountLine, type FakeCartProduct,
} from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, setInputValue, settle, unmountAll } from './renderWithSession';

vi.mock('next/navigation', () => ({ usePathname: () => '/cart', useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));
vi.mock('next/image', () => ({ default: ({ preload, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { preload?: boolean }) =>
  createElement('img', { ...props, 'data-preload': preload ? 'true' : undefined }) }));

const idA = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01';
const idB = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e02';
const idC = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e03';
const product = (name: string, price: string): FakeCartProduct => ({ name, saleUnit: 'Strip of 10 tablets', price });
const napa = { productId: idB, name: 'Napa', saleUnit: 'Strip of 10 tablets', price: '12.00' };

let server: ReturnType<typeof accountCartRoutes>;
let quoteFetch: ReturnType<typeof vi.fn<ApiFetch>>;
let container: HTMLElement;

function serve(lines: FakeAccountLine[]) {
  server = accountCartRoutes({
    lines, catalog: { [idA]: product('Cetrizol 10', '27.00'), [idB]: product('Napa', '12.00'), [idC]: product('Glucosense', '1150.00') },
  });
}

async function mount(element: ReactElement, overrides: Parameters<typeof createSessionSource>[0] = {}) {
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restoredCustomer), authenticatedFetch: server.authenticatedFetch, ...overrides,
  });
  container = await renderWithSession(createElement(Fragment, null, createElement(AccountCartSync), element), source);
  await settle();
}
const cartView = () => createElement(CartView, { api: { baseUrl: 'https://api.example.test', fetch: quoteFetch } });
const button = (label: string) => requiredElement<HTMLButtonElement>(container, `button[aria-label="${label}"]`);
function SignOut() {
  const { signOut } = useSession();
  return createElement('button', { id: 'test-sign-out', onClick: () => void signOut() });
}
const click = async (target: HTMLElement) => {
  await act(async () => { target.click(); });
  await settle();
};
const routes = () => server.requests.map(({ method, path }) => `${method} ${path.replace('/api/user/me/cart', '')}`);
const text = () => container.textContent ?? '';

beforeEach(() => {
  sessionStorage.clear();
  resetCartForTests();
  resetMergeNoticeForTests();
  resetAccountCart();
  // Ticket 25: the only anonymous request of the account /cart is the Delivery Fee read.
  quoteFetch = vi.fn<ApiFetch>(async (url) => (url.pathname === '/api/checkout/delivery-fee'
    ? Response.json({ deliveryFee: '17.25' }) : Response.json({}, { status: 500 })));
  serve([{ productId: idA, quantity: 1, seenPrice: '27.00' }]);
});
afterEach(async () => {
  await unmountAll();
  resetAccountCart();
  vi.restoreAllMocks();
});

describe('signed-in cards, form and header (T24 U-F29–U-F31)', () => {
  it('T24 U-F29 Add waits for the account cart, then sends the absolute quantity', async () => {
    const held = deferred<Response>();
    server.intercept = (method) => (method === 'GET' ? held.promise : undefined);
    await mount(createElement(AddToCartButton, napa));
    const add = button('Add Napa to cart');
    expect(add.disabled).toBe(true);
    expect(add.getAttribute('aria-busy')).toBe('true');
    server.intercept = undefined;
    held.resolve(server.answer('GET', '/api/user/me/cart', undefined));
    await settle();
    expect(add.disabled).toBe(false);
    expect(add.hasAttribute('aria-busy')).toBe(false);
    await click(add);
    expect(server.requests.at(-1)).toEqual({ method: 'PUT', path: `/api/user/me/cart/lines/${idB}`, body: { quantity: 1 } });
    expect(button('Increase quantity of Napa')).toBeTruthy();
  });

  it('T24 U-F29 a refused add returns the card to Add with the reason under it', async () => {
    server.intercept = (method) => (method === 'PUT' ? apiErrorResponse(409, 'CART_FULL') : undefined);
    await mount(createElement(AddToCartButton, napa));
    await click(button('Add Napa to cart'));
    expect(button('Add Napa to cart')).toBeTruthy();
    expect(requiredElement(container, '.cart-note').textContent).toBe('Your cart can have up to 50 different Products.');
    expect(readAccountCart().lines?.map((line) => line.productId)).toEqual([idA]);
  });

  it('a failed add returns the card and the form to Add and says so', async () => {
    const failed = "We couldn't update your cart. Try again.";
    const failPut = () => {
      server.intercept = (method) => (method === 'PUT' ? apiErrorResponse(500, 'INTERNAL_ERROR') : undefined);
    };
    failPut();
    await mount(createElement(AddToCartButton, napa));
    await click(button('Add Napa to cart'));
    expect(button('Add Napa to cart')).toBeTruthy();
    expect(requiredElement(container, '.cart-note').textContent).toBe(failed);
    expect(container.querySelector('.stepper')).toBeNull();
    expect(text()).not.toContain('Added');
    expect(sessionStorage.getItem(cartStorageKey)).toBeNull();

    await unmountAll();
    resetAccountCart();
    serve([]);
    failPut();
    await mount(createElement(AddToCartForm, napa));
    await click(requiredElement(container, 'button[type="submit"]'));
    expect(server.calls('PUT')).toHaveLength(1);
    expect(requiredElement(container, '.cart-message').textContent).toBe(failed);
    expect(container.querySelector('a[href="/cart"]')).toBeNull();
    expect(sessionStorage.getItem(cartStorageKey)).toBeNull();
  });

  it('T24 U-F29 a failed read keeps Add disabled', async () => {
    server.intercept = () => apiErrorResponse(500, 'INTERNAL_ERROR');
    await mount(createElement(AddToCartButton, napa));
    const add = button('Add Napa to cart');
    expect(add.disabled).toBe(true);
    expect(add.hasAttribute('aria-busy')).toBe(false);
  });

  it('T24 U-F31 the header counts the account cart, 0 until it has loaded', async () => {
    const held = deferred<Response>();
    server.intercept = () => held.promise;
    await mount(createElement(CartLink));
    const link = requiredElement(container, 'a.cart-link');
    expect(link.getAttribute('aria-label')).toBe('Cart, 0 Products');
    held.resolve(server.answer('GET', '/api/user/me/cart', undefined));
    await settle();
    expect(link.getAttribute('aria-label')).toBe('Cart, 1 Product');
  });

  it('T24 U-F30 the Product page form waits while loading and caps an add at 99', async () => {
    serve([{ productId: idB, quantity: 98, seenPrice: '12.00' }]);
    const held = deferred<Response>();
    server.intercept = (method) => (method === 'GET' ? held.promise : undefined);
    await mount(createElement(AddToCartForm, napa));
    const submit = requiredElement<HTMLButtonElement>(container, 'button[type="submit"]');
    expect(submit.disabled).toBe(true);
    expect(submit.getAttribute('aria-busy')).toBe('true');
    server.intercept = undefined;
    held.resolve(server.answer('GET', '/api/user/me/cart', undefined));
    await settle();
    setInputValue(container, 'input', '5');
    await click(submit);
    expect(server.requests.at(-1)?.body).toEqual({ quantity: 99 });
    expect(requiredElement(container, '.cart-message').textContent).toBe('You can add up to 99 of Strip of 10 tablets.');
    expect(container.querySelector('a[href="/cart"]')).not.toBeNull();
  });
});

describe('signed-in /cart (T24 U-F32–U-F40)', () => {
  it('T24 U-F32 shows the server copy without a quote request or the sign-in prompt', async () => {
    const logout = deferred<void>();
    await mount(createElement(Fragment, null, createElement(SignOut), cartView()), { signOut: () => logout.promise });
    expect(text()).toContain('Cetrizol 10');
    expect(requiredElement(container, '.totals').getAttribute('aria-busy')).toBeNull();
    expect(container.querySelector('.cart-prompt')).toBeNull();
    expect(quoteFetch.mock.calls.map(([url]) => url.pathname)).toEqual(['/api/checkout/delivery-fee']);
    expect(routes()).toEqual(['GET ']);
    expect(requiredElement(container, '.totals').textContent).toMatch(/Delivery\s*৳17\.25/);
    expect(requiredElement(container, '.totals .grand').textContent).toMatch(/Total\s*৳44\.25/);
    expect(requiredElement(container, 'a[href="/checkout"]').textContent).toBe('Checkout');

    // While the logout is in flight the account lines are already gone: the cleared guest cart shows.
    await click(requiredElement(container, '#test-sign-out'));
    expect(text()).toContain('Your cart is empty');
    expect(text()).not.toContain('Cetrizol 10');
    expect(text()).not.toContain('Updating prices…');
    await act(async () => logout.resolve());
  });

  it('T25 U-F13 a staff session is offered Checkout too', async () => {
    const source = createSessionSource({
      restoreSession: vi.fn().mockResolvedValue(restoredStaff), authenticatedFetch: server.authenticatedFetch,
    });
    container = await renderWithSession(createElement(Fragment, null, createElement(AccountCartSync), cartView()), source);
    await settle();
    expect(requiredElement(container, 'a[href="/checkout"]').textContent).toBe('Checkout');
  });

  it('T24 U-F33 − at 1 removes the line and shows the empty cart', async () => {
    await mount(cartView());
    await click(button('Decrease quantity of Cetrizol 10'));
    expect(routes()).toEqual(['GET ', `DELETE /lines/${idA}`]);
    expect(text()).toContain('Your cart is empty');
  });

  it('T24 U-F34 while an edit is pending the line total and summary wait, then show the answer', async () => {
    await mount(cartView());
    const held = deferred<Response>();
    server.intercept = (method) => (method === 'PUT' ? held.promise : undefined);
    await click(button('Increase quantity of Cetrizol 10'));
    expect(requiredElement(container, '.stepper span').textContent).toBe('2');
    expect(requiredElement(container, '.totals').getAttribute('aria-busy')).toBe('true');
    expect(container.querySelector('.line-item .right > strong')).toBeNull();
    expect(container.querySelector('.totals .grand')).toBeNull();
    expect(container.querySelector('a[href="/checkout"]')).toBeNull();
    server.intercept = undefined;
    held.resolve(server.answer('PUT', `/api/user/me/cart/lines/${idA}`, { quantity: 2 }));
    await settle();
    expect(requiredElement(container, '.totals').getAttribute('aria-busy')).toBeNull();
    expect(container.querySelector('.totals .grand')).not.toBeNull();
    expect(container.querySelector('a[href="/checkout"]')).not.toBeNull();
    expect(container.querySelector('.line-item .right > strong')?.textContent).toMatch(/54/);
  });

  it('T24 U-F35 a failed read shows one alert, and Try again reads the cart again', async () => {
    server.intercept = () => apiErrorResponse(500, 'INTERNAL_ERROR');
    await mount(cartView());
    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(text()).toContain("We couldn't load your cart. Try again.");
    server.intercept = undefined;
    await click([...container.querySelectorAll('button')].find((item) => item.textContent === 'Try again')!);
    expect(routes()).toEqual(['GET ', 'GET ']);
    expect(text()).toContain('Cetrizol 10');
  });

  it('T24 U-F36 a failed merge shows the cart with an alert; Try again resends the same merge id', async () => {
    addToCart(idB, 2, napa);
    const mergeId = readMergeId();
    server.intercept = (method) => (method === 'POST' ? apiErrorResponse(500, 'INTERNAL_ERROR') : undefined);
    await mount(cartView());
    expect(text()).toContain("We couldn't add the Products from this device to your cart. Try again.");
    expect(text()).toContain('Cetrizol 10');
    server.intercept = undefined;
    await click([...container.querySelectorAll('button')].find((item) => item.textContent === 'Try again')!);
    const merges = server.calls('POST').map((request) => (request.body as { mergeId: string }).mergeId);
    expect(merges).toEqual([mergeId, mergeId]);
    expect(text()).toContain('Napa');
    expect(text()).not.toContain("We couldn't add the Products");
  });

  it('T24 U-F37 a closing account keeps the controls focusable but inert, and says why', async () => {
    serve([{ productId: idA, quantity: 2, seenPrice: '27.00' }]);
    await mount(cartView());
    expect(container.querySelector('a[href="/checkout"]')).not.toBeNull();
    server.closing = true;
    await click(button('Increase quantity of Cetrizol 10'));
    expect(requiredElement(container, '.cart-notices').textContent).toContain("Your account is closing, so your cart can't be changed.");
    expect(container.querySelector('a[href="/checkout"]')).toBeNull();
    const increase = button('Increase quantity of Cetrizol 10');
    expect(increase.getAttribute('aria-disabled')).toBe('true');
    expect(increase.disabled).toBe(false);
    const before = server.requests.length;
    await click(increase);
    await click(button('Remove Cetrizol 10'));
    expect(server.requests).toHaveLength(before);
    expect(requiredElement(container, '.stepper span').textContent).toBe('2');
  });

  it('T24 U-F38 a failed update returns the line to the server copy with a notice', async () => {
    await mount(cartView());
    server.intercept = (method) => (method === 'PUT' ? apiErrorResponse(500, 'INTERNAL_ERROR') : undefined);
    await click(button('Increase quantity of Cetrizol 10'));
    const notice = requiredElement(container, '.cart-notices .alert-danger');
    expect(notice.textContent).toBe("We couldn't update your cart. Try again.");
    expect(notice.getAttribute('role')).toBeNull();
    expect(requiredElement(container, '.stepper span').textContent).toBe('1');
  });

  it('a failed Remove keeps the line', async () => {
    await mount(cartView());
    server.intercept = (method) => (method === 'DELETE' ? apiErrorResponse(500, 'INTERNAL_ERROR') : undefined);
    await click(button('Remove Cetrizol 10'));
    expect(routes()).toContain(`DELETE /lines/${idA}`);
    expect(requiredElement(container, '.cart-notices .alert-danger').textContent).toBe("We couldn't update your cart. Try again.");
    expect(requiredElement(container, '.stepper span').textContent).toBe('1');
    expect(button('Remove Cetrizol 10').disabled).toBe(false);
  });

  it('T24 focus after Remove goes to the next Remove, else the previous one, else the empty heading', async () => {
    serve([{ productId: idA, quantity: 1, seenPrice: '27.00' }, { productId: idB, quantity: 1, seenPrice: '12.00' },
      { productId: idC, quantity: 1, seenPrice: '1150.00' }]);
    await mount(cartView());
    await click(button('Remove Napa'));
    expect(document.activeElement).toBe(button('Remove Glucosense'));
    await click(button('Remove Glucosense'));
    expect(document.activeElement).toBe(button('Remove Cetrizol 10'));
    await click(button('Remove Cetrizol 10'));
    expect(document.activeElement?.tagName).toBe('H2');
    expect(document.activeElement?.textContent).toBe('Your cart is empty');
  });

  it('T24 U-F39 shows the merge outcome and a price change once, and marks the prices seen once', async () => {
    serve([{ productId: idA, quantity: 98, seenPrice: '27.00' }]);
    addToCart(idA, 5, { name: 'Cetrizol 10', saleUnit: 'Strip of 10 tablets', price: '27.00' });
    addToCart(idB, 1, { ...napa, price: '10.00' });
    // A Product that is no longer sold, stored under a name that holds markup.
    const markup = '<b>Old</b> <img src=x onerror="alert(1)">';
    delete server.catalog[idC];
    addToCart(idC, 1, { ...napa, name: markup });
    await mount(cartView());
    const notices = requiredElement(container, '.cart-notices');
    expect(notices.textContent).toContain(`${markup} is no longer available and was not added.`);
    expect(notices.querySelector('b, img')).toBeNull();
    expect(notices.textContent).toContain('You can have up to 99 of Strip of 10 tablets, so Cetrizol 10 is now 99.');
    expect(notices.textContent?.match(/Napa is now/g)).toHaveLength(1);
    expect(server.calls('PUT').map((request) => request.path)).toEqual(['/api/user/me/cart/seen-prices']);
    await settle();
    expect(server.calls('PUT')).toHaveLength(1);
  });

  it('while the session restores, an empty tab cart shows loading, never "Your cart is empty"', async () => {
    const restored = deferred<typeof restoredCustomer>();
    const source = createSessionSource({ restoreSession: vi.fn(() => restored.promise), authenticatedFetch: server.authenticatedFetch });
    container = await renderWithSession(createElement(Fragment, null, createElement(AccountCartSync), cartView()), source);
    expect(text()).toContain('Updating prices…');
    expect(text()).not.toContain('Your cart is empty');
    restored.resolve(restoredCustomer);
    await settle();
    await settle();
    expect(text()).toContain('Cetrizol 10');
  });

  it('while the account cart loads, shows loading, never "Your cart is empty"', async () => {
    const held = deferred<Response>();
    server.intercept = () => held.promise;
    await mount(cartView());
    expect(text()).toContain('Updating prices…');
    expect(text()).not.toContain('Your cart is empty');
    held.resolve(server.answer('GET', '/api/user/me/cart', undefined));
    await settle();
    expect(text()).toContain('Cetrizol 10');
  });

  it('T24 U-F40 a line no longer sold keeps a neutral name and offers only Remove', async () => {
    serve([{ productId: idA, quantity: 1, seenPrice: '27.00' }, { productId: idC, quantity: 1, seenPrice: null }]);
    delete server.catalog[idC];
    await mount(cartView());
    expect(text()).toContain('A Product in your cart');
    expect(text()).toContain('This Product is no longer available. Remove it from your cart.');
    expect(container.querySelector('button[aria-label="Increase quantity of A Product in your cart"]')).toBeNull();
    await click(button('Remove A Product in your cart'));
    expect(routes()).toContain(`DELETE /lines/${idC}`);
  });
});
