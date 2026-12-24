// @vitest-environment jsdom
import { act, createElement, Fragment } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GuestOrderList } from '../src/staffOrders/GuestOrderList';
import { apiErrorResponse, deferred, restoredCustomer, restoredStaff } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, settle, SignOutProbe, startSignOut, unmountAll } from './renderWithSession';

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/staff/guest-orders' }));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));

beforeEach(() => router.replace.mockClear());
afterEach(unmountAll);

const guest = (index: number, mobile = '01711000000') => ({
  id: `0a1b2c3d-4e5f-4a6b-8c7d-${String(index).padStart(12, '0')}`, trackingNumber: `MW-TEST-${String(index).padStart(4, '0')}`,
  placedAt: '2026-12-06T09:15:30.123456Z', recipientName: `Synthetic ${index}`, mobile, status: index % 2 ? 'PLACED' : 'CONFIRMED',
  total: '1480.00',
});
const orders = Array.from({ length: 23 }, (_, index) => guest(index + 1));

type Body = { mobile?: string; trackingNumber?: string; page: number };
type Answer = (body: Body) => Response | Promise<Response>;

/** Answers each search from `answer(body)`; `bodies` records every request body. */
async function mount(answer: Answer, restored: unknown = restoredStaff, signOut?: () => Promise<void>) {
  const bodies: Body[] = [];
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restored),
    ...(signOut ? { signOut } : {}),
    authenticatedFetch: async (path, init, read) => {
      expect(path).toBe('/api/staff/guest-orders/search');
      expect(init.method).toBe('POST');
      const body = JSON.parse(init.body as string) as Body;
      bodies.push(body);
      return read(await answer(body));
    },
  });
  const view = await renderWithSession(createElement(Fragment, null,
    signOut ? createElement(SignOutProbe) : null, createElement(GuestOrderList)), source);
  await settle();
  return { view, bodies };
}

/** Every order of `list`, 20 per page, filtered like the API does. */
const list = (all: ReturnType<typeof guest>[]): Answer => ({ mobile, trackingNumber, page }) => {
  const found = all.filter((order) => (!mobile || order.mobile === mobile) && (!trackingNumber || order.trackingNumber === trackingNumber));
  return Response.json({ items: found.slice(page * 20, page * 20 + 20), page, size: 20, totalItems: found.length });
};

const button = (view: HTMLElement, name: string) =>
  [...view.querySelectorAll('button')].find((candidate) => candidate.textContent === name) as HTMLButtonElement;
const field = (view: HTMLElement, label: string) => {
  const target = [...view.querySelectorAll('label')].find((candidate) => candidate.textContent === label);
  return requiredElement<HTMLInputElement>(view, `#${target?.htmlFor}`);
};
const click = async (target: HTMLElement) => { await act(async () => { target.focus(); target.click(); }); await settle(); };
const type = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const range = (view: HTMLElement) => requiredElement(view, '.pager [aria-live]').textContent;

describe('Guest order lookup (U-F2)', () => {
  it('opens on the unfiltered page 1 with the table, notes and range', async () => {
    const logout = deferred<void>();
    const withRejected = orders.map((order, index) => index === 1 ? { ...order, status: 'CANCELLED' } : order);
    const { view, bodies } = await mount(list(withRejected), restoredStaff, () => logout.promise);
    expect(bodies).toEqual([{ page: 0 }]);
    expect(requiredElement(view, 'h1').textContent).toBe('Guest orders');
    expect(view.textContent).toContain('Finding an order doesn\'t prove the caller owns it.');
    expect(view.textContent).toContain('Account orders are never listed here.');
    expect(requiredElement(view, 'caption').textContent).toBe('Guest orders, newest first');
    expect([...view.querySelectorAll('th')].map((header) => header.textContent))
      .toEqual(['Tracking Number', 'Recipient', 'Checkout mobile', 'Status', 'Total']);
    const rows = [...view.querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(20);
    const link = requiredElement(rows[0], 'a');
    expect(link.textContent).toBe('MW-TEST-0001');
    expect(link.getAttribute('href')).toBe(`/staff/orders/${orders[0].id}`);
    expect([...rows[0].querySelectorAll('td')].slice(1).map((cell) => cell.textContent))
      .toEqual(['Synthetic 1', '+880 1711-000000', 'Placed', '৳1,480.00']);
    expect(range(view)).toBe('Showing 1–20 of 23');
    expect(button(view, 'Previous').disabled).toBe(true);
    expect(requiredElement(view, '.table-wrap')).toBeTruthy();
    // A rejected guest Order shows as Cancelled.
    const rejected = requiredElement(rows[1], '.chip');
    expect([rejected.textContent, rejected.className]).toEqual(['Cancelled', 'chip chip-danger']);
    // Customer data is not offered back by the browser.
    for (const label of ['Checkout mobile', 'Tracking Number']) {
      expect(field(view, label).getAttribute('autocomplete')).toBe('off');
    }
    // Nothing of the list stays on screen while the session signs out.
    await startSignOut();
    expect(view.innerHTML).toBe('');
    await act(async () => logout.resolve());
    await settle();
  });

  it('sends the normalized filters on Filter, and the pager uses the last applied ones', async () => {
    const mixed = [...orders.map((order) => ({ ...order })), ...Array.from({ length: 21 }, (_, index) => guest(100 + index, '01822222222'))];
    const { view, bodies } = await mount(list(mixed));
    await type(field(view, 'Checkout mobile'), '+880 1822-222222');
    await type(field(view, 'Tracking Number'), '');
    await click(button(view, 'Filter'));
    expect(bodies.at(-1)).toEqual({ mobile: '01822222222', page: 0 });
    expect(range(view)).toBe('Showing 1–20 of 21');

    await type(field(view, 'Checkout mobile'), '01711000000'); // typed, not submitted
    await click(button(view, 'Next'));
    expect(bodies.at(-1)).toEqual({ mobile: '01822222222', page: 1 });
    expect(range(view)).toBe('Showing 21–21 of 21');
    expect(button(view, 'Next').disabled).toBe(true);

    await type(field(view, 'Tracking Number'), ' mw-test-0003 ');
    await click(button(view, 'Filter'));
    expect(bodies.at(-1)).toEqual({ mobile: '01711000000', trackingNumber: 'MW-TEST-0003', page: 0 });
    expect(view.querySelectorAll('tbody tr')).toHaveLength(1);
  });

  it('shows an inline error linked to the field, focuses it and sends no request', async () => {
    const { view, bodies } = await mount(list(orders));
    const mobile = field(view, 'Checkout mobile');
    await type(mobile, '0171');
    await click(button(view, 'Filter'));
    const error = requiredElement(view, '.field-error');
    expect(error.textContent).toBe('Enter a valid mobile number.');
    expect(mobile.getAttribute('aria-describedby')).toBe(error.id);
    expect(document.activeElement).toBe(mobile);

    await type(mobile, '');
    await type(field(view, 'Tracking Number'), 'MW-IIII-0000');
    await click(button(view, 'Filter'));
    expect(view.querySelector('.field-error')?.textContent).toBe('Enter a valid Tracking Number.');
    expect(field(view, 'Tracking Number').getAttribute('aria-describedby')).toBe(requiredElement(view, '.field-error').id);
    expect(document.activeElement).toBe(field(view, 'Tracking Number'));
    expect(bodies).toEqual([{ page: 0 }]);
  });

  it('Clear empties inputs and errors and shows the unfiltered page 1', async () => {
    const { view, bodies } = await mount(list(orders));
    await type(field(view, 'Checkout mobile'), '01711000000');
    await click(button(view, 'Next'));
    await click(button(view, 'Filter'));
    expect(bodies.at(-1)).toEqual({ mobile: '01711000000', page: 0 });
    await type(field(view, 'Tracking Number'), 'bad');
    await click(button(view, 'Filter'));
    expect(view.querySelector('.field-error')).not.toBeNull();

    await click(button(view, 'Clear'));
    expect(field(view, 'Checkout mobile').value).toBe('');
    expect(field(view, 'Tracking Number').value).toBe('');
    expect(view.querySelector('.field-error')).toBeNull();
    expect(bodies.at(-1)).toEqual({ page: 0 });
    expect(range(view)).toBe('Showing 1–20 of 23');
  });

  it('shows the empty sentence with no table or pager', async () => {
    const { view } = await mount(list([]));
    expect(view.textContent).toContain('No guest orders match.');
    expect(view.querySelector('table')).toBeNull();
    expect(view.querySelector('.pager')).toBeNull();
  });

  it('shows a failed load as one focused alert with Try again that reads the same filters again', async () => {
    let reads = 0;
    const { view, bodies } = await mount((body) => [1, 3].includes(++reads) ? apiErrorResponse(503, 'INTERNAL_ERROR') : list(orders)(body));
    const alert = requiredElement(view, '[role="alert"]');
    expect(alert.textContent).toBe('The request could not be completed.');
    expect(document.activeElement).toBe(alert);
    expect(view.querySelector('tbody tr')).toBeNull();
    await click(button(view, 'Try again'));
    expect(bodies).toEqual([{ page: 0 }, { page: 0 }]);
    expect(view.querySelectorAll('tbody tr')).toHaveLength(20);
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));

    await type(field(view, 'Checkout mobile'), '01822222222');
    await click(button(view, 'Filter'));
    await click(button(view, 'Try again'));
    expect(bodies.at(-1)).toEqual({ mobile: '01822222222', page: 0 });
    expect(view.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows only the answer for the last request', async () => {
    const slow = deferred<Response>();
    const { view } = await mount((body) => body.mobile ? slow.promise : list(orders)(body));
    await type(field(view, 'Checkout mobile'), '01822222222');
    await click(button(view, 'Filter'));
    await click(button(view, 'Clear'));
    await act(async () => slow.resolve(list([guest(900, '01822222222')])({ mobile: '01822222222', page: 0 }) as Response));
    await settle();
    expect(view.querySelectorAll('tbody tr')).toHaveLength(20);
    expect(range(view)).toBe('Showing 1–20 of 23');
  });

  it('sends a Customer session to /account without a request', async () => {
    const { bodies } = await mount(list(orders), restoredCustomer);
    expect(router.replace).toHaveBeenCalledWith('/account');
    expect(bodies).toEqual([]);
  });
});
