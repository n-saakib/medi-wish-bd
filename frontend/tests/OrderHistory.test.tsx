// @vitest-environment jsdom
import { act, createElement, Fragment } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSession } from '../src/auth/SessionProvider';
import { formatTaka } from '../src/lib/catalog';
import { OrderHistory } from '../src/orders/OrderHistory';
import { apiErrorResponse, deferred, orderDetailBody, orderRoutes, restoredCustomer } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/account/orders' }));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));

beforeEach(() => router.replace.mockClear());
afterEach(unmountAll);

type Answer = (url: URL) => Response | Promise<Response>;
/** Signs in again, which starts a new session generation. */
function SignInAgain() {
  const session = useSession();
  return createElement('button', { id: 'test-sign-in', onClick: () => void session.signIn('sana', 'synthetic-password') }, 'Test sign in');
}

/** Signs out; the mounted list stays, as it does until the sign-out redirect. */
function SignOut() {
  const session = useSession();
  return createElement('button', { id: 'test-sign-out', onClick: () => void session.signOut() }, 'Test sign out');
}

const guestPrompt = (view: HTMLElement) => [...view.querySelectorAll('p')].find((line) => line.textContent === 'Ordered as a guest? Track it here');
const orders = (count: number) => Array.from({ length: count }, (_, index) => orderDetailBody(index + 1));
const fromRoutes = (routes: ReturnType<typeof orderRoutes>): Answer => (url) => routes[url.pathname](new Request(url));

async function mount(answer: Answer, restoreSession = vi.fn().mockResolvedValue(restoredCustomer),
  overrides: Parameters<typeof createSessionSource>[0] = {}, locale: 'en' | 'bn' = 'en') {
  const urls: URL[] = [];
  const source = createSessionSource({
    ...overrides,
    restoreSession,
    authenticatedFetch: async (path, _init, read) => {
      const url = new URL(path, 'https://api.example.test');
      urls.push(url);
      return read(await answer(url));
    },
  });
  const view = await renderWithSession(createElement(Fragment, null, createElement(SignInAgain), createElement(SignOut),
    createElement(OrderHistory)), source, { locale });
  await settle();
  return { view, requested: () => urls.map((url) => `${url.pathname}${url.search}`) };
}

const button = (view: HTMLElement, name: string) =>
  [...view.querySelectorAll('button')].find((element) => element.textContent === name) as HTMLButtonElement;
const trackingNumbers = (view: HTMLElement) => [...view.querySelectorAll('tbody a')].map((link) => link.textContent);
async function press(element: HTMLButtonElement) {
  await act(async () => { element.focus(); element.click(); });
  await settle();
}

describe('Order history (U-F2)', () => {
  it('bn shows the total and the placed date in Bengali digits', async () => {
    const list = orders(1);
    const { view } = await mount(fromRoutes(orderRoutes(list)), undefined, {}, 'bn');
    const row = requiredElement(view, 'tbody tr');
    const total = requiredElement(row, 'td.num').textContent!;
    expect(total).toBe(formatTaka(list[0].summary.total, '৳', 'bn'));
    expect(total).toMatch(/[০-৯]/);
    expect(total).not.toMatch(/[0-9]/);
    expect(requiredElement(row, '.small.muted').textContent).toMatch(/[০-৯]{1,2}\s+\S+\s+[০-৯]{4}/);
  });

  it('shows loading while the session restores, then the rows newest first', async () => {
    const restore = deferred<typeof restoredCustomer>();
    const list = orders(2);
    const { view, requested } = await mount(fromRoutes(orderRoutes(list)), vi.fn(() => restore.promise));
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Loading your orders…');
    expect(guestPrompt(view)).toBeUndefined();
    await act(async () => restore.resolve(restoredCustomer));
    await settle();

    expect(requested()).toEqual(['/api/user/me/orders?page=0']);
    expect(requiredElement(view, 'h1').textContent).toBe('My orders');
    expect(requiredElement(view, 'caption').textContent).not.toBe('');
    expect([...view.querySelectorAll('thead th[scope="col"] > .sr-only')].map((cell) => cell.textContent))
      .toEqual(['Order', 'Status', 'Total']);
    const rows = [...view.querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(2);
    const link = requiredElement<HTMLAnchorElement>(rows[0], 'a.orders-link');
    expect(link.getAttribute('href')).toBe(`/account/orders/${list[0].id}`);
    expect(link.textContent).toBe(list[0].trackingNumber);
    expect(rows[0].textContent).toContain('6 Dec 2026, 3:15 pm');
    expect(requiredElement(rows[0], '.chip').textContent).toBe('Placed');
    expect(requiredElement(rows[0], 'td.num').textContent).toBe('৳71.25');
    expect(view.querySelector('.pager')).toBeNull();
    expect(guestPrompt(view)?.querySelector('a')?.getAttribute('href')).toBe('/track');
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('shows the empty state with Start shopping as the only primary action', async () => {
    const { view } = await mount(fromRoutes(orderRoutes([])));
    expect(requiredElement(view, 'h2').textContent).toBe('No orders yet');
    const start = requiredElement<HTMLAnchorElement>(view, 'a.btn-primary');
    expect(start.getAttribute('href')).toBe('/');
    expect(start.textContent).toBe('Start shopping');
    expect(view.querySelectorAll('.btn-primary')).toHaveLength(1);
    expect(view.querySelector('table')).toBeNull();
    expect(guestPrompt(view)?.querySelector('a')?.getAttribute('href')).toBe('/track');
  });

  it('pages by Previous and Next, keeps the rows while loading, and keeps focus in the pager', async () => {
    const list = orders(23);
    const routes = orderRoutes(list);
    const held = deferred<Response>();
    const { view, requested } = await mount((url) => url.searchParams.get('page') === '1' ? held.promise : fromRoutes(routes)(url));
    expect(requiredElement(view, '.pager').textContent).toContain('Page 1 of 2');
    expect(button(view, 'Previous').disabled).toBe(true);

    await press(button(view, 'Next'));
    expect(requested().at(-1)).toBe('/api/user/me/orders?page=1');
    expect(trackingNumbers(view)).toHaveLength(20);
    expect(button(view, 'Next').disabled).toBe(false);

    await act(async () => held.resolve(await fromRoutes(routes)(new URL('https://api.example.test/api/user/me/orders?page=1'))));
    await settle();
    expect(trackingNumbers(view)).toEqual(list.slice(20).map((order) => order.trackingNumber));
    expect(requiredElement(view, '.pager').textContent).toContain('Page 2 of 2');
    expect(button(view, 'Next').disabled).toBe(true);
    expect(document.activeElement).toBe(button(view, 'Previous'));
  });

  it('shows only the answer for the page asked for last', async () => {
    const list = orders(45);
    const routes = orderRoutes(list);
    const third = deferred<Response>();
    const { view } = await mount((url) => url.searchParams.get('page') === '2' ? third.promise : fromRoutes(routes)(url));
    await press(button(view, 'Next'));
    expect(requiredElement(view, '.pager').textContent).toContain('Page 2 of 3');
    await press(button(view, 'Next'));
    await press(button(view, 'Previous'));
    expect(requiredElement(view, '.pager').textContent).toContain('Page 1 of 3');

    await act(async () => third.resolve(await fromRoutes(routes)(new URL('https://api.example.test/api/user/me/orders?page=2'))));
    await settle();
    expect(requiredElement(view, '.pager').textContent).toContain('Page 1 of 3');
    expect(trackingNumbers(view)[0]).toBe(list[0].trackingNumber);
  });

  it('shows a failed load with Try again beside the alert, which reloads', async () => {
    let reads = 0;
    const routes = orderRoutes(orders(1));
    const { view, requested } = await mount((url) => ++reads === 1 ? apiErrorResponse(500, 'INTERNAL_ERROR') : fromRoutes(routes)(url));
    const alert = requiredElement(view, '[role="alert"]');
    expect(alert.textContent).toContain('The request could not be completed.');
    expect(alert.querySelector('button')).toBeNull();
    expect(view.querySelector('table')).toBeNull();
    expect(guestPrompt(view)).toBeUndefined();
    await press(button(view, 'Try again'));
    expect(requested()).toEqual(['/api/user/me/orders?page=0', '/api/user/me/orders?page=0']);
    expect(view.querySelector('[role="alert"]')).toBeNull();
    expect(trackingNumbers(view)).toEqual([orders(1)[0].trackingNumber]);
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
  });

  it('shows a failed page turn with the alert; Try again reads the same page', async () => {
    let failed = false;
    const routes = orderRoutes(orders(23));
    const { view, requested } = await mount((url) => url.searchParams.get('page') === '1' && !failed
      ? (failed = true, apiErrorResponse(500, 'INTERNAL_ERROR')) : fromRoutes(routes)(url));
    await press(button(view, 'Next'));
    expect(requiredElement(view, '[role="alert"]').textContent).toContain('The request could not be completed.');
    expect(view.querySelector('table')).toBeNull();
    await press(button(view, 'Try again'));
    expect(requested()).toEqual(['/api/user/me/orders?page=0', '/api/user/me/orders?page=1', '/api/user/me/orders?page=1']);
    expect(requiredElement(view, '.pager').textContent).toContain('Page 2 of 2');
    expect(trackingNumbers(view)).toHaveLength(3);
  });

  it('discards an answer for an earlier session', async () => {
    const earlier = deferred<Response>();
    const logout = deferred<void>();
    let reads = 0;
    const later = orders(2).slice(1);
    const { view } = await mount(() => ++reads === 1 ? earlier.promise : fromRoutes(orderRoutes(later))(
      new URL('https://api.example.test/api/user/me/orders?page=0')), undefined, { signOut: () => logout.promise });
    await act(async () => { requiredElement<HTMLButtonElement>(view, '#test-sign-in').click(); });
    await settle();
    expect(trackingNumbers(view)).toEqual([later[0].trackingNumber]);
    await act(async () => earlier.resolve(Response.json({ items: [], page: 0, size: 20, totalItems: 0 })));
    await settle();
    expect(trackingNumbers(view)).toEqual([later[0].trackingNumber]);
    expect(view.textContent).not.toContain('No orders yet');
    await act(async () => { requiredElement<HTMLButtonElement>(view, '#test-sign-out').click(); });
    await settle();
    // Nothing of the list shows while the sign-out is still held: only the test's own buttons are left.
    expect(view.textContent).toBe('Test sign inTest sign out');
  });

  it('sends a signed-out visitor to sign-in without a request', async () => {
    const { requested } = await mount(() => { throw new Error('no request expected'); }, vi.fn().mockResolvedValue(null));
    expect(router.replace).toHaveBeenCalledWith('/sign-in');
    expect(requested()).toEqual([]);
  });
});

it('shows the three delivery outcomes as status text with no tracker in the list (Ticket 41 U-F2)', async () => {
  const { view } = await mount(fromRoutes(orderRoutes([
    { ...orderDetailBody(4), status: 'CANCELLED' }, { ...orderDetailBody(3), status: 'RETURNED' },
    { ...orderDetailBody(2), status: 'FAILED_DELIVERY' }, { ...orderDetailBody(1), status: 'DELIVERED' },
  ])));
  expect([...view.querySelectorAll('tbody .chip')].map((chip) => [chip.textContent, chip.className])).toEqual([
    ['Cancelled', 'chip chip-danger'], ['Returned', 'chip chip-danger'], ['Delivery attempt failed', 'chip chip-warn'],
    ['Delivered', 'chip chip-success']]);
  expect(view.querySelector('.progress')).toBeNull();
  // A rejected Order shows only as Cancelled.
  expect(view.textContent).not.toMatch(/approv|reject|reason|refund/i);
});
