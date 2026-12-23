// @vitest-environment jsdom
import { act, createElement, Fragment } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffOrderFilter } from '../src/lib/staffOrders';
import { StaffOrderList } from '../src/staffOrders/StaffOrderList';
import { apiErrorResponse, deferred, restoredCustomer, restoredStaff, staffOrderBody, staffOrderItem } from './fakeApi';
import {
  createSessionSource, renderWithSession, requiredElement, settle, SignOutProbe, startSignOut, unmountAll,
} from './renderWithSession';

const router = vi.hoisted(() => ({ replace: vi.fn() }));
// Ticket 48 D16: the hook, not window.location, says whether the address names a tab; each test sets `search.current`.
const search = vi.hoisted(() => ({ current: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => router, usePathname: () => '/staff/orders', useSearchParams: () => new URLSearchParams(search.current),
}));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));

const replaceState = vi.spyOn(window.history, 'replaceState');

// A block body: a returned mock would be run by vitest as the hook's cleanup.
beforeEach(() => { router.replace.mockClear(); replaceState.mockClear(); search.current = ''; });
afterEach(unmountAll);

const placed = Array.from({ length: 23 }, (_, index) => staffOrderItem(staffOrderBody(index + 1)));
const confirmed = { ...staffOrderItem(staffOrderBody(40)), orderType: 'GUEST', status: 'CONFIRMED', review: 'PENDING' };

/** Answers each queue request from `answer(status, page)`; `status` is null for All. */
async function mount(answer: (status: string | null, page: number, params: URLSearchParams) => Response | Promise<Response>, restored: unknown = restoredStaff,
  initialFilter?: StaffOrderFilter, signOut?: () => Promise<void>) {
  const queries: string[] = [];
  const source = createSessionSource({
    ...(signOut && { signOut }),
    restoreSession: vi.fn().mockResolvedValue(restored),
    authenticatedFetch: async (path, _init, read) => {
      const url = new URL(path, 'https://api.example.test');
      queries.push(url.search);
      return read(await answer(url.searchParams.get('status'), Number(url.searchParams.get('page')), url.searchParams));
    },
  });
  const view = await renderWithSession(createElement(Fragment, null, createElement(SignOutProbe),
    createElement(StaffOrderList, initialFilter ? { initialFilter } : undefined)), source);
  await settle();
  return { view, queries };
}

/** A queue of `orders`, 20 per page. */
const queue = (orders: unknown[]) => (_: string | null, page: number) =>
  Response.json({ items: orders.slice(page * 20, page * 20 + 20), page, size: 20, totalItems: orders.length });

const button = (view: HTMLElement, name: string) =>
  [...view.querySelectorAll('button')].find((candidate) => candidate.textContent === name) as HTMLButtonElement;
const cells = (row: Element) => [...row.querySelectorAll('td')].map((cell) => cell.textContent);
const click = async (target: HTMLElement) => { await act(async () => { target.focus(); target.click(); }); await settle(); };

describe('Staff Order queue (U-F2)', () => {
  it('opens on Placed page 1 with one Tracking Number link per row and the range', async () => {
    const logout = deferred<void>();
    const { view, queries } = await mount(queue(placed), restoredStaff, undefined, () => logout.promise);
    expect(queries).toEqual(['?status=PLACED&page=0']);
    expect(requiredElement(view, 'h1').textContent).toBe('Orders');
    expect(button(view, 'Placed').getAttribute('aria-pressed')).toBe('true');
    expect(button(view, 'All').getAttribute('aria-pressed')).toBe('false');
    expect(requiredElement(view, 'caption').textContent).toBe('Placed orders, oldest first');
    expect([...view.querySelectorAll('th')].map((header) => header.textContent))
      .toEqual(['Order', 'Type', 'Status', 'Review', 'Payment', 'Total']);
    const rows = [...view.querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(20);
    const links = rows[0].querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0].textContent).toBe(placed[0].trackingNumber);
    expect(links[0].getAttribute('href')).toBe(`/staff/orders/${placed[0].id}`);
    expect(cells(rows[0])).toEqual([`${placed[0].trackingNumber}6 Dec 2026, 3:15 pm`, 'Account', 'Placed', 'Not needed', 'COD', '৳71.25']);
    expect(requiredElement(view, '.pager [aria-live]').textContent).toBe('Showing 1–20 of 23');
    expect(button(view, 'Previous').disabled).toBe(true);
    expect(button(view, 'Next').disabled).toBe(false);
    expect(replaceState).not.toHaveBeenCalled();
    await startSignOut();
    expect(view.innerHTML).toBe('');
    await act(async () => logout.resolve());
    await settle();
  });

  it('turns pages and keeps the pager', async () => {
    const { view, queries } = await mount(queue(placed));
    await click(button(view, 'Refunds'));
    await click(button(view, 'Next'));
    expect(queries.at(-1)).toBe('?refund=PENDING&page=1');
    expect(view.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(requiredElement(view, '.pager [aria-live]').textContent).toBe('Showing 21–23 of 23');
    expect(button(view, 'Next').disabled).toBe(true);
    await click(button(view, 'Previous'));
    expect(queries.at(-1)).toBe('?refund=PENDING&page=0');
  });

  // One row per tab, in tab order: its query, caption, empty text and what makes an Order belong on it.
  const tabs = [
    ['Placed', '?status=PLACED&page=0', 'Placed orders, oldest first', 'No placed orders.', {}],
    ['Review', '?review=PENDING&page=0', 'Orders waiting for review, oldest first', 'No orders waiting for review.',
      { review: 'PENDING' }],
    ['Confirmed', '?status=CONFIRMED&page=0', 'Confirmed orders, newest first', 'No confirmed orders.', { status: 'CONFIRMED' }],
    ['Ready', '?status=READY_FOR_DELIVERY&page=0', 'Orders ready for delivery, newest first', 'No orders ready for delivery.',
      { status: 'READY_FOR_DELIVERY' }],
    ['Failed delivery', '?status=FAILED_DELIVERY&page=0', 'Orders whose delivery failed, oldest order first',
      'No failed deliveries.', { status: 'FAILED_DELIVERY' }],
    ['Cash to record', '?collection=DUE&page=0', 'Delivered orders with no cash collection recorded, oldest order first',
      'No delivered orders are waiting for a cash record.', { status: 'DELIVERED' }],
    ['Refunds', '?refund=PENDING&page=0', 'Orders with a refund request to review, longest-waiting request first',
      'No refund requests are waiting for a decision.', {}],
    ['Refunds to send', '?refund=APPROVED&page=0', 'Orders with an approved refund not yet recorded, oldest approval first',
      'No approved refunds are waiting to be recorded.', {}],
    ['Failed messages', '?messages=FAILED&page=0', 'Orders with a customer message to follow up, newest first',
      'No failed customer messages.', {}],
    ['All', '?page=0', 'All orders, newest first', 'No orders yet.', {}],
  ] as const;

  it('shows each tab\'s own caption and empty text', async () => {
    let items: unknown[] = [];
    const { view, queries } = await mount((status, page) => queue(items)(status, page));
    for (const [tab, query, , empty] of tabs) {
      await click(button(view, tab));
      expect(queries.at(-1), tab).toBe(query);
      expect(button(view, tab).getAttribute('aria-pressed'), tab).toBe('true');
      expect(requiredElement(view, 'p.card').textContent, tab).toBe(empty);
      expect(view.querySelector('table'), tab).toBeNull();
      expect(view.querySelector('.pager'), tab).toBeNull();
    }
    for (const [tab, , caption, , belongs] of tabs) {
      items = [{ ...placed[0], ...belongs }];
      await click(button(view, tab));
      expect(requiredElement(view, 'caption').textContent, tab).toBe(caption);
    }
  });

  it('shows a failed load as one focused alert with Try again, then reloads the same tab', async () => {
    let reads = 0;
    const pending = placed.map((order) => ({ ...order, review: 'PENDING' }));
    const { view, queries } = await mount((status, page) => status === null && ++reads === 1
      ? apiErrorResponse(503, 'INTERNAL_ERROR') : queue(status === null ? pending : placed)(status, page));
    await click(button(view, 'Review'));
    const alert = requiredElement(view, '[role="alert"]');
    expect(alert.textContent).toBe('The request could not be completed.');
    expect(document.activeElement).toBe(alert);
    expect(view.querySelector('tbody tr')).toBeNull();
    expect(view.querySelector('p.card')).toBeNull();
    await click(button(view, 'Try again'));
    expect(queries.slice(1)).toEqual(['?review=PENDING&page=0', '?review=PENDING&page=0']);
    expect(view.querySelectorAll('tbody tr')).toHaveLength(20);
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
  });

  it('offers Review between Placed and Confirmed and reads it with review=PENDING, oldest first', async () => {
    const pending = [{ ...placed[1], review: 'PENDING' }, { ...confirmed, review: 'PENDING' }];
    const { view, queries } = await mount((status, page) => queue(status === null ? pending : placed)(status, page));
    expect([...view.querySelectorAll('.pill-tabs button')].map((tab) => tab.textContent))
      .toEqual(['Placed', 'Review', 'Confirmed', 'Ready', 'Failed delivery', 'Cash to record', 'Refunds', 'Refunds to send',
        'Failed messages', 'All']);
    await click(button(view, 'Review'));
    expect(button(view, 'Review').getAttribute('aria-pressed')).toBe('true');
    expect(queries).toEqual(['?status=PLACED&page=0', '?review=PENDING&page=0']);
    expect(requiredElement(view, 'caption').textContent).toBe('Orders waiting for review, oldest first');
    expect([...view.querySelectorAll('tbody tr')].map((row) => cells(row).slice(2, 4)))
      .toEqual([['Placed', 'Review pending'], ['Confirmed', 'Review pending']]);
  });

  it('shows each row\'s type, status and review chips, with no Review pending chip on a Cancelled Order (Ticket 38 D16)', async () => {
    // One Order per row: its Type, Status and Review cells, then the classes of the chips in the row.
    const rows = [
      [confirmed, ['Guest', 'Confirmed', 'Review pending'], ['chip chip-info', 'chip chip-warn']],
      [{ ...placed[2], review: 'APPROVED' }, ['Account', 'Placed', 'Approved'], ['chip', 'chip chip-success']],
      [{ ...placed[3], status: 'CANCELLED', review: 'REJECTED' }, ['Account', 'Cancelled', 'Rejected'],
        ['chip chip-danger', 'chip chip-danger']],
      [{ ...placed[1], status: 'CANCELLED', review: 'PENDING' }, ['Account', 'Cancelled', ''], ['chip chip-danger']],
      [{ ...placed[4], status: 'DELIVERED' }, ['Account', 'Delivered', 'Not needed'], ['chip chip-success', 'chip']],
      [{ ...placed[5], status: 'RETURNED' }, ['Account', 'Returned', 'Not needed'], ['chip', 'chip']],
    ] as const;
    const { view } = await mount((status, page) => queue(status === null ? rows.map(([order]) => order) : [])(status, page));
    await click(button(view, 'All'));
    expect([...view.querySelectorAll('tbody tr')].map((row) => [cells(row).slice(1, 4),
      [...row.querySelectorAll('.chip')].map((chip) => chip.className)])).toEqual(rows.map(([, texts, classes]) => [texts, classes]));
    expect(requiredElement(view, 'caption').textContent).toBe('All orders, newest first');
  });

  it('shows only the answer for the last tab', async () => {
    const slow = deferred<Response>();
    const { view } = await mount((status, page) => status === 'CONFIRMED' ? slow.promise : queue(placed)(status, page));
    await click(button(view, 'Confirmed'));
    await click(button(view, 'All'));
    await act(async () => slow.resolve(Response.json({ items: [confirmed], page: 0, size: 20, totalItems: 1 })));
    await settle();
    expect(requiredElement(view, 'caption').textContent).toBe('All orders, newest first');
    expect(view.querySelectorAll('tbody tr')).toHaveLength(20);
  });

  it('sends a Customer to /account without a queue request', async () => {
    const { view, queries } = await mount(queue(placed), restoredCustomer);
    expect(router.replace).toHaveBeenCalledWith('/account');
    expect(queries).toEqual([]);
    expect(view.querySelector('h1')).toBeNull();
  });
});

describe('Cancel requested chip (Ticket 43 U-F3)', () => {
  const out = { ...staffOrderItem(staffOrderBody(50)), status: 'OUT_FOR_DELIVERY' };

  it('shows the warning chip beside the status chip only on a flagged row', async () => {
    const { view } = await mount(queue([{ ...out, cancellationRequested: true }, { ...out, id: placed[1].id, trackingNumber: 'MW-TEST-0051' }]));
    await click(button(view, 'All'));
    const [flagged, plain] = [...view.querySelectorAll('tbody tr')];
    const chips = [...flagged.querySelectorAll('td:nth-child(3) .chip')].map((chip) => [chip.textContent, chip.className]);
    expect(chips).toEqual([['Out for delivery', 'chip chip-brand'], ['Cancel requested', 'chip chip-warn']]);
    expect([...plain.querySelectorAll('td:nth-child(3) .chip')].map((chip) => chip.textContent)).toEqual(['Out for delivery']);
  });
});

describe('Dashboard drill-down (Ticket 48 U-F4, D16)', () => {
  const refunds = [{ ...staffOrderItem(staffOrderBody(70)), status: 'DELIVERED' }];
  const serve = (_: string | null, page: number, params: URLSearchParams) =>
    queue(params.get('refund') === 'PENDING' ? refunds : placed)(null, page);

  it('opens on the initial filter while the address names a tab, and shows that tab pressed', async () => {
    search.current = 'tab=REFUNDS';
    const { view, queries } = await mount(serve, restoredStaff, 'REFUNDS');
    expect(queries).toEqual(['?refund=PENDING&page=0']);
    expect(button(view, 'Refunds').getAttribute('aria-pressed')).toBe('true');
    expect(button(view, 'Placed').getAttribute('aria-pressed')).toBe('false');
  });

  it('replaces the address with bare /staff/orders on a tab change and requests the new filter', async () => {
    search.current = 'tab=REFUNDS';
    const { view, queries } = await mount(serve, restoredStaff, 'REFUNDS');
    await click(button(view, 'Placed'));
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState.mock.calls[0][2]).toBe('/staff/orders');
    expect(queries).toEqual(['?refund=PENDING&page=0', '?status=PLACED&page=0']);
    expect(button(view, 'Placed').getAttribute('aria-pressed')).toBe('true');
  });

  it('starts on Placed after the address has gone bare and the queue remounts, not on the stale initial filter', async () => {
    search.current = 'tab=REFUNDS';
    const first = await mount(serve, restoredStaff, 'REFUNDS');
    await click(button(first.view, 'Placed'));
    await unmountAll();
    search.current = '';
    const { view, queries } = await mount(serve, restoredStaff, 'REFUNDS');
    expect(queries).toEqual(['?status=PLACED&page=0']);
    expect(button(view, 'Placed').getAttribute('aria-pressed')).toBe('true');
  });
});
