// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createTranslator } from 'next-intl';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { StaffOrderDetail } from '../src/staffOrders/StaffOrderDetail';
import { adminUser, apiErrorResponse, deferred, restoredStaff, staffOrderBody } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

const params = vi.hoisted(() => ({ orderId: '' }));
const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router, usePathname: () => '/staff/orders/id', useParams: () => params,
}));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));

// jsdom has no modal dialogs; these keep `open` in step and fire `close` as the browser does.
beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value(this: HTMLDialogElement) {
    if (!this.open) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  } });
});
beforeEach(() => router.replace.mockClear());
afterEach(unmountAll);

// The shared fixture is an ACCOUNT Order; Ticket 45 adds `guestAccess`, which is null for it.
const order = { ...staffOrderBody(7), guestAccess: null as { credentialVersion: number } | null };
const guestOrder = { ...order, orderType: 'GUEST', guestAccess: { credentialVersion: 3 } };
const confirmedBy = (actor: string | null) => ({ ...order, version: 1, status: 'CONFIRMED',
  history: [...order.history, { status: 'CONFIRMED', at: '2026-12-06T10:00:00Z', actor, note: null }] });
const detailPath = `/api/staff/orders/${order.id}`;

type Answer = (path: string, init: RequestInit) => Response | Promise<Response>;

const noMessages = { items: [], totalItems: 0 };

/**
 * Mounts the page. Ticket 52's customer-messages reads are kept out of `requests` (they are in `messageRequests`) and
 * answered by `messages`, an Order without messages by default, so the Order tests below keep their own request lists.
 */
async function mount(orderId: string, answer: Answer, messages: () => Response | Promise<Response> = () => Response.json(noMessages)) {
  params.orderId = orderId;
  const requests: { path: string; method: string; body?: string }[] = [];
  const messageRequests: string[] = [];
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restoredStaff),
    authenticatedFetch: async (path, init, read) => {
      if (path.endsWith('/customer-messages')) {
        messageRequests.push(path);
        return read(await messages());
      }
      requests.push({ path, method: init.method ?? 'GET', ...(init.body ? { body: String(init.body) } : {}) });
      return read(await answer(path, init));
    },
  });
  const view = await renderWithSession(createElement(StaffOrderDetail), source);
  await settle();
  return { view, requests, messageRequests };
}

/** Answers the detail with `detail()` and the confirm with `confirm()`. */
const server = (detail: () => Response | Promise<Response>, confirm: () => Response | Promise<Response>): Answer =>
  (path) => path.endsWith('/confirm') ? confirm() : detail();

const buttons = (view: HTMLElement) => [...view.querySelectorAll('button')].map((button) => button.textContent);
const button = (container: ParentNode, name: string) =>
  [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === name) as HTMLButtonElement;
const dialog = (view: HTMLElement) => requiredElement<HTMLDialogElement>(view, 'dialog');
const click = async (target: HTMLElement) => { await act(async () => { target.focus(); target.click(); }); await settle(); };

/** Opens the dialog and presses its Confirm order. */
async function confirm(view: HTMLElement) {
  await click(button(view.querySelector('.page-head')!, 'Confirm order'));
  expect(dialog(view).open).toBe(true);
  await click(button(dialog(view), 'Confirm order'));
}
const confirms = (requests: { path: string }[]) => requests.filter((request) => request.path.endsWith('/confirm'));

describe('Staff Order details (U-F3)', () => {
  it('shows status, lines, totals and closed disclosures with Confirm order and, for a guest Order, Regenerate password', async () => {
    const { view, requests } = await mount(order.id, server(() => Response.json({ ...order, review: 'PENDING', orderType: 'GUEST', guestAccess: { credentialVersion: 1 },
      lines: [{ ...order.lines[0], requiresReview: true }] }), () => Response.json({})));
    expect(requests).toEqual([{ path: detailPath, method: 'GET' }]);
    expect(requiredElement(view, 'h1').textContent).toBe(order.trackingNumber);
    expect([...view.querySelectorAll('.chip')].map((chip) => chip.textContent)).toEqual(['Placed', 'Review pending', 'Guest', 'Requires review', 'COD · not collected']);
    expect(view.textContent).toContain('Placed 6 Dec 2026, 3:15 pm · Cash on Delivery');
    expect(requiredElement(view, 'nav a').getAttribute('href')).toBe('/staff/orders');
    const line = requiredElement(view, '.line-item');
    expect(line.textContent).toContain('Napa Extra 500');
    expect(line.textContent).toContain('Paracetamol');
    expect(line.textContent).toContain('Strip of 10 tablets · 2 × ৳27.00');
    expect(line.textContent).toContain('৳54.00');
    expect(requiredElement(view, '.totals').textContent).toBe('Items৳54.00Delivery৳17.25Total৳71.25');
    const disclosures = [...view.querySelectorAll('details')];
    expect(disclosures.map((details) => [details.open, details.querySelector('summary')?.textContent]))
      .toEqual([[false, 'Delivery details'], [false, 'Payment COD · not collected'], [false, 'Customer messages'],
        [false, 'History']]);
    expect(disclosures[0].textContent).toContain('Rahim Uddin');
    expect(disclosures[0].textContent).toContain('01712345678');
    expect(requiredElement(disclosures[1], 'summary .chip').className).toBe('chip chip-warn');
    expect(disclosures[1].textContent).toContain('Order total৳71.25Collected৳0.00');
    expect(disclosures[2].textContent).toContain('No customer messages yet.');
    expect(requiredElement(disclosures[3], 'li').textContent).toBe('Placed · 6 Dec 2026, 3:15 pm');
    expect(buttons(view)).toEqual(['Confirm order', 'Approve', 'Reject order', 'Regenerate password', 'Cancel', 'Confirm order']);
    expect(dialog(view).open).toBe(false);
  });

  it('shows a Confirmed Order with its actor, or Staff for a deleted one, and Mark ready instead of Confirm order', async () => {
    const { view } = await mount(order.id, server(() => Response.json({ ...confirmedBy('owner.admin'),
      history: [...confirmedBy('owner.admin').history, { status: 'CONFIRMED', at: '2026-12-06T10:00:00Z', actor: null, note: null }] }),
    () => Response.json({})));
    expect(requiredElement(view, '.chip').textContent).toBe('Confirmed');
    expect([...view.querySelectorAll('details li')].map((entry) => entry.textContent)).toEqual([
      'Placed · 6 Dec 2026, 3:15 pm', 'Confirmed · 6 Dec 2026, 4:00 pm · owner.admin', 'Confirmed · 6 Dec 2026, 4:00 pm · Staff']);
    // Ticket 40: the header's one primary action is now Mark ready for delivery; its dialog mounts only when opened.
    expect(buttons(view)).toEqual(['Mark ready for delivery']);
    expect(view.querySelector('dialog')).toBeNull();
  });

  it('confirms once with the loaded version, announces success and removes Confirm order', async () => {
    const answer = deferred<Response>();
    const { view, requests } = await mount(order.id, server(() => Response.json(order), () => answer.promise));
    await click(button(view.querySelector('.page-head')!, 'Confirm order'));
    const confirmButton = button(dialog(view), 'Confirm order');
    await act(async () => { confirmButton.click(); confirmButton.click(); });
    expect(confirmButton.disabled).toBe(true);
    expect(button(dialog(view), 'Cancel').disabled).toBe(true);
    await act(async () => answer.resolve(Response.json(confirmedBy(adminUser.username))));
    await settle();
    expect(confirms(requests)).toEqual([{ path: `${detailPath}/confirm`, method: 'POST', body: '{"version":0}' }]);
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Order confirmed.');
    expect(requiredElement(view, '.chip').textContent).toBe('Confirmed');
    expect(buttons(view)).toEqual(['Mark ready for delivery']);
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
  });

  it('closes the dialog on Cancel without a request and returns focus to Confirm order', async () => {
    const { view, requests } = await mount(order.id, server(() => Response.json(order), () => Response.json({})));
    const open = button(view.querySelector('.page-head')!, 'Confirm order');
    await click(open);
    await click(button(dialog(view), 'Cancel'));
    expect(dialog(view).open).toBe(false);
    expect(document.activeElement).toBe(open);
    expect(confirms(requests)).toEqual([]);
  });

  it('reloads after a 409 and says the Order changed', async () => {
    let reads = 0;
    const { view, requests } = await mount(order.id, server(
      () => Response.json(++reads === 1 ? order : confirmedBy('mod.one')), () => apiErrorResponse(409, 'STALE_UPDATE')));
    await confirm(view);
    expect(requests.filter((request) => request.method === 'GET')).toHaveLength(2);
    expect(requiredElement(view, '[role="alert"]').textContent).toBe('This order changed after you opened it. The latest version is shown.');
    expect(view.textContent).not.toContain('Order confirmed.');
    expect(requiredElement(view, '.chip').textContent).toBe('Confirmed');
  });

  it.each([
    ['went through when this user confirmed', () => confirmedBy(adminUser.username), 'Your confirmation went through.', ['Mark ready for delivery']],
    ['changed when another user confirmed', () => confirmedBy('mod.one'), 'This order changed after you opened it. The latest version is shown.',
      ['Mark ready for delivery']],
    ['failed when it is still Placed', () => order, 'The request could not be completed.', ['Confirm order', 'Try again', 'Cancel', 'Confirm order']],
  ])('reloads once after a lost answer and says it %s', async (_, reloaded, copy, controls) => {
    let reads = 0;
    const { view, requests } = await mount(order.id, server(
      () => Response.json(++reads === 1 ? order : reloaded()), () => Promise.reject(new TypeError('network'))));
    await confirm(view);
    expect(requests.map((request) => request.method)).toEqual(['GET', 'POST', 'GET']);
    expect(requiredElement(view, '[role="alert"]').textContent).toBe(copy);
    expect(view.textContent).not.toContain('Order confirmed.');
    expect(buttons(view)).toEqual(controls);
    expect(view.querySelector('dialog[open]')).toBeNull();
  });

  it('Try again after a failed confirm only reloads the Order', async () => {
    const { view, requests } = await mount(order.id, server(() => Response.json(order), () => apiErrorResponse(503, 'INTERNAL_ERROR')));
    await confirm(view);
    await click(button(view, 'Try again'));
    expect(requests.map((request) => request.method)).toEqual(['GET', 'POST', 'GET', 'GET']);
    expect(view.querySelector('[role="alert"]')).toBeNull();
    expect(document.activeElement).toBe(requiredElement(view, 'nav a'));
  });

  it('hides Confirm order while a Try again reload is in flight', async () => {
    let reads = 0;
    const held = deferred<Response>();
    const { view } = await mount(order.id, server(() => ++reads === 2 ? held.promise : Response.json(order),
      () => apiErrorResponse(403, 'ACCESS_DENIED')));
    await confirm(view);
    await click(button(view, 'Try again'));
    expect(requiredElement(view, 'h1').textContent).toBe(order.trackingNumber);
    expect(button(view.querySelector('.page-head')!, 'Confirm order')).toBeUndefined();
    await act(async () => held.resolve(Response.json(order)));
    await settle();
    expect(button(view.querySelector('.page-head')!, 'Confirm order')).toBeDefined();
  });

  it('keeps the Order and shows the failure for a refused confirm without a reload', async () => {
    const { view, requests } = await mount(order.id, server(() => Response.json(order), () => apiErrorResponse(403, 'ACCESS_DENIED')));
    await confirm(view);
    expect(requests.map((request) => request.method)).toEqual(['GET', 'POST']);
    expect(requiredElement(view, '[role="alert"]').textContent).toBe('You don’t have permission to do that.');
    expect(requiredElement(view, 'h1').textContent).toBe(order.trackingNumber);
  });

  it.each([
    ['a malformed id, without a request', 'not-a-uuid', 0],
    ['a 404', order.id, 1],
  ])('shows Order not found for %s with the one Orders link', async (_, orderId, count) => {
    const { view, requests } = await mount(orderId, () => apiErrorResponse(404, 'NOT_FOUND'));
    expect(requests).toHaveLength(count);
    const heading = requiredElement(view, 'h1');
    expect(heading.textContent).toBe('Order not found');
    expect(document.activeElement).toBe(heading);
    expect(view.textContent).toContain('This order can’t be found.');
    expect([...view.querySelectorAll('a')].map((link) => [link.textContent, link.getAttribute('href')])).toEqual([['Orders', '/staff/orders']]);
    expect(buttons(view)).toEqual([]);
  });

  it('shows a failed load with Try again and reloads', async () => {
    let reads = 0;
    const { view, requests } = await mount(order.id, () => ++reads === 1 ? apiErrorResponse(500, 'INTERNAL_ERROR') : Response.json(order));
    expect(requiredElement(view, 'h1').textContent).toBe('Order details');
    expect(document.activeElement).toBe(requiredElement(view, '[role="alert"]'));
    await click(button(view, 'Try again'));
    expect(requests).toHaveLength(2);
    expect(requiredElement(view, 'h1').textContent).toBe(order.trackingNumber);
  });
});

describe('Review state on the Order details (Ticket 37 U-F5)', () => {
  const at = '2026-12-06T11:00:00.000001Z';
  const approval = { decision: 'APPROVED', contentsRevision: 1, at: '2026-12-06T10:30:00Z', actor: 'mod.one', reason: null };
  const rejection = { decision: 'REJECTED', contentsRevision: 1, at, actor: 'owner.admin', reason: 'Synthetic reason' };
  const card = (view: HTMLElement) => view.querySelector('#manual-review-heading');
  const chips = (view: HTMLElement) => [...view.querySelectorAll('.page-head .chip')].map((chip) => [chip.textContent, chip.className]);

  it.each([
    ['a pending Placed Order', { ...order, review: 'PENDING' }, true],
    ['a pending Confirmed Order', { ...confirmedBy('mod.one'), review: 'PENDING' }, true],
    ['a pending Cancelled Order', { ...order, version: 1, status: 'CANCELLED', review: 'PENDING',
      history: [...order.history, { status: 'CANCELLED', at, actor: 'mod.one', note: null }] }, false],
    ['an approved Order', { ...order, version: 1, review: 'APPROVED', reviews: [approval] }, false],
    ['an Order that needs no review', order, false],
  ])('offers the Manual review card for %s: %s', async (_, body, shown) => {
    const { view } = await mount(order.id, server(() => Response.json(body), () => Response.json({})));
    expect(card(view) !== null).toBe(shown);
  });

  it('shows Cancelled and Rejected chips, no Confirm order, and History with the decision before its cancellation', async () => {
    const rejected = { ...confirmedBy('mod.one'), version: 2, status: 'CANCELLED', review: 'REJECTED',
      history: [...confirmedBy('mod.one').history, { status: 'CANCELLED', at, actor: 'owner.admin', note: null }],
      reviews: [approval, rejection] };
    const { view } = await mount(order.id, server(() => Response.json(rejected), () => Response.json({})));
    expect(chips(view)).toEqual([['Cancelled', 'chip chip-danger'], ['Rejected', 'chip chip-danger']]);
    expect(buttons(view)).toEqual([]);
    expect([...view.querySelectorAll('details li')].map((entry) => entry.textContent)).toEqual([
      'Placed · 6 Dec 2026, 3:15 pm', 'Confirmed · 6 Dec 2026, 4:00 pm · mod.one', 'Approved · 6 Dec 2026, 4:30 pm · mod.one',
      'Rejected · 6 Dec 2026, 5:00 pm · owner.adminSynthetic reason', 'Cancelled · 6 Dec 2026, 5:00 pm · owner.admin']);
  });

  it('shows an Approved chip and no chip when no review is needed', async () => {
    const { view } = await mount(order.id, server(() => Response.json({ ...order, review: 'APPROVED', reviews: [approval] }),
      () => Response.json({})));
    expect(chips(view)).toEqual([['Placed', 'chip'], ['Approved', 'chip chip-success']]);
    await unmountAll();
    const { view: plain } = await mount(order.id, server(() => Response.json(order), () => Response.json({})));
    expect(chips(plain)).toEqual([['Placed', 'chip']]);
  });
});

describe('Guest password section on the Order details (Ticket 45)', () => {
  const guestPath = `${detailPath}/guest-password`;
  const setText = (area: HTMLTextAreaElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });

  /** Opens the dialog of a Confirmed guest Order and records a verified regeneration. */
  async function regenerate(view: HTMLElement) {
    await click(button(view, 'Regenerate password'));
    const open = dialog(view);
    await click(requiredElement<HTMLInputElement>(open, 'input[value="PRODUCTS"]'));
    await setText(requiredElement<HTMLTextAreaElement>(open, 'textarea'), 'Caller named the products.');
    await click(requiredElement<HTMLInputElement>(open, 'input[value="VERIFIED"]'));
    await click(button(open, 'Record verification'));
  }

  it('has no Guest password section for an account Order', async () => {
    const { view } = await mount(order.id, server(() => Response.json(order), () => Response.json({})));
    expect(view.textContent).not.toContain('Guest password');
    expect(button(view, 'Regenerate password')).toBeUndefined();
  });

  it('shows the section for a guest Order', async () => {
    const { view } = await mount(order.id, server(() => Response.json(guestOrder), () => Response.json({})));
    expect(requiredElement(view, '#guest-password-heading').textContent).toBe('Guest password');
    expect(button(view, 'Regenerate password')).toBeDefined();
    expect(view.querySelector('dialog[open]')).toBeNull();
  });

  it('reloads once after a stale result closes the dialog and shows the warning', async () => {
    const confirmedGuest = { ...confirmedBy('owner.admin'), orderType: 'GUEST', guestAccess: { credentialVersion: 3 } };
    let reads = 0;
    const { view, requests } = await mount(order.id, (path) => path === guestPath
      ? apiErrorResponse(409, 'STALE_UPDATE')
      : Response.json(++reads === 1 ? confirmedGuest : { ...confirmedGuest, guestAccess: { credentialVersion: 4 } }));
    await regenerate(view);
    expect(requests.filter((request) => request.method === 'GET')).toHaveLength(2);
    expect(requests.filter((request) => request.path === guestPath)).toHaveLength(1);
    expect(view.querySelector('dialog[open]')).toBeNull();
    expect(requiredElement(view, '[role="alert"]').textContent)
      .toBe('The password changed meanwhile. Review the order before regenerating.');
  });

  it('keeps the new password until Done, then reloads once and sends the new version', async () => {
    const confirmedGuest = { ...confirmedBy('owner.admin'), orderType: 'GUEST', guestAccess: { credentialVersion: 3 } };
    let reads = 0;
    const { view, requests } = await mount(order.id, (path, init) => {
      if (path !== guestPath) {
        return Response.json(++reads === 1 ? confirmedGuest : { ...confirmedGuest, guestAccess: { credentialVersion: 4 } });
      }
      const sent = JSON.parse(String(init.body)) as { commandId: string; credentialVersion: number };
      return Response.json({ commandId: sent.commandId, outcome: 'VERIFIED', recordedAt: '2026-12-08T10:00:00Z',
        credentialVersion: sent.credentialVersion + 1, password: 'ABCD-EFGH-JKMN', replayed: false });
    });
    const gets = () => requests.filter((request) => request.method === 'GET');
    await regenerate(view);
    expect(gets()).toHaveLength(1);
    expect(view.querySelector('dialog[open]')).not.toBeNull();
    expect(requiredElement(view, 'dialog[open] code').textContent).toBe('ABCD-EFGH-JKMN');
    await click(button(dialog(view), 'Done'));
    expect(gets()).toHaveLength(2);
    expect(view.querySelector('dialog[open]')).toBeNull();
    expect(view.textContent).not.toContain('ABCD-EFGH-JKMN');
    await regenerate(view);
    const commands = requests.filter((request) => request.path === guestPath);
    expect(commands).toHaveLength(2);
    expect(JSON.parse(commands[0].body!).credentialVersion).toBe(3);
    expect(JSON.parse(commands[1].body!).credentialVersion).toBe(4);
  });
});

describe('Customer messages on the Order details (Ticket 52)', () => {
  const copy = createTranslator({ locale: 'en', messages, namespace: 'customerMessages' });
  const failedMessage = { event: 'ORDER_PLACED', channel: 'SMS', occurrence: 1, status: 'FAILED', reason: 'RETRIES_USED',
    attempts: 5, updatedAt: '2026-12-10T08:31:45Z', followedUp: null };
  const withMessages = (...items: unknown[]) => () => Response.json({ items, totalItems: items.length });
  const detail = () => Response.json(order);

  it('reads the messages after the detail, alerts with the delivery mobile and places the section before History', async () => {
    const { view, requests, messageRequests } = await mount(order.id, detail, withMessages(failedMessage));
    expect(requests).toEqual([{ path: detailPath, method: 'GET' }]);
    expect(messageRequests).toEqual([`${detailPath}/customer-messages`]);
    expect(requiredElement(view, '[data-testid="customer-messages-alert-message"]').textContent)
      .toBe(copy('alertSingle', { event: copy('events.ORDER_PLACED'), channel: copy('channels.SMS'), kind: 'failed',
        mobile: order.delivery.mobile }));
    expect([...view.querySelectorAll('summary')].map((summary) => summary.textContent))
      .toEqual(['Delivery details', 'Payment COD · not collected', 'Customer messages', 'History']);
    expect(buttons(view)).toEqual(['Confirm order', 'Mark followed up', 'Cancel', 'Confirm order']);
  });

  it('counts repeated Out-for-delivery failures of one channel as separate open messages', async () => {
    const out = { ...failedMessage, event: 'ORDER_OUT_FOR_DELIVERY', reason: 'REFUSED', attempts: 1 };
    const { view } = await mount(order.id, detail, withMessages({ ...out, occurrence: 2 }, out));
    expect(requiredElement(view, '[data-testid="customer-messages-alert-message"]').textContent)
      .toBe(copy('alertMany', { count: 2, kind: 'failed', mobile: order.delivery.mobile }));
  });

  it('reads the messages again when the Order version changes', async () => {
    const { view, messageRequests } = await mount(order.id, server(() => Response.json(order),
      () => Response.json(confirmedBy('owner.admin'))), withMessages());
    expect(messageRequests).toHaveLength(1);
    await confirm(view);
    expect(messageRequests).toHaveLength(2);
  });

  it('keeps the Order usable and offers Try again when the messages cannot be read', async () => {
    const { view, requests, messageRequests } = await mount(order.id, detail, () => apiErrorResponse(500, 'INTERNAL_ERROR'));
    expect(requiredElement(view, 'h1').textContent).toBe(order.trackingNumber);
    expect(buttons(view)).toEqual(['Confirm order', 'Try again', 'Cancel', 'Confirm order']);
    expect(view.querySelector('.alert')).toBeNull();
    expect(view.textContent).toContain('Couldn’t load customer messages.');
    await click(button(view, 'Try again'));
    expect(messageRequests).toHaveLength(2);
    expect(requests).toEqual([{ path: detailPath, method: 'GET' }]);
  });
});
