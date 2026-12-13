// @vitest-environment jsdom
import { act, createElement, Fragment, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSession } from '../src/auth/SessionProvider';
import { OrderDetail } from '../src/orders/OrderDetail';
import { apiErrorResponse, deferred, optionFor, orderDetailBody, restoredCustomer } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

const params = vi.hoisted(() => ({ orderId: '' }));
const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router, usePathname: () => '/account/orders/id', useParams: () => params,
}));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));

beforeEach(() => router.replace.mockClear());
afterEach(unmountAll);

const order = orderDetailBody(7);

/** Signs in again, which starts a new session generation. */
function SignInAgain() {
  const session = useSession();
  return createElement('button', { id: 'test-sign-in', onClick: () => void session.signIn('sana', 'synthetic-password') }, 'Test sign in');
}

/** Re-renders the details for the current `params.orderId` without remounting, as browser Back or Forward does. */
function NavigateWithin() {
  const [, setVisits] = useState(0);
  return createElement(Fragment, null,
    createElement('button', { id: 'test-navigate', onClick: () => setVisits((value) => value + 1) }, 'Test navigate'),
    createElement(OrderDetail));
}

async function mount(orderId: string, answer: (path: string) => Response | Promise<Response>, restoreSession = vi.fn().mockResolvedValue(restoredCustomer)) {
  params.orderId = orderId;
  const paths: string[] = [];
  const source = createSessionSource({
    restoreSession,
    authenticatedFetch: async (path, _init, read) => { paths.push(path); return read(await answer(path)); },
  });
  const view = await renderWithSession(createElement(Fragment, null, createElement(SignInAgain), createElement(NavigateWithin)), source);
  await settle();
  return { view, paths };
}

const buttons = (view: HTMLElement) => [...view.querySelectorAll('button:not([id^="test-"])')].map((button) => button.textContent);

describe('Order details (U-F3)', () => {
  it('shows the stored Order with the delivery snapshot behind a closed disclosure and only the Cancel order action', async () => {
    const { view, paths } = await mount(order.id, () => Response.json(order));
    expect(paths).toEqual([`/api/user/me/orders/${order.id}`]);
    const back = requiredElement<HTMLAnchorElement>(view, 'a.orders-link');
    expect(back.getAttribute('href')).toBe('/account/orders');
    expect(back.textContent).toBe('My orders');
    expect(requiredElement(view, 'h1').textContent).toBe(order.trackingNumber);
    expect(view.textContent).toContain('6 Dec 2026, 3:15 pm · Cash on Delivery');
    expect(requiredElement(view, '.chip').textContent).toBe('Placed');
    expect([...view.querySelectorAll('section.card')].map((card) => card.getAttribute('aria-label'))).toEqual(['Progress', 'Products']);
    const lines = [...view.querySelectorAll('.line-item')];
    expect(lines).toHaveLength(1);
    expect(requiredElement(lines[0], '.meta').textContent).toBe('Strip of 10 tablets · 2 × ৳27.00');
    expect(lines[0].textContent).toContain('Napa Extra 500');
    expect(lines[0].textContent).toContain('৳54.00');
    expect(requiredElement(view, '.totals').textContent).toBe('Delivery৳17.25Total৳71.25');
    const more = requiredElement<HTMLDetailsElement>(view, 'details.order-more');
    expect(more.open).toBe(false);
    expect(requiredElement(more, 'summary').textContent).toBe('Delivery and history');
    expect(more.textContent).toContain('Rahim Uddin · 01712345678');
    expect(more.textContent).toContain('House 12, Road 5, Dhaka');
    expect(requiredElement(more, 'time').getAttribute('datetime')).toBe(order.placedAt);
    expect(requiredElement(more, 'li').textContent).toBe('Placed6 Dec 2026, 3:15 pm');
    expect(buttons(view)).toEqual(['Cancel order']);
  });

  it.each([
    ['a malformed id, without a request', 'not-a-uuid', 0],
    ['a 404', order.id, 1],
  ])('shows Order not found for %s and focuses its heading', async (_, orderId, requests) => {
    const { view, paths } = await mount(orderId, () => apiErrorResponse(404, 'NOT_FOUND'));
    await settle();
    expect(paths).toHaveLength(requests);
    const heading = requiredElement(view, 'h1');
    expect(heading.textContent).toBe('Order not found');
    expect(document.activeElement).toBe(heading);
    expect(view.textContent).toContain('We couldn\'t find this order.');
    expect(requiredElement(view, 'a.orders-link').getAttribute('href')).toBe('/account/orders');
    expect(buttons(view)).toEqual([]);
  });

  it('shows a failed load with Try again, not the not-found view, and reloads', async () => {
    let reads = 0;
    const { view, paths } = await mount(order.id, () => ++reads === 1 ? apiErrorResponse(503, 'INTERNAL_ERROR') : Response.json(order));
    expect(requiredElement(view, '[role="alert"]').textContent).toContain('The request could not be completed.');
    expect(view.textContent).not.toContain('Order not found');
    expect(requiredElement(view, 'h1').textContent).toBe('Order details');
    expect(buttons(view)).toEqual(['Try again']);
    const retry = requiredElement<HTMLButtonElement>(view, 'button:not([id^="test-"])');
    await act(async () => { retry.focus(); retry.click(); });
    await settle();
    expect(paths).toHaveLength(2);
    expect(requiredElement(view, 'h1').textContent).toBe(order.trackingNumber);
    expect(view.querySelector('[role="alert"]')).toBeNull();
    expect(document.activeElement).toBe(requiredElement(view, 'a.orders-link'));
  });

  it('shows the details heading while loading', async () => {
    const held = deferred<Response>();
    const { view } = await mount(order.id, () => held.promise);
    expect(requiredElement(view, 'h1').textContent).toBe('Order details');
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Loading your order…');
    await act(async () => held.resolve(Response.json(order)));
    await settle();
    expect(requiredElement(view, 'h1').textContent).toBe(order.trackingNumber);
  });

  it('discards an answer for an earlier session', async () => {
    const earlier = deferred<Response>();
    let reads = 0;
    const { view } = await mount(order.id, () => ++reads === 1 ? earlier.promise : Response.json(order));
    await act(async () => { requiredElement<HTMLButtonElement>(view, '#test-sign-in').click(); });
    await settle();
    expect(requiredElement(view, 'h1').textContent).toBe(order.trackingNumber);
    await act(async () => earlier.resolve(apiErrorResponse(404, 'NOT_FOUND')));
    await settle();
    expect(requiredElement(view, 'h1').textContent).toBe(order.trackingNumber);
    expect(view.textContent).not.toContain('Order not found');
  });

  it('drops the earlier Order when the id changes without a remount', async () => {
    const other = orderDetailBody(8);
    const held = deferred<Response>();
    const { view, paths } = await mount(order.id, (path) => path.endsWith(other.id) ? held.promise : Response.json(order));
    expect(requiredElement(view, 'h1').textContent).toBe(order.trackingNumber);
    params.orderId = other.id;
    await act(async () => { requiredElement<HTMLButtonElement>(view, '#test-navigate').click(); });
    await settle();
    expect(paths).toEqual([`/api/user/me/orders/${order.id}`, `/api/user/me/orders/${other.id}`]);
    expect(view.textContent).not.toContain(order.trackingNumber);
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Loading your order…');
    await act(async () => held.resolve(Response.json(other)));
    await settle();
    expect(requiredElement(view, 'h1').textContent).toBe(other.trackingNumber);
  });

  it('sends a signed-out visitor to sign-in without a request', async () => {
    const { paths } = await mount(order.id, () => { throw new Error('no request expected'); }, vi.fn().mockResolvedValue(null));
    expect(router.replace).toHaveBeenCalledWith('/sign-in');
    expect(paths).toEqual([]);
  });
});

it('shows a Confirmed Order as Confirmed with only the Cancel order action (Ticket 34, U-F4)', async () => {
  const { view } = await mount(order.id, () => Response.json({ ...order, status: 'CONFIRMED', cancellation: optionFor('CONFIRMED') }));
  expect(requiredElement(view, '.chip').textContent).toBe('Confirmed');
  expect(buttons(view)).toEqual(['Cancel order']);
});

it('shows a rejected Order only as Cancelled with no action, reason or approval wording (Ticket 37 U-F4, OQ4)', async () => {
  const { view } = await mount(order.id, () => Response.json({ ...order, status: 'CANCELLED', cancellation: optionFor('CANCELLED') }));
  const chip = requiredElement(view, '.chip');
  expect([chip.textContent, chip.className]).toEqual(['Cancelled', 'chip chip-danger']);
  expect(buttons(view)).toEqual([]);
  expect(view.textContent).not.toMatch(/approv|reject|reason|refund/i);
});

describe('Progress tracker (Ticket 41 U-F2, D21, OD7)', () => {
  const states = (view: HTMLElement) => [...view.querySelectorAll('ol.progress > li')].map((step) =>
    step.classList.contains('is-current') ? 'current' : step.classList.contains('is-done') ? 'done' : 'todo');

  it.each([
    ['PLACED', ['current', 'todo', 'todo', 'todo', 'todo'], 'Placed'],
    ['CONFIRMED', ['done', 'current', 'todo', 'todo', 'todo'], 'Confirmed'],
    ['READY_FOR_DELIVERY', ['done', 'done', 'current', 'todo', 'todo'], 'Ready for delivery'],
    ['OUT_FOR_DELIVERY', ['done', 'done', 'done', 'current', 'todo'], 'Out for delivery'],
    ['FAILED_DELIVERY', ['done', 'done', 'done', 'current', 'todo'], 'Delivery attempt failed'],
    ['DELIVERED', ['done', 'done', 'done', 'done', 'done'], 'Delivered'],
  ])('shows a %s Order with the tracker states %j and the status text', async (status, expected, text) => {
    const { view } = await mount(order.id, () => Response.json({ ...order, status, cancellation: optionFor(status) }));
    expect(states(view)).toEqual(expected);
    expect(requiredElement(view, '.chip').textContent).toBe(text);
  });

  it('names the tracker "Progress", lists the five labelled steps and marks only the current one aria-current', async () => {
    const { view } = await mount(order.id, () => Response.json({ ...order, status: 'CONFIRMED', cancellation: optionFor('CONFIRMED') }));
    const section = requiredElement(view, 'section[aria-label="Progress"]');
    // An explicit list role, as WebKit drops it from a list styled without markers.
    expect(requiredElement(section, 'ol.progress').getAttribute('role')).toBe('list');
    const steps = [...section.querySelectorAll('li.progress-step')];
    expect(steps.map((step) => step.querySelector('.lbl')?.textContent))
      .toEqual(['Placed', 'Confirmed', 'Ready', 'On the way', 'Delivered']);
    expect(section.querySelectorAll('[aria-current="step"]')).toHaveLength(1);
    expect(steps[1].getAttribute('aria-current')).toBe('step');
    // The tracker sits above the products card.
    expect(section.compareDocumentPosition(requiredElement(view, 'section[aria-label="Products"]')))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('tells each step\'s state in text, so colour is not the only signal', async () => {
    const { view } = await mount(order.id, () => Response.json({ ...order, status: 'OUT_FOR_DELIVERY', cancellation: optionFor('OUT_FOR_DELIVERY') }));
    const words = [...view.querySelectorAll('ol.progress > li')].map((step) => step.querySelector('.sr-only')?.textContent ?? null);
    expect(words).toEqual(['done', 'done', 'done', 'current', null]);
  });

  it('marks no step current once Delivered', async () => {
    const { view } = await mount(order.id, () => Response.json({ ...order, status: 'DELIVERED', cancellation: optionFor('DELIVERED') }));
    expect(view.querySelectorAll('[aria-current="step"]')).toHaveLength(0);
    expect([...view.querySelectorAll('.sr-only')].map((word) => word.textContent)).toEqual(Array(5).fill('done'));
  });

  it.each(['CANCELLED', 'RETURNED'])('shows no tracker for a %s Order', async (status) => {
    const { view } = await mount(order.id, () => Response.json({ ...order, status, cancellation: optionFor(status) }));
    expect(view.querySelector('ol.progress')).toBeNull();
    expect(view.querySelector('[aria-label="Progress"]')).toBeNull();
  });

  it('shows a Returned Order as a danger chip with no refund wording', async () => {
    const { view } = await mount(order.id, () => Response.json({ ...order, status: 'RETURNED', cancellation: optionFor('RETURNED') }));
    const chip = requiredElement(view, '.chip');
    expect([chip.textContent, chip.className]).toEqual(['Returned', 'chip chip-danger']);
    expect(view.textContent).not.toMatch(/refund/i);
  });
});

describe('Revised Order details (Ticket 39 U-F3)', () => {
  const second = { ...order.lines[0], name: 'Second Product', quantity: 1, originalQuantity: 1, lineTotal: '27.00' };
  const revised = { ...order,
    lines: [{ ...order.lines[0], quantity: 1, originalQuantity: 3, lineTotal: '27.00' }, { ...second, quantity: 0, lineTotal: '0.00' }],
    summary: { ...order.summary, items: '27.00', total: '44.25', originalTotal: '98.25' } };

  it('marks a reduced and a removed line, and shows Total to pay and Originally only once the total changed', async () => {
    const { view } = await mount(order.id, () => Response.json(revised));
    const lines = [...view.querySelectorAll('.line-item')];
    expect(lines.map((line) => line.classList.contains('is-removed'))).toEqual([false, true]);
    expect(lines[0].textContent).toContain('Reduced from 3 with your agreement');
    expect(requiredElement(lines[1], '.meta').textContent).toBe('Removed with your agreement');
    expect(requiredElement(view, '.totals').textContent).toBe('Delivery৳17.25Total to pay৳44.25Originally ৳98.25');
    expect(view.textContent).not.toContain('Refund');
  });

  it('keeps Total and no Originally line for an Order that was never revised', async () => {
    const { view } = await mount(order.id, () => Response.json(order));
    expect(requiredElement(view, '.totals').textContent).toBe('Delivery৳17.25Total৳71.25');
    expect(view.querySelector('.is-removed')).toBeNull();
  });
});
