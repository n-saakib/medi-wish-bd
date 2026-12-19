// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffOrderFilter } from '../src/lib/staffOrders';
import { StaffOrderList } from '../src/staffOrders/StaffOrderList';
import { apiErrorResponse, deferred, restoredCustomer, restoredStaff, staffOrderBody, staffOrderItem } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

const router = vi.hoisted(() => ({ replace: vi.fn() }));
// Ticket 48 D16: the hook, not window.location, says whether the address names a tab; each test sets `search.current`.
const search = vi.hoisted(() => ({ current: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => router, usePathname: () => '/staff/orders', useSearchParams: () => new URLSearchParams(search.current),
}));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));

beforeEach(() => { router.replace.mockClear(); search.current = ''; });
afterEach(unmountAll);

const placed = Array.from({ length: 23 }, (_, index) => staffOrderItem(staffOrderBody(index + 1)));
const confirmed = { ...staffOrderItem(staffOrderBody(40)), orderType: 'GUEST', status: 'CONFIRMED', review: 'PENDING' };

/** Answers each queue request from `answer(status, page)`; `status` is null for All. */
async function mount(answer: (status: string | null, page: number, params: URLSearchParams) => Response | Promise<Response>, restored: unknown = restoredStaff,
  initialFilter?: StaffOrderFilter) {
  const queries: string[] = [];
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restored),
    authenticatedFetch: async (path, _init, read) => {
      const url = new URL(path, 'https://api.example.test');
      queries.push(url.search);
      return read(await answer(url.searchParams.get('status'), Number(url.searchParams.get('page')), url.searchParams));
    },
  });
  const view = await renderWithSession(createElement(StaffOrderList, initialFilter ? { initialFilter } : undefined), source);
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
    const { view, queries } = await mount(queue(placed));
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
  });

  it('turns pages and keeps the pager', async () => {
    const { view, queries } = await mount(queue(placed));
    await click(button(view, 'Next'));
    expect(queries.at(-1)).toBe('?status=PLACED&page=1');
    expect(view.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(requiredElement(view, '.pager [aria-live]').textContent).toBe('Showing 21–23 of 23');
    expect(button(view, 'Next').disabled).toBe(true);
    await click(button(view, 'Previous'));
    expect(queries.at(-1)).toBe('?status=PLACED&page=0');
  });

  it('shows a Confirmed guest Order with a pending review on the Confirmed and All tabs', async () => {
    const { view, queries } = await mount((status) => queue(status === 'PLACED' ? placed : [confirmed])(status, 0));
    await click(button(view, 'Confirmed'));
    expect(button(view, 'Confirmed').getAttribute('aria-pressed')).toBe('true');
    expect(cells(requiredElement(view, 'tbody tr')).slice(1, 4)).toEqual(['Guest', 'Confirmed', 'Review pending']);
    await click(button(view, 'All'));
    expect(queries).toEqual(['?status=PLACED&page=0', '?status=CONFIRMED&page=0', '?page=0']);
    expect(requiredElement(view, 'caption').textContent).toBe('All orders, newest first');
  });

  it.each([
    ['Placed', 'No placed orders.'],
    ['Review', 'No orders waiting for review.'],
    ['Confirmed', 'No confirmed orders.'],
    ['All', 'No orders yet.'],
  ])('shows the %s tab empty state with no table or pager', async (tab, copy) => {
    const { view } = await mount(queue([]));
    await click(button(view, tab));
    expect(requiredElement(view, 'p.card').textContent).toBe(copy);
    expect(view.querySelector('table')).toBeNull();
    expect(view.querySelector('.pager')).toBeNull();
  });

  it('shows a failed load as one focused alert with Try again, then reloads the same tab', async () => {
    let reads = 0;
    const { view, queries } = await mount((status, page) => ++reads === 1 ? apiErrorResponse(503, 'INTERNAL_ERROR') : queue(placed)(status, page));
    const alert = requiredElement(view, '[role="alert"]');
    expect(alert.textContent).toBe('The request could not be completed.');
    expect(document.activeElement).toBe(alert);
    expect(view.querySelector('tbody tr')).toBeNull();
    expect(view.querySelector('p.card')).toBeNull();
    await click(button(view, 'Try again'));
    expect(queries).toEqual(['?status=PLACED&page=0', '?status=PLACED&page=0']);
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

  it('shows no Review pending chip on a Cancelled Order (Ticket 38 D16)', async () => {
    const cancelled = { ...placed[1], status: 'CANCELLED', review: 'PENDING' };
    const { view } = await mount((status, page) => queue(status === null ? [cancelled] : [])(status, page));
    await click(button(view, 'All'));
    const row = requiredElement(view, 'tbody tr');
    expect(cells(row).slice(2, 4)).toEqual(['Cancelled', '']);
    expect(row.textContent).not.toContain('Review pending');
  });

  it('offers Failed messages before All and reads it with messages=FAILED, with its caption, rows and empty text', async () => {
    const failed = [placed[2], confirmed];
    const { view, queries } = await mount((status, page, params) =>
      queue(params.get('messages') === 'FAILED' ? failed : status === null ? [] : placed)(status, page));
    await click(button(view, 'Failed messages'));
    expect(button(view, 'Failed messages').getAttribute('aria-pressed')).toBe('true');
    expect(queries).toEqual(['?status=PLACED&page=0', '?messages=FAILED&page=0']);
    expect(requiredElement(view, 'caption').textContent).toBe('Orders with a customer message to follow up, newest first');
    expect([...view.querySelectorAll('tbody tr')].map((row) => cells(row).slice(2, 3))).toEqual([['Placed'], ['Confirmed']]);
    expect(requiredElement(view, '.pager').textContent).toContain('Showing 1–2 of 2');
    failed.length = 0;
    await click(button(view, 'Placed'));
    await click(button(view, 'Failed messages'));
    expect(requiredElement(view, 'p.card').textContent).toBe('No failed customer messages.');
    expect(view.querySelector('table')).toBeNull();
  });

  it('shows a failed Review tab load with Try again, which reloads the Review tab', async () => {
    let reads = 0;
    const { view, queries } = await mount((status, page) => status === null && ++reads === 1
      ? apiErrorResponse(503, 'INTERNAL_ERROR') : queue([])(status, page));
    await click(button(view, 'Review'));
    expect(requiredElement(view, '[role="alert"]').textContent).toBe('The request could not be completed.');
    await click(button(view, 'Try again'));
    expect(queries.slice(1)).toEqual(['?review=PENDING&page=0', '?review=PENDING&page=0']);
    expect(requiredElement(view, 'p.card').textContent).toBe('No orders waiting for review.');
  });

  it('shows Approved, Rejected and Cancelled on the All tab', async () => {
    const decided = [{ ...placed[2], review: 'APPROVED' }, { ...placed[3], status: 'CANCELLED', review: 'REJECTED' }];
    const { view } = await mount((status, page) => queue(status === null ? decided : placed)(status, page));
    await click(button(view, 'All'));
    const rows = [...view.querySelectorAll('tbody tr')];
    expect(rows.map((row) => cells(row).slice(2, 4))).toEqual([['Placed', 'Approved'], ['Cancelled', 'Rejected']]);
    expect([...rows[1].querySelectorAll('.chip')].map((chip) => chip.className))
      .toEqual(['chip chip-danger', 'chip chip-danger']);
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

describe('Failed delivery tab (Ticket 41 U-F4)', () => {
  const failedOrders = [{ ...staffOrderItem(staffOrderBody(50)), status: 'FAILED_DELIVERY' },
    { ...staffOrderItem(staffOrderBody(51)), status: 'FAILED_DELIVERY' }];

  it('sits before Cash to record, Failed messages and All, reads ?status=FAILED_DELIVERY and shows its caption and a danger chip', async () => {
    const { view, queries } = await mount((status, page) => queue(status === 'FAILED_DELIVERY' ? failedOrders : placed)(status, page));
    expect([...view.querySelectorAll('.pill-tabs button')].map((tab) => tab.textContent).slice(-6))
      .toEqual(['Failed delivery', 'Cash to record', 'Refunds', 'Refunds to send', 'Failed messages', 'All']);
    await click(button(view, 'Failed delivery'));
    expect(button(view, 'Failed delivery').getAttribute('aria-pressed')).toBe('true');
    expect(queries).toEqual(['?status=PLACED&page=0', '?status=FAILED_DELIVERY&page=0']);
    expect(requiredElement(view, 'caption').textContent).toBe('Orders whose delivery failed, oldest order first');
    expect([...view.querySelectorAll('tbody tr')].map((row) => cells(row)[2])).toEqual(['Failed delivery', 'Failed delivery']);
    expect(requiredElement(view, 'tbody td:nth-child(3) .chip').className).toBe('chip chip-danger');
  });

  it('says there are no failed deliveries, and refuses an item of another status on the tab', async () => {
    const empty = await mount((status, page) => queue(status === 'FAILED_DELIVERY' ? [] : placed)(status, page));
    await click(button(empty.view, 'Failed delivery'));
    expect(empty.view.textContent).toContain('No failed deliveries.');
    await unmountAll();
    const wrong = await mount((status, page) => queue(status === 'FAILED_DELIVERY' ? placed.slice(0, 1) : placed)(status, page));
    await click(button(wrong.view, 'Failed delivery'));
    expect(wrong.view.querySelector('tbody tr')).toBeNull();
    expect(requiredElement(wrong.view, '[role="alert"]')).toBeTruthy();
  });

  it('shows Delivered success and Returned neutral under All', async () => {
    const items = [{ ...failedOrders[0], status: 'DELIVERED' }, { ...failedOrders[1], status: 'RETURNED' }];
    const { view } = await mount(queue(items));
    await click(button(view, 'All'));
    expect([...view.querySelectorAll('tbody td:nth-child(3) .chip')].map((chip) => [chip.textContent, chip.className]))
      .toEqual([['Delivered', 'chip chip-success'], ['Returned', 'chip']]);
  });
});

describe('Cash to record tab (Ticket 42 U-F4)', () => {
  const due = [{ ...staffOrderItem(staffOrderBody(60)), status: 'DELIVERED' }, { ...staffOrderItem(staffOrderBody(61)), status: 'DELIVERED' }];

  it('sits between Failed delivery and Failed messages, reads ?collection=DUE and shows its caption', async () => {
    const { view, queries } = await mount((status, page) => queue(status === null ? due : placed)(status, page));
    expect([...view.querySelectorAll('.pill-tabs button')].map((tab) => tab.textContent)).toEqual(
      ['Placed', 'Review', 'Confirmed', 'Ready', 'Failed delivery', 'Cash to record', 'Refunds', 'Refunds to send', 'Failed messages',
        'All']);
    await click(button(view, 'Cash to record'));
    expect(button(view, 'Cash to record').getAttribute('aria-pressed')).toBe('true');
    expect(queries).toEqual(['?status=PLACED&page=0', '?collection=DUE&page=0']);
    expect(requiredElement(view, 'caption').textContent).toBe('Delivered orders with no cash collection recorded, oldest order first');
    expect([...view.querySelectorAll('tbody tr')].map((row) => cells(row)[2])).toEqual(['Delivered', 'Delivered']);
  });

  it('says no delivered orders are waiting, and refuses an item that is not Delivered', async () => {
    const empty = await mount((status, page) => queue(status === null ? [] : placed)(status, page));
    await click(button(empty.view, 'Cash to record'));
    expect(empty.view.textContent).toContain('No delivered orders are waiting for a cash record.');
    await unmountAll();
    const wrong = await mount((status, page) => queue(status === null ? placed.slice(0, 1) : placed)(status, page));
    await click(button(wrong.view, 'Cash to record'));
    expect(wrong.view.querySelector('tbody tr')).toBeNull();
    expect(requiredElement(wrong.view, '[role="alert"]')).toBeTruthy();
  });
});

describe('Refunds tab (Ticket 35 U-F4)', () => {
  const pendingRefunds = [{ ...staffOrderItem(staffOrderBody(70)), status: 'DELIVERED' }, { ...staffOrderItem(staffOrderBody(71)), status: 'OUT_FOR_DELIVERY' }];

  it('sits after Cash to record, reads ?refund=PENDING and shows its caption and any status', async () => {
    const { view, queries } = await mount((_, page, params) => queue(params.get('refund') === 'PENDING' ? pendingRefunds : placed)(null, page));
    expect([...view.querySelectorAll('.pill-tabs button')].map((tab) => tab.textContent).slice(-5))
      .toEqual(['Cash to record', 'Refunds', 'Refunds to send', 'Failed messages', 'All']);
    await click(button(view, 'Refunds'));
    expect(button(view, 'Refunds').getAttribute('aria-pressed')).toBe('true');
    expect(queries).toEqual(['?status=PLACED&page=0', '?refund=PENDING&page=0']);
    expect(requiredElement(view, 'caption').textContent).toBe('Orders with a refund request to review, longest-waiting request first');
    // The list carries no refund state, so the server's filter is trusted and no status is refused.
    expect([...view.querySelectorAll('tbody tr')].map((row) => cells(row)[2])).toEqual(['Delivered', 'Out for delivery']);
  });

  it('turns pages with the refund filter kept', async () => {
    const many = Array.from({ length: 22 }, (_, index) => ({ ...staffOrderItem(staffOrderBody(80 + index)), status: 'DELIVERED' }));
    const { view, queries } = await mount((_, page, params) => queue(params.get('refund') === 'PENDING' ? many : placed)(null, page));
    await click(button(view, 'Refunds'));
    await click(button(view, 'Next'));
    expect(queries.at(-1)).toBe('?refund=PENDING&page=1');
    expect(view.querySelectorAll('tbody tr')).toHaveLength(2);
  });

  it('says no refund requests are waiting for a decision', async () => {
    const { view } = await mount((_, page, params) => queue(params.get('refund') === 'PENDING' ? [] : placed)(null, page));
    await click(button(view, 'Refunds'));
    expect(requiredElement(view, 'p.card').textContent).toBe('No refund requests are waiting for a decision.');
    expect(view.querySelector('table')).toBeNull();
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

describe('Refunds to send tab (Ticket 36 U-F4)', () => {
  const approvedRefunds = [{ ...staffOrderItem(staffOrderBody(90)), status: 'DELIVERED' }, { ...staffOrderItem(staffOrderBody(91)), status: 'RETURNED' }];
  const serve = (params: URLSearchParams, page: number) => queue(params.get('refund') === 'APPROVED' ? approvedRefunds : placed)(null, page);

  it('sits after Refunds, reads ?refund=APPROVED and shows its caption and any status', async () => {
    const { view, queries } = await mount((_, page, params) => serve(params, page));
    await click(button(view, 'Refunds to send'));
    expect(button(view, 'Refunds to send').getAttribute('aria-pressed')).toBe('true');
    expect(queries).toEqual(['?status=PLACED&page=0', '?refund=APPROVED&page=0']);
    expect(requiredElement(view, 'caption').textContent).toBe('Orders with an approved refund not yet recorded, oldest approval first');
    expect([...view.querySelectorAll('tbody tr')].map((row) => cells(row)[2])).toEqual(['Delivered', 'Returned']);
  });

  it('says no approved refunds are waiting to be recorded', async () => {
    const { view } = await mount((_, page, params) => queue(params.get('refund') === 'APPROVED' ? [] : placed)(null, page));
    await click(button(view, 'Refunds to send'));
    expect(requiredElement(view, 'p.card').textContent).toBe('No approved refunds are waiting to be recorded.');
    expect(view.querySelector('table')).toBeNull();
  });
});

describe('Dashboard drill-down (Ticket 48 U-F4, D16)', () => {
  const refunds = [{ ...staffOrderItem(staffOrderBody(70)), status: 'DELIVERED' }];
  const serve = (_: string | null, page: number, params: URLSearchParams) =>
    queue(params.get('refund') === 'PENDING' ? refunds : placed)(null, page);
  const replaceState = vi.spyOn(window.history, 'replaceState');

  // A block body: a returned mock would be run by vitest as the hook's cleanup.
  beforeEach(() => { replaceState.mockClear(); });

  it('opens on the initial filter while the address names a tab, and shows that tab pressed', async () => {
    search.current = 'tab=REFUNDS';
    const { view, queries } = await mount(serve, restoredStaff, 'REFUNDS');
    expect(queries).toEqual(['?refund=PENDING&page=0']);
    expect(button(view, 'Refunds').getAttribute('aria-pressed')).toBe('true');
    expect(button(view, 'Placed').getAttribute('aria-pressed')).toBe('false');
  });

  it('opens on Placed with no query, as Ticket 34 D16 pins, and does not touch the address', async () => {
    const { view, queries } = await mount(serve);
    expect(queries).toEqual(['?status=PLACED&page=0']);
    expect(button(view, 'Placed').getAttribute('aria-pressed')).toBe('true');
    expect(replaceState).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown name', 'tab=OUT_FOR_DELIVERY'],
    ['a lower-case name', 'tab=refunds'],
    ['an empty value', 'tab='],
    ['a repeated parameter', 'tab=REFUNDS&tab=MESSAGES'],
  ])('opens on Placed for %s (the page passes no initial filter for it)', async (_, query) => {
    search.current = query;
    const { view, queries } = await mount(serve);
    expect(queries).toEqual(['?status=PLACED&page=0']);
    expect(button(view, 'Placed').getAttribute('aria-pressed')).toBe('true');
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

  it('sends a Customer to /account for a drill-down address without a queue request', async () => {
    search.current = 'tab=REVIEW';
    const { view, queries } = await mount(serve, restoredCustomer, 'REVIEW');
    expect(router.replace).toHaveBeenCalledWith('/account');
    expect(queries).toEqual([]);
    expect(view.querySelector('h1')).toBeNull();
  });
});
