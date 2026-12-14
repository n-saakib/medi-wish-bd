// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderDetail } from '../src/orders/OrderDetail';
import { TrackedOrderView } from '../src/orders/GuestTracking';
import { apiErrorResponse, apiRoutes, deferred, orderDetailBody, restoredCustomer } from './fakeApi';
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

/** A Delivered Order: only a finished Order can be paid, so it offers no cancel (Ticket 38 `NONE`). */
const order = { ...orderDetailBody(7), status: 'DELIVERED', cancellation: 'NONE' };
const requestedAt = '2026-12-14T04:10:00Z';
type Refund = { state: string; amount: string | null; reason: string | null; decisionReason: string | null; requestedAt: string;
  earlierRejectionReason: string | null; refundedOn: string | null };
const refund = (over: Partial<Refund> = {}): Refund => ({ state: 'REQUESTED', amount: null, reason: 'Box arrived damaged',
  decisionReason: null, requestedAt, earlierRejectionReason: null, refundedOn: null, ...over });
/** The Order with `payment`: paid in full unless `over` says otherwise. */
const withPayment = (over: { paid?: string | null; refunded?: string; canRequestRefund?: boolean; refund?: Refund | null } = {}) => ({
  ...order, payment: { paid: '71.25', refunded: '0.00', canRequestRefund: false, refund: null, ...over } });
const mayAsk = withPayment({ canRequestRefund: true });
const asked = withPayment({ refund: refund() });
const stale = 'This record changed after you opened it. Reload and try again.';

const submitPath = `/api/user/me/orders/${order.id}/refund-request`;
const detailPath = `/api/user/me/orders/${order.id}`;
type Answer = (path: string, init: RequestInit) => Response | Promise<Response>;

/** The account detail with `first` on load; later detail reads answer `reloaded()`; the submit answers `submit`. */
async function mount(first: unknown, submit: Answer, reloaded: () => unknown = () => first) {
  params.orderId = order.id;
  const requests: { path: string; method: string; body?: string }[] = [];
  let reads = 0;
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restoredCustomer),
    authenticatedFetch: async (path, init, read) => {
      requests.push({ path, method: init.method ?? 'GET', ...(init.body ? { body: String(init.body) } : {}) });
      if (path === detailPath) return read(Response.json(++reads === 1 ? first : reloaded()));
      return read(await submit(path, init));
    },
  });
  const view = await renderWithSession(createElement(OrderDetail), source);
  await settle();
  return { view, requests };
}

const pageButtons = (view: HTMLElement) => [...view.querySelectorAll('button')].filter((candidate) => !candidate.closest('dialog'))
  .map((candidate) => candidate.textContent);
const button = (container: ParentNode, name: string) =>
  [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === name) as HTMLButtonElement;
const click = async (target: HTMLElement) => { await act(async () => { target.focus(); target.click(); }); await settle(); };
const dialogOf = (view: HTMLElement) => view.querySelector<HTMLDialogElement>('dialog[open]');
async function type(target: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const alerts = (container: ParentNode) => [...container.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent);
const section = (view: HTMLElement) => view.querySelector<HTMLElement>('section[aria-label="Refund"]');
const open = async (view: HTMLElement) => {
  await click(button(view, 'Request a refund'));
  return requiredElement<HTMLDialogElement>(view, 'dialog[open]');
};
const reasonField = (dialog: HTMLElement) => requiredElement<HTMLTextAreaElement>(dialog, 'textarea');

describe('Refund request panel (Ticket 35 U-F2, account)', () => {
  it('shows nothing for an unpaid Order or a paid one that may not ask and has no request', async () => {
    const unpaid = await mount(withPayment({ paid: null }), () => Response.json({}));
    expect(section(unpaid.view)).toBeNull();
    expect(unpaid.view.textContent).not.toContain('Paid (cash on delivery)');
    await unmountAll();
    const closed = await mount(withPayment({ canRequestRefund: false }), () => Response.json({}));
    expect(section(closed.view)).toBeNull();
    expect(pageButtons(closed.view)).not.toContain('Request a refund');
  });

  it('shows the Paid row under Total and one secondary Request a refund when the server allows it', async () => {
    const { view } = await mount(mayAsk, () => Response.json({}));
    expect(requiredElement(view, '.totals').textContent).toBe('Delivery৳17.25Total৳71.25Paid (cash on delivery)৳71.25');
    expect(button(view, 'Request a refund').className).toBe('btn btn-secondary');
    expect(pageButtons(view).filter((name) => name === 'Request a refund')).toHaveLength(1);
    expect(view.querySelector('.btn-primary')).toBeNull();
    expect(section(view)?.querySelector('.chip')).toBeNull();
  });

  it.each([
    ['REQUESTED', refund(), 'Refund requested', 'chip chip-warn', ['Your reason: Box arrived damaged']],
    ['APPROVED', refund({ state: 'APPROVED', amount: '20.00' }), 'Refund approved · ৳20.00, not sent yet', 'chip chip-info',
      ['Your reason: Box arrived damaged']],
    ['REJECTED', refund({ state: 'REJECTED', decisionReason: 'Seal intact.' }), 'Refund not approved', 'chip chip-danger',
      ['Your reason: Box arrived damaged', 'Our reason: Seal intact.']],
  ])('shows a %s request as one chip and its reasons with no button', async (_, request, text, className, lines) => {
    const { view } = await mount(withPayment({ refund: request }), () => Response.json({}));
    const chip = requiredElement(section(view) as HTMLElement, '.chip');
    expect([chip.textContent, chip.className]).toEqual([text, className]);
    expect([...(section(view) as HTMLElement).querySelectorAll('p.review-reason')].map((line) => line.textContent)).toEqual(lines);
    expect(pageButtons(view)).not.toContain('Request a refund');
  });

  it('shows a refunded request as one success chip with the amount and the date, and a Refunded row (Ticket 36 A4)', async () => {
    const done = refund({ state: 'REFUNDED', amount: '20.00', refundedOn: '2026-12-13' });
    const { view } = await mount(withPayment({ refunded: '20.00', refund: done }), () => Response.json({}));
    const chip = requiredElement(section(view) as HTMLElement, '.chip');
    expect([chip.textContent, chip.className]).toEqual(['Refunded · ৳20.00', 'chip chip-success']);
    expect([...(section(view) as HTMLElement).querySelectorAll('p.review-reason')].map((line) => line.textContent))
      .toEqual(['Your reason: Box arrived damaged']);
    expect(section(view)?.textContent).toContain('Sent on 13 Dec 2026');
    expect(requiredElement(view, '.totals').textContent).toBe('Delivery৳17.25Total৳71.25Paid (cash on delivery)৳71.25Refunded৳20.00');
    expect(pageButtons(view)).not.toContain('Request a refund');
    expect(section(view)?.textContent).not.toContain('not sent yet');
  });

  it('offers one Request a refund beside a refunded request while paid cash is left, and hides it when none is', async () => {
    const done = refund({ state: 'REFUNDED', amount: '20.00', refundedOn: '2026-12-13' });
    const more = await mount(withPayment({ refunded: '20.00', canRequestRefund: true, refund: done }), () => Response.json({}));
    expect(requiredElement(section(more.view) as HTMLElement, '.chip').textContent).toBe('Refunded · ৳20.00');
    expect(pageButtons(more.view).filter((name) => name === 'Request a refund')).toHaveLength(1);
    await unmountAll();
    const all = refund({ state: 'REFUNDED', amount: '71.25', refundedOn: '2026-12-13' });
    const none = await mount(withPayment({ refunded: '71.25', refund: all }), () => Response.json({}));
    expect(pageButtons(none.view)).not.toContain('Request a refund');
  });

  it('shows no Refunded row until something was refunded', async () => {
    const { view } = await mount(withPayment({ canRequestRefund: true }), () => Response.json({}));
    expect(requiredElement(view, '.totals').textContent).not.toContain('Refunded');
    await unmountAll();
    const padded = await mount(withPayment({ refunded: '00.00', canRequestRefund: true }), () => Response.json({}));
    expect(requiredElement(padded.view, '.totals').textContent, 'zero written with a padded unit').not.toContain('Refunded');
  });

  it('offers Request a refund again beside a rejection and says why it was rejected', async () => {
    const rejected = refund({ state: 'REJECTED', decisionReason: 'Seal intact.' });
    const { view } = await mount(withPayment({ canRequestRefund: true, refund: rejected }), () => Response.json({}));
    expect(requiredElement(section(view) as HTMLElement, '.chip').textContent).toBe('Refund not approved');
    expect(pageButtons(view).filter((name) => name === 'Request a refund')).toHaveLength(1);
  });

  it('shows the earlier rejection beside Refund requested as one line, with no added button', async () => {
    const excess = refund({ reason: null, earlierRejectionReason: 'Seal intact.' });
    const { view } = await mount(withPayment({ refund: excess }), () => Response.json({}));
    expect(requiredElement(section(view) as HTMLElement, '.chip').textContent).toBe('Refund requested');
    expect(section(view)?.textContent).toContain('Your earlier request was not approved: Seal intact.');
    expect(section(view)?.textContent).not.toContain('Your reason');
    expect(pageButtons(view)).not.toContain('Request a refund');
    const none = await mount(withPayment({ refund: refund() }), () => Response.json({}));
    expect(none.view.textContent).not.toContain('earlier request');
  });

  it('opens a dialog with one required reason, focuses it and sends nothing for an empty one', async () => {
    const { view, requests } = await mount(mayAsk, () => Response.json(asked));
    const dialog = await open(view);
    expect(requiredElement(dialog, 'h2').textContent).toBe('Request a refund');
    expect(requiredElement(dialog, 'label').textContent).toBe('What went wrong?');
    expect(reasonField(dialog).maxLength).toBe(500);
    expect([...dialog.querySelectorAll('button')].map((item) => item.textContent)).toEqual(['Close', 'Submit']);
    expect(dialog.querySelector('input[type="number"], input[name*="amount" i]')).toBeNull();
    await click(button(dialog, 'Submit'));
    expect(alerts(dialog)).toEqual(['Write what went wrong.']);
    expect(document.activeElement).toBe(reasonField(dialog));
    await type(reasonField(dialog), 'a\tb');
    await click(button(dialog, 'Submit'));
    expect(alerts(dialog)).toEqual(['Remove tabs and other special characters from the reason.']);
    expect(requests.filter((request) => request.method === 'POST')).toEqual([]);
  });

  it('closes on Close and Escape without sending anything and returns focus to the button', async () => {
    const { view, requests } = await mount(mayAsk, () => Response.json(asked));
    let dialog = await open(view);
    await click(button(dialog, 'Close'));
    expect(dialogOf(view)).toBeNull();
    expect(document.activeElement).toBe(button(view, 'Request a refund'));
    dialog = await open(view);
    await act(async () => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); });
    await settle();
    expect(dialogOf(view)).toBeNull();
    expect(requests.filter((request) => request.method === 'POST')).toEqual([]);
  });

  it('sends the stripped reason, shows the new chip, announces it politely and focuses the chip', async () => {
    const { view, requests } = await mount(mayAsk, () => Response.json(asked));
    const dialog = await open(view);
    await type(reasonField(dialog), '  Box arrived damaged  ');
    await click(button(dialog, 'Submit'));
    const post = requests.filter((request) => request.method === 'POST');
    expect(post).toEqual([{ path: submitPath, method: 'POST', body: '{"reason":"Box arrived damaged"}' }]);
    expect(dialogOf(view)).toBeNull();
    const chip = requiredElement(section(view) as HTMLElement, '.chip');
    expect(chip.textContent).toBe('Refund requested');
    expect(document.activeElement).toBe(chip);
    expect(requiredElement(section(view) as HTMLElement, '[role="status"]').textContent).toBe('Refund request sent.');
    expect(pageButtons(view)).not.toContain('Request a refund');
    expect(view.querySelector('[role="alert"]')).toBeNull();
  });

  it('keeps Submit labelled and sends one request for a double press', async () => {
    const pending = deferred<Response>();
    const { view, requests } = await mount(mayAsk, () => pending.promise);
    const dialog = await open(view);
    await type(reasonField(dialog), 'Box arrived damaged');
    await click(button(dialog, 'Submit'));
    expect(button(dialog, 'Submit').disabled).toBe(true);
    expect(button(dialog, 'Close').disabled).toBe(true);
    await click(button(dialog, 'Submit'));
    await act(async () => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(dialogOf(view)).toBe(dialog);
    expect(requests.filter((request) => request.method === 'POST')).toHaveLength(1);
    pending.resolve(Response.json(asked));
    await settle();
    expect(dialogOf(view)).toBeNull();
  });

  it('treats a 200 that carries another request as stale: the page is replaced and the text was not stored (A9)', async () => {
    const approved = withPayment({ refund: refund({ state: 'APPROVED', amount: '20.00', reason: 'Another reason' }) });
    const { view } = await mount(mayAsk, () => Response.json(approved));
    const dialog = await open(view);
    await type(reasonField(dialog), 'Box arrived damaged');
    await click(button(dialog, 'Submit'));
    expect(dialogOf(view)).toBeNull();
    expect(requiredElement(view, '[role="alert"]').textContent).toBe(stale);
    expect(requiredElement(section(view) as HTMLElement, '.chip').textContent).toBe('Refund approved · ৳20.00, not sent yet');
    expect(view.textContent).not.toContain('Refund request sent.');
  });

  it('treats a 200 with the same state but another reason as stale', async () => {
    const other = withPayment({ refund: refund({ reason: 'Somebody else wrote this' }) });
    const { view } = await mount(mayAsk, () => Response.json(other));
    const dialog = await open(view);
    await type(reasonField(dialog), 'Box arrived damaged');
    await click(button(dialog, 'Submit'));
    expect(requiredElement(view, '[role="alert"]').textContent).toBe(stale);
    expect(view.textContent).not.toContain('Refund request sent.');
  });

  it.each([[409, 'STALE_UPDATE'], [404, 'NOT_FOUND']])('rereads the Order after a %i and shows the stale alert', async (status, code) => {
    const reloaded = withPayment({ refund: refund({ reason: 'Placed from another tab' }) });
    const { view, requests } = await mount(mayAsk, () => apiErrorResponse(status, code), () => reloaded);
    const dialog = await open(view);
    await type(reasonField(dialog), 'Box arrived damaged');
    await click(button(dialog, 'Submit'));
    expect(requests.map((request) => request.method)).toEqual(['GET', 'POST', 'GET']);
    expect(dialogOf(view)).toBeNull();
    expect(requiredElement(view, '[role="alert"]').textContent).toBe(stale);
    expect(requiredElement(section(view) as HTMLElement, '.chip').textContent).toBe('Refund requested');
  });

  it('keeps the dialog and its text after a 400 as a field error, with Submit enabled', async () => {
    const { view } = await mount(mayAsk, () => apiErrorResponse(400, 'INVALID_REQUEST'));
    const dialog = await open(view);
    await type(reasonField(dialog), 'Box arrived damaged');
    await click(button(dialog, 'Submit'));
    expect(dialogOf(view)).toBe(dialog);
    expect(alerts(dialog)).toEqual(['Check your reason and try again.']);
    expect(reasonField(dialog).value).toBe('Box arrived damaged');
    expect(button(dialog, 'Submit').disabled).toBe(false);
    expect(document.activeElement).toBe(reasonField(dialog));
  });

  it.each([
    ['a network failure', () => Promise.reject(new TypeError('offline'))],
    ['a server error', () => apiErrorResponse(503, 'SERVICE_UNAVAILABLE')],
    ['an unreadable answer', () => Response.json({ not: 'an order' })],
  ])('keeps the dialog, the text and an enabled Submit after %s, and a second press sends again', async (_, failure) => {
    let posts = 0;
    const { view, requests } = await mount(mayAsk, () => ++posts === 1 ? failure() : Response.json(asked));
    const dialog = await open(view);
    await type(reasonField(dialog), 'Box arrived damaged');
    await click(button(dialog, 'Submit'));
    expect(dialogOf(view)).toBe(dialog);
    expect(alerts(dialog)).toHaveLength(1);
    expect(dialog.querySelectorAll('.alert.alert-danger'), 'a danger alert (plan 8.1)').toHaveLength(1);
    expect(reasonField(dialog).value).toBe('Box arrived damaged');
    expect(button(dialog, 'Submit').disabled).toBe(false);
    expect(view.textContent).not.toContain('Refund request sent.');
    await click(button(dialog, 'Submit'));
    expect(requests.filter((request) => request.method === 'POST')).toHaveLength(2);
    expect(dialogOf(view)).toBeNull();
    expect(requiredElement(section(view) as HTMLElement, '[role="status"]').textContent).toBe('Refund request sent.');
  });

  it('shows the not found page when the reread after a 409 finds no Order', async () => {
    params.orderId = order.id;
    let reads = 0;
    const source = createSessionSource({
      restoreSession: vi.fn().mockResolvedValue(restoredCustomer),
      authenticatedFetch: async (path, _init, read) => {
        if (path === detailPath) return read(++reads === 1 ? Response.json(mayAsk) : apiErrorResponse(404, 'NOT_FOUND'));
        return read(apiErrorResponse(409, 'STALE_UPDATE'));
      },
    });
    const view = await renderWithSession(createElement(OrderDetail), source);
    await settle();
    const dialog = await open(view);
    await type(reasonField(dialog), 'Box arrived damaged');
    await click(button(dialog, 'Submit'));
    expect(dialogOf(view)).toBeNull();
    expect(section(view)).toBeNull();
    expect(view.textContent).not.toContain(order.trackingNumber);
  });
});

describe('Refund request panel (Ticket 35 U-F2, guest)', () => {
  const tracked = Object.fromEntries(Object.entries({ ...orderDetailBody(4), status: 'DELIVERED', cancellation: 'NONE' })
    .filter(([key]) => key !== 'id')) as Omit<ReturnType<typeof orderDetailBody>, 'id'>;
  const guest = (payment: unknown) => ({ ...tracked, payment });
  const guestMay = guest({ paid: '71.25', refunded: '0.00', canRequestRefund: true, refund: null });
  const guestAsked = guest({ paid: '71.25', refunded: '0.00', canRequestRefund: false, refund: refund() });
  let api: ReturnType<typeof apiRoutes>;
  const serve = (routes: Parameters<typeof apiRoutes>[0]) => { api = apiRoutes(routes); vi.stubGlobal('fetch', api.fetch); };

  it('sends the CSRF-protected request, replaces the view and announces it', async () => {
    serve({ '/api/guest-orders/current': () => Response.json(guestMay),
      '/api/guest-orders/current/refund-request': () => Response.json(guestAsked) });
    const view = await renderWithSession(createElement(TrackedOrderView));
    expect(requiredElement(view, '.totals').textContent).toContain('Paid (cash on delivery)৳71.25');
    const dialog = await open(view);
    await type(reasonField(dialog), 'Box arrived damaged');
    await click(button(dialog, 'Submit'));
    const post = api.requests.find((request) => request.method === 'POST');
    expect(post?.headers.get('X-XSRF-TOKEN')).toBe('csrf');
    await expect(post?.text()).resolves.toBe('{"reason":"Box arrived damaged"}');
    expect(requiredElement(section(view) as HTMLElement, '.chip').textContent).toBe('Refund requested');
    expect(requiredElement(section(view) as HTMLElement, '[role="status"]').textContent).toBe('Refund request sent.');
  });

  it('ends on the no access view when the cookie is gone (401)', async () => {
    serve({ '/api/guest-orders/current': () => Response.json(guestMay),
      '/api/guest-orders/current/refund-request': () => apiErrorResponse(401, 'AUTHENTICATION_REQUIRED') });
    const view = await renderWithSession(createElement(TrackedOrderView));
    const dialog = await open(view);
    await type(reasonField(dialog), 'Box arrived damaged');
    await click(button(dialog, 'Submit'));
    expect(dialogOf(view)).toBeNull();
    expect(section(view)).toBeNull();
    expect(view.textContent).not.toContain(tracked.trackingNumber);
  });

  it('rereads the tracked Order after a 409 and shows the stale alert', async () => {
    let reads = 0;
    serve({ '/api/guest-orders/current': () => Response.json(++reads === 1 ? guestMay : guestAsked),
      '/api/guest-orders/current/refund-request': () => apiErrorResponse(409, 'STALE_UPDATE') });
    const view = await renderWithSession(createElement(TrackedOrderView));
    const dialog = await open(view);
    await type(reasonField(dialog), 'Other text');
    await click(button(dialog, 'Submit'));
    expect(requiredElement(view, '[role="alert"]').textContent).toBe(stale);
    expect(requiredElement(section(view) as HTMLElement, '.chip').textContent).toBe('Refund requested');
  });
});
