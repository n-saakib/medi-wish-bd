// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderDetail } from '../src/orders/OrderDetail';
import { TrackedOrderView } from '../src/orders/GuestTracking';
import { apiErrorResponse, apiRoutes, deferred, optionFor, orderDetailBody, restoredCustomer } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

const params = vi.hoisted(() => ({ orderId: '' }));
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router, usePathname: () => '/account/orders/id', useParams: () => params,
}));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));
vi.mock(import('../src/lib/session'), async (importOriginal) => ({
  ...await importOriginal(), csrfToken: vi.fn().mockResolvedValue('csrf'),
}));

// jsdom has no modal dialogs; these keep `open` in step and fire `close` as the browser does.
beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value(this: HTMLDialogElement) {
    if (!this.open) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  } });
});
beforeEach(() => { router.replace.mockClear(); router.push.mockClear(); });
afterEach(async () => {
  await unmountAll();
  vi.unstubAllGlobals();
});

const placed = orderDetailBody(7);
const withStatus = (status: string) => ({ ...placed, status, cancellation: optionFor(status) });
const cancelled = withStatus('CANCELLED');
const cancelPath = `/api/user/me/orders/${placed.id}/cancel`;
const detailPath = `/api/user/me/orders/${placed.id}`;
type Answer = (path: string, init: RequestInit) => Response | Promise<Response>;

/** Mounts the account details; `answer` serves the detail GET and the cancel POST, and every request is recorded. */
async function mount(answer: Answer, order: unknown = placed) {
  params.orderId = placed.id;
  const requests: { path: string; method: string; body?: string }[] = [];
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restoredCustomer),
    authenticatedFetch: async (path, init, read) => {
      requests.push({ path, method: init.method ?? 'GET', ...(init.body ? { body: String(init.body) } : {}) });
      return read(await (path === detailPath && (init.method ?? 'GET') === 'GET' && requests.filter((r) => r.path === detailPath).length === 1
        ? Response.json(order) : answer(path, init)));
    },
  });
  const view = await renderWithSession(createElement(OrderDetail), source);
  await settle();
  return { view, requests };
}

const named = (container: ParentNode, name: string) =>
  [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === name) as HTMLButtonElement;
const dialog = (view: HTMLElement) => requiredElement<HTMLDialogElement>(view, 'dialog');
const click = async (target: HTMLElement) => { await act(async () => { target.focus(); target.click(); }); await settle(); };
const pageAction = (view: HTMLElement) => named(view, 'Cancel order');
const statuses = (view: HTMLElement) => [...view.querySelectorAll('[role="status"]')].map((status) => status.textContent);
const cancels = (requests: { path: string }[]) => requests.filter((request) => request.path.endsWith('/cancel'));

describe('Cancel an Order from the account details (Ticket 38 U-F4)', () => {
  it.each([
    ['SELF_SERVICE', 'Cancel order', null],
    ['SUPPORT', null, 'To cancel now, contact Medi Wish support.'],
    ['NONE', null, null],
  ] as const)('shows %s as the button %j and the support line %j', async (option, buttonText, supportText) => {
    const status = option === 'SELF_SERVICE' ? 'PLACED' : option === 'SUPPORT' ? 'OUT_FOR_DELIVERY' : 'DELIVERED';
    const { view } = await mount(() => Response.json({}), { ...placed, status, cancellation: option });
    expect([...view.querySelectorAll('button')].map((button) => button.textContent)).toEqual(buttonText ? [buttonText] : []);
    expect(view.textContent?.includes('To cancel now, contact Medi Wish support.')).toBe(supportText !== null);
    expect(view.textContent).not.toMatch(/refund/i);
    // The control sits beside the status chip in the header; NONE leaves no wrapper at all.
    const header = requiredElement(view, '.row-between');
    expect(header.querySelectorAll(':scope > .row')).toHaveLength(option === 'NONE' ? 0 : 1);
    expect(view.querySelector('.mt-8')).toBeNull();
  });

  it('keeps the outcome notice below the header row, not beside the button', async () => {
    const { view } = await mount((path) => (path === cancelPath ? Response.json(cancelled) : Response.json({})));
    await click(pageAction(view));
    await click(named(dialog(view), 'Cancel order'));
    const notice = requiredElement(view, '[role="status"]');
    expect(requiredElement(view, '.row-between').contains(notice)).toBe(false);
    expect(notice.textContent).toBe('Order cancelled.');
  });

  it('opens a confirmation with Keep order focused; Keep order and Escape send nothing and return focus to the button', async () => {
    const { view, requests } = await mount(() => Response.json({}));
    await click(pageAction(view));
    expect(dialog(view).open).toBe(true);
    expect(requiredElement(dialog(view), 'h2').textContent).toBe('Cancel this order?');
    expect(dialog(view).textContent).toContain('This can’t be undone.');
    expect(dialog(view).textContent).not.toMatch(/refund/i);
    expect(document.activeElement).toBe(named(dialog(view), 'Keep order'));
    await click(named(dialog(view), 'Keep order'));
    expect(view.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(pageAction(view));
    await click(pageAction(view));
    await act(async () => { dialog(view).dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(view.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(pageAction(view));
    expect(cancels(requests)).toHaveLength(0);
  });

  it('closes with the X button like Keep order, and ignores it while a cancel is in flight', async () => {
    const held = deferred<Response>();
    const { view, requests } = await mount((path) => (path === cancelPath ? held.promise : Response.json({})));
    await click(pageAction(view));
    const close = requiredElement<HTMLButtonElement>(dialog(view), 'button[aria-label="Close"]');
    expect(close.disabled).toBe(false);
    await click(close);
    expect(view.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(pageAction(view));
    await click(pageAction(view));
    await click(named(dialog(view), 'Cancel order'));
    expect(requiredElement<HTMLButtonElement>(dialog(view), 'button[aria-label="Close"]').disabled).toBe(true);
    await act(async () => held.resolve(Response.json(cancelled)));
    await settle();
    expect(cancels(requests)).toHaveLength(1);
  });

  it('sends one empty-object POST while Cancel order is disabled, then shows the Cancelled Order and a polite notice', async () => {
    const held = deferred<Response>();
    const { view, requests } = await mount((path) => (path === cancelPath ? held.promise : Response.json({})));
    await click(pageAction(view));
    await click(named(dialog(view), 'Cancel order'));
    const confirm = named(dialog(view), 'Cancel order');
    expect([confirm.disabled, confirm.getAttribute('aria-busy'), named(dialog(view), 'Keep order').disabled]).toEqual([true, 'true', true]);
    await click(confirm);
    expect(cancels(requests)).toEqual([{ path: cancelPath, method: 'POST', body: '{}' }]);
    await act(async () => held.resolve(Response.json(cancelled)));
    await settle();
    expect(view.querySelector('dialog')).toBeNull();
    expect(requiredElement(view, '.chip').textContent).toBe('Cancelled');
    expect(statuses(view).filter(Boolean)).toEqual(['Order cancelled.']);
    expect(requiredElement(view, '[role="status"]').className).toBe('alert alert-success');
    expect([...view.querySelectorAll('button')].map((button) => button.textContent)).toEqual([]);
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
  });

  it('reopens the dialog when the browser closes it while a cancel is in flight, and keeps the Order when it closes otherwise', async () => {
    const held = deferred<Response>();
    const { view, requests } = await mount((path) => (path === cancelPath ? held.promise : Response.json({})));
    await click(pageAction(view));
    await act(async () => { dialog(view).close(); });
    expect(view.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(pageAction(view));
    await click(pageAction(view));
    await click(named(dialog(view), 'Cancel order'));
    await act(async () => { dialog(view).close(); });
    expect(dialog(view).open).toBe(true);
    await act(async () => held.resolve(Response.json(cancelled)));
    await settle();
    expect(view.querySelector('dialog')).toBeNull();
    expect(statuses(view).filter(Boolean)).toEqual(['Order cancelled.']);
    expect(cancels(requests)).toHaveLength(1);
  });

  it.each([
    ['a 409 that shows the Order cancelled', () => apiErrorResponse(409, 'STALE_UPDATE'), cancelled, 'Order cancelled.'],
    ['a 409 that shows the Order moved on', () => apiErrorResponse(409, 'STALE_UPDATE'), withStatus('OUT_FOR_DELIVERY'),
      'This order changed. Check it and try again.'],
    ['a lost answer that shows the Order cancelled', () => { throw new TypeError('offline'); }, cancelled, 'Order cancelled.'],
    ['a server failure that shows the Order moved on', () => apiErrorResponse(503, 'SERVICE_UNAVAILABLE'), withStatus('READY_FOR_DELIVERY'),
      'This order changed. Check it and try again.'],
  ])('reloads once after %s and says so', async (_, refusal, reloaded, expected) => {
    let reads = 0;
    const { view, requests } = await mount((path) => {
      if (path === cancelPath) return refusal();
      reads += 1;
      return Response.json(reloaded);
    });
    await click(pageAction(view));
    await click(named(dialog(view), 'Cancel order'));
    expect(requests.map((request) => request.method)).toEqual(['GET', 'POST', 'GET']);
    expect(reads).toBe(1);
    expect(view.textContent).toContain(expected);
    expect(requiredElement(view, '.chip').textContent).toBe(reloaded.status === 'CANCELLED' ? 'Cancelled'
      : reloaded.status === 'OUT_FOR_DELIVERY' ? 'Out for delivery' : 'Ready for delivery');
    expect(view.querySelector('dialog')).toBeNull();
  });

  it('keeps a lost answer that changed nothing as a failure, with the Order and its button still shown', async () => {
    const { view } = await mount((path) => {
      if (path === cancelPath) throw new TypeError('offline');
      return Response.json(placed);
    });
    await click(pageAction(view));
    await click(named(dialog(view), 'Cancel order'));
    expect(requiredElement(view, '[role="alert"]').textContent).toBe('The request could not be completed.');
    expect(view.textContent).not.toContain('This order changed.');
    expect(pageAction(view)).toBeDefined();
  });

  it('shows a refusal other than 409 as an alert and keeps the Order', async () => {
    const { view, requests } = await mount((path) => (path === cancelPath ? apiErrorResponse(403, 'ACCESS_DENIED') : Response.json({})));
    await click(pageAction(view));
    await click(named(dialog(view), 'Cancel order'));
    expect(requiredElement(view, '[role="alert"]').textContent).toBe('You don’t have permission to do that.');
    expect(requests.map((request) => request.method)).toEqual(['GET', 'POST']);
    expect(requiredElement(view, '.chip').textContent).toBe('Placed');
  });

  it('leaves for Order not found when the cancel answers 404', async () => {
    const { view } = await mount((path) => (path === cancelPath ? apiErrorResponse(404, 'NOT_FOUND') : Response.json({})));
    await click(pageAction(view));
    await click(named(dialog(view), 'Cancel order'));
    expect(view.textContent).toContain('Order not found');
    expect(view.querySelector('dialog')).toBeNull();
  });
});

describe('Cancel an Order from the guest view (Ticket 38 U-F4)', () => {
  const guest = Object.fromEntries(Object.entries(placed).filter(([key]) => key !== 'id'));
  const guestCancelled = { ...guest, status: 'CANCELLED', cancellation: 'NONE' };
  let api: ReturnType<typeof apiRoutes>;
  const serve = (routes: Parameters<typeof apiRoutes>[0]) => {
    api = apiRoutes(routes);
    vi.stubGlobal('fetch', api.fetch);
  };

  it('posts with the CSRF header and shows the Cancelled Order with one polite notice', async () => {
    serve({ '/api/guest-orders/current': () => Response.json(guest), '/api/guest-orders/current/cancel': () => Response.json(guestCancelled) });
    const view = await renderWithSession(createElement(TrackedOrderView));
    await click(pageAction(view));
    await click(named(dialog(view), 'Cancel order'));
    const sent = api.requests.filter((request) => request.method === 'POST');
    expect(sent).toHaveLength(1);
    expect([sent[0].headers.get('X-XSRF-TOKEN'), sent[0].credentials, await sent[0].clone().text()]).toEqual(['csrf', 'include', '{}']);
    expect(requiredElement(view, '.chip').textContent).toBe('Cancelled');
    expect(statuses(view).filter(Boolean)).toEqual(['Order cancelled.']);
  });

  it('puts the SELF_SERVICE button in the header row and the outcome notice below it', async () => {
    serve({ '/api/guest-orders/current': () => Response.json(guest), '/api/guest-orders/current/cancel': () => Response.json(guestCancelled) });
    const view = await renderWithSession(createElement(TrackedOrderView));
    expect(requiredElement(view, '.row-between > .row').contains(pageAction(view))).toBe(true);
    await click(pageAction(view));
    await click(named(dialog(view), 'Cancel order'));
    const notice = requiredElement(view, '[role="status"]');
    expect(notice.textContent).toBe('Order cancelled.');
    expect(requiredElement(view, '.row-between').contains(notice)).toBe(false);
  });

  it('returns to the track form when the cancel answers 401', async () => {
    serve({ '/api/guest-orders/current': () => Response.json(guest), '/api/guest-orders/current/cancel': () => apiErrorResponse(401, 'AUTHENTICATION_REQUIRED') });
    const view = await renderWithSession(createElement(TrackedOrderView));
    await click(pageAction(view));
    await click(named(dialog(view), 'Cancel order'));
    expect(view.querySelector('form')).not.toBeNull();
    expect(view.textContent).not.toContain('Order cancelled.');
  });

  it('reloads after a 409 and tells the Order changed', async () => {
    let reads = 0;
    serve({
      '/api/guest-orders/current': () => Response.json(++reads === 1 ? guest : { ...guest, status: 'OUT_FOR_DELIVERY', cancellation: 'SUPPORT' }),
      '/api/guest-orders/current/cancel': () => apiErrorResponse(409, 'STALE_UPDATE'),
    });
    const view = await renderWithSession(createElement(TrackedOrderView));
    await click(pageAction(view));
    await click(named(dialog(view), 'Cancel order'));
    expect(api.requests.map((request) => request.method)).toEqual(['GET', 'POST', 'GET']);
    expect(view.textContent).toContain('This order changed. Check it and try again.');
    expect(view.textContent).toContain('To cancel now, contact Medi Wish support.');
    expect(requiredElement(view, '.chip').textContent).toBe('Out for delivery');
  });
});

describe('Cancellation requested (Ticket 43 U-F4)', () => {
  const message = 'We’re trying to stop your parcel. We’ll update you with what actually happens.';
  const requested = { ...placed, status: 'OUT_FOR_DELIVERY', cancellation: 'REQUESTED' };

  it('replaces the support line in the account details with one information alert below the header', async () => {
    const { view } = await mount(() => Response.json({}), requested);
    expect([...view.querySelectorAll('button')]).toHaveLength(0);
    expect(view.textContent).not.toContain('To cancel now, contact Medi Wish support.');
    expect(requiredElement(view, '.row-between').querySelectorAll(':scope > .row')).toHaveLength(0);
    const alerts = [...view.querySelectorAll('.alert')].filter((alert) => alert.textContent === message);
    expect(alerts).toHaveLength(1);
    expect(requiredElement(view, '.row-between').contains(alerts[0])).toBe(false);
    expect(view.textContent).not.toMatch(/reason|CUSTOMER_REQUEST|STORE_CAUSED/i);
  });

  it('shows the same alert in the guest view and leaves SUPPORT with its line', async () => {
    const guest = Object.fromEntries(Object.entries(requested).filter(([key]) => key !== 'id'));
    vi.stubGlobal('fetch', apiRoutes({ '/api/guest-orders/current': () => Response.json(guest) }).fetch);
    const view = await renderWithSession(createElement(TrackedOrderView));
    await settle();
    expect(view.textContent).toContain(message);
    expect(view.textContent).not.toContain('To cancel now, contact Medi Wish support.');
    expect([...view.querySelectorAll('button')].map((candidate) => candidate.textContent)).not.toContain('Cancel order');
    const support = await mount(() => Response.json({}), { ...requested, cancellation: 'SUPPORT' });
    expect(support.view.textContent).toContain('To cancel now, contact Medi Wish support.');
    expect(support.view.textContent).not.toContain(message);
  });
});
