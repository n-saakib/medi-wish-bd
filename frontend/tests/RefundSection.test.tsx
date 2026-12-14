// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatDateTime } from '../src/lib/dateTime';
import { StaffOrderDetail } from '../src/staffOrders/StaffOrderDetail';
import {
  adminUser, apiErrorResponse, deferred, refundFields, restoredStaff, staffOrderBody, type StaffCollectionBody, type StaffRefundBody,
} from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

const params = vi.hoisted(() => ({ orderId: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }), usePathname: () => '/staff/orders/id', useParams: () => params,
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
afterEach(unmountAll);

type Body = Omit<ReturnType<typeof staffOrderBody>, 'status'> & { guestAccess: null; status: string };
type Fields = ReturnType<typeof refundFields>;
const base = { ...staffOrderBody(9), guestAccess: null } as Body;
const event = (status: string, at: string, actor: string | null) => ({ status, at, actor, note: null as string | null, byCustomer: false });
const collection: StaffCollectionBody = { amount: '75.25', collectedAt: '2026-12-09T09:12:00Z', recordedAt: '2026-12-09T10:00:00Z',
  actor: 'mod.one', note: 'No change.', voidedAt: null, voidedBy: null, voidReason: null };
const requestedAt = '2026-12-10T10:00:00Z';
const decidedAt = '2026-12-10T11:00:00Z';
const customerId = '6d1f4c52-2a0b-4a1e-8f55-0f5a1b7c9e01';
const excessId = '0a5b9c7e-3d44-4f10-9b62-7c1d2e3f4a02';
const request = (over: Partial<StaffRefundBody> = {}): StaffRefundBody => ({ id: customerId, source: 'CUSTOMER', state: 'PENDING_REVIEW',
  requestedAmount: '75.25', customerReason: 'Box arrived damaged', requestedAt, approvedAmount: null, decisionReason: null,
  decidedBy: null, decidedAt: null, refund: null, ...over });
const excessRequest = (over: Partial<StaffRefundBody> = {}) => request({ id: excessId, source: 'COLLECTION_EXCESS',
  requestedAmount: '4.00', customerReason: null, ...over });
const approved = (over: Partial<StaffRefundBody> = {}) => request({ state: 'APPROVED', approvedAmount: '20.00',
  decisionReason: 'Damage confirmed.', decidedBy: 'mod.one', decidedAt, ...over });
const rejected = (over: Partial<StaffRefundBody> = {}) => request({ state: 'REJECTED', decisionReason: 'Seal intact.',
  decidedBy: 'mod.one', decidedAt, ...over });

/** The Delivered Order, 75.25 collected for 71.25 (4.00 excess), with the refund half `fields` over `refunds`. */
function orderWith(refunds: StaffRefundBody[], fields: Partial<Fields> = {}, version = 7): Body {
  return { ...base, version, status: 'DELIVERED',
    history: [...base.history, event('CONFIRMED', '2026-12-09T04:00:00Z', 'mod.one'), event('READY_FOR_DELIVERY', '2026-12-09T05:00:00Z', 'mod.one'),
      event('OUT_FOR_DELIVERY', '2026-12-09T05:30:00Z', 'rider.one'), event('DELIVERED', '2026-12-09T09:12:40.123456Z', 'rider.one')],
    deliveryPerson: { username: 'rider.one', eligible: true },
    assignments: [{ deliveryPerson: 'rider.one', at: '2026-12-09T05:00:00Z', actor: 'mod.one' }],
    payment: { ...base.payment, state: 'COLLECTED', payable: base.summary.total, collected: '75.25', excess: '4.00',
      collections: [collection], ...refundFields('75.25'), refunds, ...fields } };
}
/** A customer request for the whole 75.25 pending: the whole cash is owed, nothing refundable, the floor one paisa. */
const pending = (fields: Partial<Fields> = {}, entry: Partial<StaffRefundBody> = {}) =>
  orderWith([request(entry)], { openRefund: '75.25', refundable: '0.00', minApproval: '0.01', ...fields });
const pendingExcess = (fields: Partial<Fields> = {}) =>
  orderWith([excessRequest()], { openRefund: '4.00', refundable: '71.25', minApproval: '0.01', ...fields });
const approvedOrder = (decidedBy: string | null = 'mod.one', amount = '20.00', version = 8) =>
  orderWith([approved({ decidedBy, approvedAmount: amount })], { openRefund: amount, minApproval: Math.min(4, Number(amount)).toFixed(2),
    refundable: (75.25 - Number(amount)).toFixed(2) }, version);
const rejectedOrder = (decidedBy: string | null = 'mod.one', version = 8) =>
  orderWith([rejected({ decidedBy })], { minApproval: null }, version);

const detailPath = `/api/staff/orders/${base.id}`;
const reviewPath = `${detailPath}/refund/review`;
const stale = 'This order changed after you opened it. The latest version is shown.';
const wentThrough = 'Your decision went through.';
type Answer = (path: string, init: RequestInit) => Response | Promise<Response>;

async function mount(answer: Answer) {
  params.orderId = base.id;
  const requests: { path: string; method: string; body?: string }[] = [];
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restoredStaff),
    authenticatedFetch: async (path, init, read) => {
      if (path.endsWith('/customer-messages')) return read(Response.json({ items: [], totalItems: 0 }));
      requests.push({ path, method: init.method ?? 'GET', ...(init.body ? { body: String(init.body) } : {}) });
      return read(await answer(path, init));
    },
  });
  const view = await renderWithSession(createElement(StaffOrderDetail), source);
  await settle();
  return { view, requests };
}

/** The first detail read answers `first`, later ones `reloaded()`; every review answers `command()`. */
function server(first: Body, command: () => Response | Promise<Response>, reloaded: () => Body = () => first): Answer {
  let reads = 0;
  return (path) => path === detailPath ? Response.json(++reads === 1 ? first : reloaded()) : command();
}
const reviews = (requests: { path: string; method: string; body?: string }[]) => requests.filter((sent) => sent.path === reviewPath);
const none = () => Response.json({});
const lost = () => Promise.reject(new TypeError('network'));

const section = (view: HTMLElement) => [...view.querySelectorAll<HTMLElement>('section')]
  .find((candidate) => candidate.querySelector('h3')?.textContent === 'Refund') as HTMLElement;
const button = (container: ParentNode, name: string) =>
  [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === name) as HTMLButtonElement;
const pageButtons = (view: HTMLElement) => [...view.querySelectorAll('button')].filter((candidate) => !candidate.closest('dialog'))
  .map((candidate) => candidate.textContent);
const click = async (target: HTMLElement) => { await act(async () => { target.focus(); target.click(); }); await settle(); };
const openDialog = (view: HTMLElement) => view.querySelector<HTMLDialogElement>('dialog[open]');
const field = (dialog: HTMLElement, label: string) => {
  const named = [...dialog.querySelectorAll('label')].find((candidate) => candidate.textContent === label);
  return named ? requiredElement<HTMLInputElement & HTMLTextAreaElement>(dialog, `#${named.htmlFor}`) : undefined;
};
const amountField = (dialog: HTMLElement) => field(dialog, 'Amount (৳)') as HTMLInputElement;
const reasonField = (dialog: HTMLElement) => field(dialog, 'Reason') as HTMLTextAreaElement;
async function type(target: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const alerts = (container: ParentNode) => [...container.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent);
const hints = (dialog: HTMLElement) => [...dialog.querySelectorAll('.hint')].map((hint) => hint.textContent);
const openReview = async (view: HTMLElement) => {
  await click(button(section(view), 'Review refund'));
  return requiredElement<HTMLDialogElement>(view, 'dialog[open]');
};
const choose = (dialog: HTMLElement, label: string) =>
  click([...dialog.querySelectorAll('label.choice')].find((choice) => choice.textContent === label)!.querySelector('input') as HTMLInputElement);
const primary = (dialog: HTMLElement) => requiredElement<HTMLButtonElement>(dialog, 'button.btn-primary');
const approveHints = ['Staff only.', 'An approval is final and blocks voiding this cash.'];

describe('Refund section (Ticket 35 U-F4)', () => {
  it('is absent when nothing is collected and no request exists, and shows the totals once cash is collected', async () => {
    const uncollected = await mount(server({ ...base, version: 6, status: 'DELIVERED' }, none));
    expect(section(uncollected.view)).toBeUndefined();
    expect(uncollected.view.textContent).not.toContain('Refundable now');
    await unmountAll();
    const { view } = await mount(server(orderWith([]), none));
    expect(requiredElement(section(view), 'h3').textContent).toBe('Refund');
    expect(requiredElement(section(view), '.totals').textContent).toBe('Completed refunds৳0.00Open refund৳0.00Refundable now৳75.25');
    expect(section(view).querySelector('.chip')).toBeNull();
    expect(pageButtons(view)).not.toContain('Review refund');
  });

  it('shows a request that outlived a void, with no collection, beside the one primary Record cash collected', async () => {
    const outlived = orderWith([request()], { openRefund: '0.00', refundable: '0.00', minApproval: '0.01' });
    const detail = { ...outlived, payment: { ...outlived.payment, state: 'NOT_COLLECTED', collected: '0.00', excess: '0.00',
      collections: [{ ...collection, voidedAt: '2026-12-10T12:00:00Z', voidedBy: 'admin.a', voidReason: 'Mistake.' }] } } as Body;
    const { view } = await mount(server(detail, none));
    expect(requiredElement(section(view), '.chip').textContent).toBe('To review');
    expect(button(view, 'Review refund').className).toBe('btn btn-secondary');
    expect([...view.querySelectorAll('.btn-primary')].filter((candidate) => !candidate.closest('dialog'))
      .map((candidate) => candidate.textContent)).toEqual(['Record cash collected']);
    const dialog = await openReview(view);
    const [approve, reject] = [...dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect([approve.disabled, reject.disabled]).toEqual([true, false]);
    const hint = 'No collected cash is left to refund, so this request can only be rejected.';
    expect(hints(dialog)).toEqual([hint]);
    expect(dialog.querySelector(`#${CSS.escape(approve.getAttribute('aria-describedby') ?? '')}`)?.textContent).toBe(hint);
    await choose(dialog, 'Reject');
    expect(primary(dialog).textContent).toBe('Reject request');
  });

  it('shows the pending customer request with one primary Review refund', async () => {
    const { view } = await mount(server(pending(), none));
    const chip = requiredElement(section(view), '.chip');
    expect([chip.textContent, chip.className]).toEqual(['To review', 'chip chip-warn']);
    const lines = [...section(view).querySelectorAll('p')].map((line) => line.textContent);
    expect(lines).toContain(`Requested ৳75.25 · ${formatDateTime(requestedAt)}`);
    expect(lines).toContain('Box arrived damaged');
    expect(requiredElement(section(view), 'strong').textContent).toBe('Customer request');
    expect(requiredElement(section(view), '.totals').textContent).toBe('Completed refunds৳0.00Open refund৳75.25Refundable now৳0.00');
    expect(button(view, 'Review refund').className).toBe('btn btn-primary');
    expect(view.querySelectorAll('.btn-primary')).toHaveLength(1);
  });

  it('makes Review refund secondary while the header shows a primary action', async () => {
    const { view } = await mount(server({ ...pending(), status: 'CONFIRMED' }, none));
    expect(button(view, 'Review refund').className).toBe('btn btn-secondary');
  });

  it('shows the latest decision and the earlier requests behind one disclosure with the short source words', async () => {
    const entries = [excessRequest({ state: 'WITHDRAWN', decidedBy: 'admin.a', decidedAt }),
      rejected({ id: '9c9c9c9c-3d44-4f10-9b62-7c1d2e3f4a09' }), approved()];
    const { view } = await mount(server(orderWith(entries, { openRefund: '20.00', refundable: '55.25', minApproval: '4.00' }), none));
    const chip = requiredElement(section(view), '.chip');
    expect([chip.textContent, chip.className]).toEqual(['Approved', 'chip chip-info']);
    expect(section(view).textContent).toContain(`Approved ৳20.00 by mod.one · ${formatDateTime(decidedAt)}`);
    expect(section(view).textContent).toContain('Damage confirmed.');
    const earlier = requiredElement<HTMLDetailsElement>(section(view), 'details');
    expect(earlier.open).toBe(false);
    expect(requiredElement(earlier, 'summary').textContent).toBe('Earlier requests (2)');
    expect([...earlier.querySelectorAll('li')].map((item) => item.firstChild?.textContent)).toEqual([
      `Withdrawn · Excess · ৳4.00 · ${formatDateTime(requestedAt)}`, `Rejected · Customer · ৳75.25 · ${formatDateTime(requestedAt)}`]);
    const time = formatDateTime(decidedAt);
    expect([...earlier.querySelectorAll('li')].map((item) => [...item.querySelectorAll('p')].map((line) => line.textContent)))
      .toEqual([[`Withdrawn by admin.a · ${time}`], ['Box arrived damaged', `Rejected by mod.one · ${time}`, 'Seal intact.']]);
    expect(section(view).querySelectorAll('.chip')).toHaveLength(1);
    expect(pageButtons(view)).not.toContain('Review refund');
  });

  it('names a deleted decider as plain Staff', async () => {
    const { view } = await mount(server(rejectedOrder(null, 7), none));
    expect(section(view).textContent).toContain(`Rejected by Staff · ${formatDateTime(decidedAt)}`);
  });

  it('tells the Order\'s own customer another staff member must decide, and offers nothing', async () => {
    const { view } = await mount(server(pending({ ownOrder: true }), none));
    expect(section(view).textContent).toContain('Another staff member must handle refunds on your own order.');
    expect(pageButtons(view)).not.toContain('Review refund');
    await unmountAll();
    const decided = await mount(server({ ...rejectedOrder('mod.one', 7), payment: { ...rejectedOrder().payment, ownOrder: true } }, none));
    expect(section(decided.view).textContent).not.toContain('Another staff member');
  });
});

describe('Review refund dialog (Ticket 35 U-F4)', () => {
  it('opens with nothing chosen, no Amount, no Reason and a disabled Approve primary', async () => {
    const { view } = await mount(server(pending(), none));
    const dialog = await openReview(view);
    expect(requiredElement(dialog, 'h2').textContent).toBe('Review refund request');
    expect(dialog.textContent).toContain('Requested ৳75.25');
    expect([...dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]')].map((radio) => [radio.value, radio.checked]))
      .toEqual([['APPROVE', false], ['REJECT', false]]);
    expect(field(dialog, 'Amount (৳)')).toBeUndefined();
    expect(field(dialog, 'Reason')).toBeUndefined();
    expect([...dialog.querySelectorAll('button')].map((item) => item.textContent)).toEqual(['Close', 'Approve']);
    expect(primary(dialog).disabled).toBe(true);
    expect(dialog.querySelectorAll('.btn-primary')).toHaveLength(1);
  });

  it('shows an empty Amount for a customer request, with the cap hint, and enables Approve only for a valid amount', async () => {
    const { view } = await mount(server(pending(), none));
    const dialog = await openReview(view);
    await choose(dialog, 'Approve');
    expect([amountField(dialog).value, amountField(dialog).getAttribute('inputmode')]).toEqual(['', 'decimal']);
    expect(hints(dialog)).toEqual(['Up to ৳75.25', 'Includes ৳4.00 excess cash', ...approveHints]);
    expect(primary(dialog).disabled).toBe(true);
    expect(primary(dialog).textContent).toBe('Approve');
    await type(amountField(dialog), '20');
    expect(primary(dialog).disabled).toBe(false);
    expect(primary(dialog).textContent).toBe('Approve ৳20.00');
    await type(amountField(dialog), '75.26');
    expect(primary(dialog).disabled).toBe(true);
    expect(dialog.querySelector('.field-error')?.textContent).toBe('Enter no more than ৳75.25.');
    await type(amountField(dialog), 'abc');
    expect(dialog.querySelector('.field-error')?.textContent).toBe('Enter an amount such as 316 or 316.50.');
    await type(amountField(dialog), '0');
    expect(primary(dialog).disabled).toBe(true);
    expect(alerts(dialog)).toEqual([]);
  });

  it('prefills the requested amount for an excess request and enables Approve at once', async () => {
    const { view } = await mount(server(pendingExcess(), none));
    const dialog = await openReview(view);
    expect(dialog.textContent).toContain('Requested ৳4.00');
    await choose(dialog, 'Approve');
    expect(amountField(dialog).value).toBe('4.00');
    expect(primary(dialog).disabled).toBe(false);
    expect(primary(dialog).textContent).toBe('Approve ৳4.00');
    expect(hints(dialog)).toEqual(['Up to ৳75.25', ...approveHints]);
  });

  it('holds the approval at minApproval: the floor hint, a disabled primary below it and the reject hint', async () => {
    const { view } = await mount(server(pending({ minApproval: '4.00' }), none));
    const dialog = await openReview(view);
    await choose(dialog, 'Approve');
    expect(hints(dialog).slice(0, 2)).toEqual(['Up to ৳75.25', 'At least ৳4.00, the excess cash']);
    await type(amountField(dialog), '3.99');
    expect(primary(dialog).disabled).toBe(true);
    expect(dialog.querySelector('.field-error')?.textContent).toBe('Enter at least ৳4.00.');
    await type(amountField(dialog), '4');
    expect(primary(dialog).disabled).toBe(false);
    await choose(dialog, 'Reject');
    expect(hints(dialog)).toEqual(['The customer will see this reason.', 'Rejecting opens a separate request for the ৳4.00 excess cash.']);
  });

  it('shows the includes-excess hint for a customer request over cash with excess, and no reject hint at one paisa', async () => {
    const { view } = await mount(server(pending(), none));
    const dialog = await openReview(view);
    await choose(dialog, 'Approve');
    expect(hints(dialog)).toEqual(['Up to ৳75.25', 'Includes ৳4.00 excess cash', ...approveHints]);
    await choose(dialog, 'Reject');
    expect(hints(dialog)).toEqual(['The customer will see this reason.']);
    expect(field(dialog, 'Amount (৳)')).toBeUndefined();
    expect(primary(dialog).textContent).toBe('Reject request');
    expect(primary(dialog).disabled).toBe(false);
  });

  it('requires a reason for both outcomes with a focused alert, and sends nothing', async () => {
    const { view, requests } = await mount(server(pending(), none));
    const dialog = await openReview(view);
    await choose(dialog, 'Reject');
    await click(primary(dialog));
    expect(alerts(dialog)).toEqual(['Write a reason.']);
    expect(document.activeElement).toBe(reasonField(dialog));
    await choose(dialog, 'Approve');
    await type(amountField(dialog), '20');
    await click(primary(dialog));
    expect(alerts(dialog)).toEqual(['Write a reason.']);
    expect(reviews(requests)).toEqual([]);
  });

  it('closes on Close and Escape without sending anything and returns focus to Review refund', async () => {
    const { view, requests } = await mount(server(pending(), none));
    let dialog = await openReview(view);
    await click(button(dialog, 'Close'));
    expect(openDialog(view)).toBeNull();
    expect(document.activeElement).toBe(button(view, 'Review refund'));
    dialog = await openReview(view);
    await act(async () => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); });
    await settle();
    expect(openDialog(view)).toBeNull();
    expect(reviews(requests)).toEqual([]);
  });

  it('approves with exactly the four keys, announces it politely and shows the decision', async () => {
    const { view, requests } = await mount(server(pending(), () => Response.json(approvedOrder(adminUser.username))));
    const dialog = await openReview(view);
    await choose(dialog, 'Approve');
    await type(amountField(dialog), '20');
    await type(reasonField(dialog), '  Damage confirmed.  ');
    await click(primary(dialog));
    expect(reviews(requests)).toEqual([{ path: reviewPath, method: 'POST',
      body: '{"version":7,"outcome":"APPROVE","amount":"20.00","reason":"Damage confirmed."}' }]);
    expect(openDialog(view)).toBeNull();
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Refund approved.');
    expect(requiredElement(section(view), '.chip').textContent).toBe('Approved');
    expect(pageButtons(view)).not.toContain('Review refund');
  });

  it('rejects with the three keys and no amount', async () => {
    const { view, requests } = await mount(server(pending(), () => Response.json(rejectedOrder(adminUser.username))));
    const dialog = await openReview(view);
    await choose(dialog, 'Reject');
    await type(reasonField(dialog), 'Seal intact.');
    await click(primary(dialog));
    expect(reviews(requests)[0].body).toBe('{"version":7,"outcome":"REJECT","reason":"Seal intact."}');
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Refund request rejected.');
    expect(requiredElement(section(view), '.chip').textContent).toBe('Rejected');
  });

  it('is inert while a decision is in flight and sends one request', async () => {
    const hold = deferred<Response>();
    const { view, requests } = await mount(server(pending(), () => hold.promise));
    const dialog = await openReview(view);
    await choose(dialog, 'Reject');
    await type(reasonField(dialog), 'Seal intact.');
    await click(primary(dialog));
    expect(primary(dialog).disabled).toBe(true);
    expect(button(dialog, 'Close').disabled).toBe(true);
    await act(async () => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(openDialog(view)).toBe(dialog);
    expect(reviews(requests)).toHaveLength(1);
    hold.resolve(Response.json(rejectedOrder(adminUser.username)));
    await settle();
    expect(openDialog(view)).toBeNull();
  });

  it('closes on a 409 with the stale notice and on a 404 with the not-found view', async () => {
    const { view } = await mount(server(pending(), () => apiErrorResponse(409, 'STALE_UPDATE'), () => approvedOrder()));
    const dialog = await openReview(view);
    await choose(dialog, 'Reject');
    await type(reasonField(dialog), 'Seal intact.');
    await click(primary(dialog));
    expect(openDialog(view)).toBeNull();
    expect(requiredElement(view, '[role="alert"]').textContent).toBe(stale);
    expect(requiredElement(section(view), '.chip').textContent).toBe('Approved');
    await unmountAll();
    const gone = await mount(server(pending(), () => apiErrorResponse(404, 'NOT_FOUND')));
    const second = await openReview(gone.view);
    await choose(second, 'Reject');
    await type(reasonField(second), 'Seal intact.');
    await click(primary(second));
    expect(requiredElement(gone.view, 'h1').textContent).toBe('Order not found');
  });

  it.each([
    [400, 'INVALID_REQUEST', 'Check the amount and reason and try again.'],
    [403, 'ACCESS_DENIED', null],
  ])('keeps the dialog and its inputs after a %i', async (status, code, copy) => {
    const { view, requests } = await mount(server(pending(), () => apiErrorResponse(status, code)));
    const dialog = await openReview(view);
    await choose(dialog, 'Approve');
    await type(amountField(dialog), '20');
    await type(reasonField(dialog), 'Damage confirmed.');
    await click(primary(dialog));
    expect(openDialog(view)).toBe(dialog);
    expect(alerts(dialog)).toHaveLength(1);
    if (copy) expect(alerts(dialog)).toEqual([copy]);
    expect(amountField(dialog).value).toBe('20');
    expect(reasonField(dialog).value).toBe('Damage confirmed.');
    expect(primary(dialog).disabled).toBe(false);
    expect(document.activeElement).toBe(amountField(dialog));
    expect(requests.map((sent) => sent.method)).toEqual(['GET', 'POST']);
  });

  it('keeps the dialog when the lost answer\'s reload shows the same version', async () => {
    const { view, requests } = await mount(server(pending(), lost, () => pending()));
    const dialog = await openReview(view);
    await choose(dialog, 'Reject');
    await type(reasonField(dialog), 'Seal intact.');
    await click(primary(dialog));
    expect(openDialog(view)).toBe(dialog);
    expect(alerts(dialog)).toEqual(['The request could not be completed.']);
    expect(requests.map((sent) => sent.method)).toEqual(['GET', 'POST', 'GET']);
    expect(primary(dialog).disabled).toBe(false);
  });

  it('after a lost rejection says it went through only for this user\'s rejection of that request (A9)', async () => {
    const withdrawn = orderWith([excessRequest({ state: 'WITHDRAWN', decidedBy: adminUser.username, decidedAt })],
      { minApproval: null }, 8);
    const cases: [string, () => Body, string][] = [
      ['same user, same outcome', () => rejectedOrder(adminUser.username), wentThrough],
      ['same user, another outcome', () => approvedOrder(adminUser.username, '75.25'), stale],
      ['another user', () => rejectedOrder('mod.one'), stale],
      ['a deleted user', () => rejectedOrder(null), stale],
      ['a withdrawn request', () => withdrawn, stale],
      ['the entry gone', () => orderWith([], { minApproval: null }, 8), stale],
    ];
    for (const [what, reloaded, copy] of cases) {
      const { view } = await mount(server(pending(), lost, reloaded));
      const dialog = await openReview(view);
      await choose(dialog, 'Reject');
      await type(reasonField(dialog), 'Seal intact.');
      await click(primary(dialog));
      expect(openDialog(view), what).toBeNull();
      expect(requiredElement(view, '[role="alert"]').textContent, what).toBe(copy);
      await unmountAll();
    }
  });

  it('after a lost approval needs the same amount too', async () => {
    for (const [amount, copy] of [['20.00', wentThrough], ['20.01', stale]] as const) {
      const { view } = await mount(server(pending(), lost, () => approvedOrder(adminUser.username, amount)));
      const dialog = await openReview(view);
      await choose(dialog, 'Approve');
      await type(amountField(dialog), '20');
      await type(reasonField(dialog), 'Damage confirmed.');
      await click(primary(dialog));
      expect(requiredElement(view, '[role="alert"]').textContent).toBe(copy);
      await unmountAll();
    }
  });

  it('reads a 503 as uncertain and a 403 as certain', async () => {
    const { view, requests } = await mount(server(pending(), () => apiErrorResponse(503, 'SERVICE_UNAVAILABLE'),
      () => rejectedOrder(adminUser.username)));
    const dialog = await openReview(view);
    await choose(dialog, 'Reject');
    await type(reasonField(dialog), 'Seal intact.');
    await click(primary(dialog));
    expect(requests.map((sent) => sent.method)).toEqual(['GET', 'POST', 'GET']);
    expect(requiredElement(view, '[role="alert"]').textContent).toBe(wentThrough);
  });
});

describe('Record refund sent (Ticket 36 U-F4)', () => {
  const recordPath = `${detailPath}/refund/record`;
  const recordedAt = '2026-12-14T05:00:00Z';
  const today = '2026-12-14';
  const wentThroughRecord = 'Your refund record went through.';
  const evidence = (over: Partial<NonNullable<StaffRefundBody['refund']>> = {}) => ({ amount: '20.00', refundedOn: '2026-12-13',
    reference: 'Cash receipt 0142', note: null as string | null, recordedBy: adminUser.username as string | null, recordedAt, ...over });
  const completed = (over: Partial<StaffRefundBody> = {}, refund: Partial<NonNullable<StaffRefundBody['refund']>> = {}) =>
    approved({ state: 'COMPLETED', approvedAmount: '20.00', refund: evidence(refund), ...over });
  const completedOrder = (refund: Partial<NonNullable<StaffRefundBody['refund']>> = {}, version = 9) => {
    const amount = refund.amount ?? '20.00';
    return orderWith([completed({ approvedAmount: refund.amount ? '20.00' : amount }, refund)],
      { refunded: amount, openRefund: '0.00', refundable: (75.25 - Number(amount)).toFixed(2), minApproval: null }, version);
  };
  const records = (requests: { path: string; method: string; body?: string }[]) => requests.filter((sent) => sent.path === recordPath);
  const openRecord = async (view: HTMLElement) => {
    await click(button(section(view), 'Record refund sent'));
    return requiredElement<HTMLDialogElement>(view, 'dialog[open]');
  };
  const dateField = (dialog: HTMLElement) => field(dialog, 'Date the money was handed back') as HTMLInputElement;
  const referenceField = (dialog: HTMLElement) => field(dialog, 'Reference') as HTMLInputElement;
  const noteField = (dialog: HTMLElement) => (field(dialog, 'Note (optional)') ?? field(dialog, 'Note (required)')) as HTMLTextAreaElement;
  const finalLine = 'A refund record is final. Check the amount, date and reference before saving.';
  // The dialog reads Dhaka today from the clock, which is 14 Dec 2026 11:00 in Dhaka.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-14T05:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });

  it('offers one Record refund sent for an approved request, primary unless the header shows a primary action', async () => {
    const { view } = await mount(server(approvedOrder(), none));
    expect([button(section(view), 'Record refund sent').className, pageButtons(view).includes('Review refund')]).toEqual(['btn btn-primary', false]);
    expect(requiredElement(section(view), '.chip').textContent).toBe('Approved');
    await unmountAll();
    const header = await mount(server({ ...approvedOrder(), status: 'CONFIRMED' }, none));
    expect(button(section(header.view), 'Record refund sent').className).toBe('btn btn-secondary');
    await unmountAll();
    const pendingOnly = await mount(server(pending(), none));
    expect(pageButtons(pendingOnly.view)).not.toContain('Record refund sent');
  });

  it('tells the Order\'s own customer another staff member must handle it, and offers nothing', async () => {
    const own = approvedOrder();
    const { view } = await mount(server({ ...own, payment: { ...own.payment, ownOrder: true } }, none));
    expect(section(view).textContent).toContain('Another staff member must handle refunds on your own order.');
    expect(pageButtons(view)).not.toContain('Record refund sent');
  });

  it('opens with the approval as the amount, today as the date, the date limits, the hints and a disabled primary', async () => {
    const { view } = await mount(server(approvedOrder('mod.one', '20.00', 8), none));
    const dialog = await openRecord(view);
    expect(requiredElement(dialog, 'h2').textContent).toBe('Record refund sent');
    expect(dialog.textContent).toContain(`Approved ৳20.00 by mod.one · ${formatDateTime(decidedAt)}`);
    expect([amountField(dialog).value, dateField(dialog).value, dateField(dialog).min, dateField(dialog).max, dateField(dialog).type])
      .toEqual(['20.00', today, '2026-12-09', today, 'date']);
    // No maxLength on the reference: an overlong paste shows the alert instead of being cut silently.
    expect([referenceField(dialog).value, referenceField(dialog).hasAttribute('maxlength'), noteField(dialog).value]).toEqual(['', false, '']);
    expect(hints(dialog)).toEqual(['Up to ৳20.00', 'At least ৳4.00, the excess cash',
      'Receipt or voucher number, or who handed the cash back. Staff only.', 'Staff only.', finalLine]);
    expect(field(dialog, 'Note (optional)')).toBeDefined();
    expect(primary(dialog).textContent).toBe('Record ৳20.00 sent');
    expect(primary(dialog).disabled).toBe(true);
    expect(alerts(dialog)).toEqual([]);
    expect(dialog.querySelectorAll('.btn-primary')).toHaveLength(1);
    expect([...dialog.querySelectorAll('button')].map((item) => item.textContent)).toEqual(['Close', 'Record ৳20.00 sent']);
    await type(referenceField(dialog), 'Cash receipt 0142');
    expect(primary(dialog).disabled).toBe(false);
  });

  it('says to record the full amount when the floor equals the approval', async () => {
    const { view } = await mount(server(approvedOrder('mod.one', '4.00', 8), none));
    expect(hints(await openRecord(view)).slice(0, 2)).toEqual(['Up to ৳4.00', 'Record the full ৳4.00']);
  });

  it('requires a note below the approval, names what closes, and keeps the primary label to the amount', async () => {
    const { view } = await mount(server(approvedOrder(), none));
    const dialog = await openRecord(view);
    await type(referenceField(dialog), 'R-1');
    await type(amountField(dialog), '10');
    expect(field(dialog, 'Note (required)')).toBeDefined();
    expect(field(dialog, 'Note (optional)')).toBeUndefined();
    expect(hints(dialog)).toContain('The remaining ৳10.00 of this approval will close. The customer can ask again.');
    expect(hints(dialog)).toContain('Say why the rest closes. Staff only.');
    expect(noteField(dialog).getAttribute('aria-describedby')?.split(' ').map((hint) => dialog.querySelector(`[id="${hint}"]`)?.textContent))
      .toEqual(['The remaining ৳10.00 of this approval will close. The customer can ask again.', 'Say why the rest closes. Staff only.']);
    // The rest-closes line reads before the hint that refers to it.
    expect(hints(dialog).indexOf('The remaining ৳10.00 of this approval will close. The customer can ask again.'))
      .toBeLessThan(hints(dialog).indexOf('Say why the rest closes. Staff only.'));
    expect(primary(dialog).textContent).toBe('Record ৳10.00 sent');
    expect(primary(dialog).disabled).toBe(true);
    expect(alerts(dialog)).toEqual([]);
    await type(noteField(dialog), '   ');
    expect(primary(dialog).disabled).toBe(true);
    await type(noteField(dialog), 'Customer kept the rest.');
    expect(primary(dialog).disabled).toBe(false);
    await type(amountField(dialog), '20');
    expect(field(dialog, 'Note (optional)')).toBeDefined();
    expect(dialog.textContent).not.toContain('will close');
  });

  it('judges the amount with a linked alert and a plain label, and leaves the floor and the cap to the primary', async () => {
    const { view } = await mount(server(approvedOrder(), none));
    const dialog = await openRecord(view);
    await type(referenceField(dialog), 'R-1');
    for (const [typed, message] of [['20.01', 'Enter no more than ৳20.00.'], ['3.99', 'Enter at least ৳4.00.'],
      ['abc', 'Enter an amount such as 316 or 316.50.']] as const) {
      await type(amountField(dialog), typed);
      expect(alerts(dialog)).toEqual([message]);
      const alert = requiredElement(dialog, '[role="alert"]');
      expect([amountField(dialog).getAttribute('aria-invalid'), amountField(dialog).getAttribute('aria-describedby')?.split(' ').includes(alert.id)])
        .toEqual(['true', true]);
      expect(primary(dialog).textContent).toBe('Record');
      expect(primary(dialog).disabled).toBe(true);
    }
    await type(amountField(dialog), '4');
    expect(alerts(dialog)).toEqual([]);
  });

  it('limits the date to the collection day through today, with a linked alert and a disabled primary outside them', async () => {
    const { view } = await mount(server(approvedOrder(), none));
    const dialog = await openRecord(view);
    await type(referenceField(dialog), 'R-1');
    for (const date of ['2026-12-08', '2026-12-15', '', '2026-02-30']) {
      await type(dateField(dialog), date);
      expect(alerts(dialog), date).toEqual(['Choose a date between 9 Dec 2026 and 14 Dec 2026.']);
      expect(dateField(dialog).getAttribute('aria-invalid')).toBe('true');
      expect(dateField(dialog).getAttribute('aria-describedby')).toBe(requiredElement(dialog, '[role="alert"]').id);
      expect(primary(dialog).disabled, date).toBe(true);
    }
    for (const date of ['2026-12-09', '2026-12-14']) {
      await type(dateField(dialog), date);
      expect([alerts(dialog), primary(dialog).disabled], date).toEqual([[], false]);
    }
  });

  it('reads today and the collection day on the Asia/Dhaka calendar, where they differ from UTC', async () => {
    vi.setSystemTime(new Date('2026-12-14T18:30:00Z'));
    const order = approvedOrder();
    const lateCollection = { ...collection, collectedAt: '2026-12-08T18:30:00Z' };
    const { view } = await mount(server({ ...order, payment: { ...order.payment, collections: [lateCollection] } }, none));
    const dialog = await openRecord(view);
    expect([dateField(dialog).value, dateField(dialog).min, dateField(dialog).max]).toEqual(['2026-12-15', '2026-12-09', '2026-12-15']);
  });

  it('keeps the collection day recordable when the browser clock is behind it', async () => {
    vi.setSystemTime(new Date('2026-12-08T10:00:00Z'));
    const { view } = await mount(server(approvedOrder(), none));
    const dialog = await openRecord(view);
    expect([dateField(dialog).value, dateField(dialog).min, dateField(dialog).max]).toEqual(['2026-12-09', '2026-12-09', '2026-12-09']);
    await type(referenceField(dialog), 'R-1');
    expect([alerts(dialog), primary(dialog).disabled]).toEqual([[], false]);
    // A single allowed day is named once, not as a range from that day to itself.
    await type(dateField(dialog), '');
    expect(alerts(dialog)).toEqual(['The date must be 9 Dec 2026.']);
  });

  it('judges the reference after stripping: required without an alert, then too long and special characters with one', async () => {
    const { view } = await mount(server(approvedOrder(), none));
    const dialog = await openRecord(view);
    await type(referenceField(dialog), '   ');
    expect([alerts(dialog), primary(dialog).disabled]).toEqual([[], true]);
    await type(referenceField(dialog), ` ${'r'.repeat(100)} `);
    expect([alerts(dialog), primary(dialog).disabled]).toEqual([[], false]);
    await type(referenceField(dialog), 'r'.repeat(101));
    expect(alerts(dialog)).toEqual(['Shorten the reference to 100 characters or fewer.']);
    expect(referenceField(dialog).getAttribute('aria-invalid')).toBe('true');
    expect(primary(dialog).disabled).toBe(true);
    await type(referenceField(dialog), 'a\tb');
    expect(alerts(dialog)).toEqual(['Remove tabs and other special characters from the reference.']);
    await type(referenceField(dialog), 'a\u0085b');
    expect(alerts(dialog)).toEqual(['Remove tabs and other special characters from the reference.']);
    await type(referenceField(dialog), 'Cash receipt 0142');
    expect(alerts(dialog)).toEqual([]);
  });

  it('judges a note of 501 units or with a special character with an alert', async () => {
    const { view } = await mount(server(approvedOrder(), none));
    const dialog = await openRecord(view);
    await type(referenceField(dialog), 'R-1');
    await type(noteField(dialog), 'n'.repeat(501));
    expect(alerts(dialog)).toEqual(['Shorten the note to 500 characters or fewer.']);
    expect(primary(dialog).disabled).toBe(true);
    await type(noteField(dialog), 'a\tb');
    expect(alerts(dialog)).toEqual(['Remove tabs and other special characters from the note.']);
    await type(noteField(dialog), 'n'.repeat(500));
    expect([alerts(dialog), primary(dialog).disabled]).toEqual([[], false]);
  });

  it('records exactly the five keys, announces it politely, shows the evidence and removes the button', async () => {
    const { view, requests } = await mount(server(approvedOrder('mod.one', '20.00', 8), () => Response.json(completedOrder())));
    const dialog = await openRecord(view);
    await type(referenceField(dialog), '  Cash receipt 0142  ');
    await type(dateField(dialog), '2026-12-13');
    await click(primary(dialog));
    expect(records(requests)).toEqual([{ path: recordPath, method: 'POST',
      body: '{"version":8,"amount":"20.00","refundedOn":"2026-12-13","reference":"Cash receipt 0142","note":null}' }]);
    expect(openDialog(view)).toBeNull();
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Refund recorded.');
    const chip = requiredElement(section(view), '.chip');
    expect([chip.textContent, chip.className]).toEqual(['Refunded', 'chip chip-success']);
    const lines = [...section(view).querySelectorAll('p')].map((line) => line.textContent);
    expect(lines).toContain(`Refunded ৳20.00 on 13 Dec 2026 by ${adminUser.username} · Ref: Cash receipt 0142`);
    expect(lines).toContain(`Approved ৳20.00 by mod.one · ${formatDateTime(decidedAt)}`);
    expect(requiredElement(section(view), '.totals').textContent).toBe('Completed refunds৳20.00Open refund৳0.00Refundable now৳55.25');
    expect(pageButtons(view)).not.toContain('Record refund sent');
  });

  it('sends the typed amount and note below the approval, and shows the note under the evidence', async () => {
    const answer = completedOrder({ amount: '10.00', note: 'Customer kept the rest.' });
    const { view, requests } = await mount(server(approvedOrder('mod.one', '20.00', 8), () => Response.json(answer)));
    const dialog = await openRecord(view);
    await type(amountField(dialog), '10.0');
    await type(referenceField(dialog), 'R-1');
    await type(noteField(dialog), ' Customer kept the rest. ');
    await click(primary(dialog));
    expect(records(requests)[0].body)
      .toBe(`{"version":8,"amount":"10.00","refundedOn":"${today}","reference":"R-1","note":"Customer kept the rest."}`);
    const lines = [...section(view).querySelectorAll('p')].map((line) => line.textContent);
    expect(lines).toContain(`Refunded ৳10.00 on 13 Dec 2026 by ${adminUser.username} · Ref: Cash receipt 0142`);
    expect(lines).toContain('Customer kept the rest.');
  });

  it('does not save on Enter in a text or date field of a valid form; Enter on the primary is left to the button', async () => {
    const { view, requests } = await mount(server(approvedOrder('mod.one', '20.00', 8), () => Response.json(completedOrder())));
    const dialog = await openRecord(view);
    await type(referenceField(dialog), 'Cash receipt 0142');
    expect(primary(dialog).disabled).toBe(false);
    const enter = (target: HTMLElement) => {
      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      act(() => { target.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    expect([enter(amountField(dialog)), enter(dateField(dialog)), enter(referenceField(dialog)), enter(noteField(dialog)), enter(primary(dialog))])
      .toEqual([true, true, true, false, false]);
    await settle();
    expect([records(requests), openDialog(view)]).toEqual([[], dialog]);
  });

  it('wraps a long reference without spaces in the evidence line', async () => {
    const reference = 'r'.repeat(100);
    const { view } = await mount(server(completedOrder({ reference }), none));
    const line = [...section(view).querySelectorAll('p')].find((item) => item.textContent?.endsWith(`Ref: ${reference}`));
    expect(line?.classList.contains('review-reason')).toBe(true);
  });

  it('sends one request for a double press and stays inert while it is in flight', async () => {
    const answer = deferred<Response>();
    const { view, requests } = await mount(server(approvedOrder('mod.one', '20.00', 8), () => answer.promise));
    const dialog = await openRecord(view);
    await type(referenceField(dialog), 'R-1');
    await click(primary(dialog));
    await click(primary(dialog));
    expect(records(requests)).toHaveLength(1);
    expect([primary(dialog).disabled, amountField(dialog).disabled, referenceField(dialog).disabled, button(dialog, 'Close').disabled])
      .toEqual([true, true, true, true]);
    await act(async () => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(openDialog(view)).toBe(dialog);
    answer.resolve(Response.json(completedOrder()));
    await settle();
    expect(openDialog(view)).toBeNull();
  });

  it('closes on Close and Escape without sending anything and returns focus to Record refund sent', async () => {
    const { view, requests } = await mount(server(approvedOrder(), none));
    let dialog = await openRecord(view);
    await click(button(dialog, 'Close'));
    expect(openDialog(view)).toBeNull();
    expect(document.activeElement).toBe(button(section(view), 'Record refund sent'));
    dialog = await openRecord(view);
    await act(async () => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); });
    await settle();
    expect(openDialog(view)).toBeNull();
    expect(document.activeElement).toBe(button(section(view), 'Record refund sent'));
    expect(records(requests)).toEqual([]);
  });

  it('keeps the dialog and its inputs after a 400 with the general message, and after a 403', async () => {
    for (const [status, code] of [[400, 'INVALID_REQUEST'], [403, 'ACCESS_DENIED']] as const) {
      const { view, requests } = await mount(server(approvedOrder(), () => apiErrorResponse(status, code)));
      const dialog = await openRecord(view);
      await type(referenceField(dialog), 'R-1');
      await click(primary(dialog));
      expect(openDialog(view), String(status)).toBe(dialog);
      expect(alerts(dialog)).toHaveLength(1);
      if (status === 400) expect(alerts(dialog)).toEqual(["This record wasn't saved. Check the date first, then the amount, reference and note, and try again."]);
      expect(referenceField(dialog).value).toBe('R-1');
      expect(primary(dialog).disabled).toBe(false);
      expect(requests.map((sent) => sent.method)).toEqual(['GET', 'POST']);
      await unmountAll();
    }
  });

  it('closes on a 409 with the stale notice and on a 404 with the not-found view', async () => {
    const { view } = await mount(server(approvedOrder(), () => apiErrorResponse(409, 'STALE_UPDATE'), () => completedOrder({}, 9)));
    const dialog = await openRecord(view);
    await type(referenceField(dialog), 'R-1');
    await click(primary(dialog));
    expect(openDialog(view)).toBeNull();
    expect(requiredElement(view, '[role="alert"]').textContent).toBe(stale);
    expect(requiredElement(section(view), '.chip').textContent).toBe('Refunded');
    await unmountAll();
    const gone = await mount(server(approvedOrder(), () => apiErrorResponse(404, 'NOT_FOUND')));
    const second = await openRecord(gone.view);
    await type(referenceField(second), 'R-1');
    await click(primary(second));
    expect(gone.view.textContent).toContain('Order not found');
  });

  it('keeps the dialog when a lost answer\'s reload shows the same version', async () => {
    const { view, requests } = await mount(server(approvedOrder(), lost, () => approvedOrder()));
    const dialog = await openRecord(view);
    await type(referenceField(dialog), 'R-1');
    await click(primary(dialog));
    expect(openDialog(view)).toBe(dialog);
    expect(alerts(dialog)).toEqual(['The request could not be completed.']);
    expect(requests.map((sent) => sent.method)).toEqual(['GET', 'POST', 'GET']);
    expect(primary(dialog).disabled).toBe(false);
    expect(referenceField(dialog).value).toBe('R-1');
  });

  it('after a lost answer says it went through only for this user\'s record of that request with the same evidence (A8)', async () => {
    const cases: [string, Partial<NonNullable<StaffRefundBody['refund']>> & { who?: string | null; id?: string }, string][] = [
      ['the same record', {}, wentThroughRecord],
      ['another recorder', { recordedBy: 'mod.one' }, stale],
      ['a deleted recorder', { recordedBy: null }, stale],
      ['another amount', { amount: '19.99' }, stale],
      ['another date', { refundedOn: '2026-12-12' }, stale],
      ['another reference', { reference: 'R-2' }, stale],
    ];
    for (const [what, refund, copy] of cases) {
      const reloaded = () => orderWith([completed({ approvedAmount: '20.00' }, refund)],
        { refunded: refund.amount ?? '20.00', openRefund: '0.00', refundable: (75.25 - Number(refund.amount ?? '20.00')).toFixed(2), minApproval: null }, 9);
      const { view } = await mount(server(approvedOrder(), lost, reloaded));
      const dialog = await openRecord(view);
      await type(referenceField(dialog), '  Cash receipt 0142 ');
      await type(dateField(dialog), '2026-12-13');
      await click(primary(dialog));
      expect(openDialog(view), what).toBeNull();
      expect(requiredElement(view, '[role="alert"]').textContent, what).toBe(copy);
      await unmountAll();
    }
    const other = () => orderWith([completed({ id: '9c9c9c9c-3d44-4f10-9b62-7c1d2e3f4a09' })], { refunded: '20.00', refundable: '55.25', minApproval: null }, 9);
    const { view } = await mount(server(approvedOrder(), lost, other));
    const dialog = await openRecord(view);
    await type(referenceField(dialog), 'Cash receipt 0142');
    await type(dateField(dialog), '2026-12-13');
    await click(primary(dialog));
    expect(requiredElement(view, '[role="alert"]').textContent).toBe(stale);
  });

  it('reads a 503 as uncertain', async () => {
    const { view, requests } = await mount(server(approvedOrder(), () => apiErrorResponse(503, 'SERVICE_UNAVAILABLE'), () => completedOrder()));
    const dialog = await openRecord(view);
    await type(referenceField(dialog), 'Cash receipt 0142');
    await type(dateField(dialog), '2026-12-13');
    await click(primary(dialog));
    expect(requests.map((sent) => sent.method)).toEqual(['GET', 'POST', 'GET']);
    expect(requiredElement(view, '[role="alert"]').textContent).toBe(wentThroughRecord);
  });

  it('shows an earlier completed refund by what was sent, not what was requested', async () => {
    const earlier = completed({ id: '9c9c9c9c-3d44-4f10-9b62-7c1d2e3f4a09', approvedAmount: '15.00' }, { amount: '12.00', recordedBy: null });
    const next = request({ id: '8b8b8b8b-3d44-4f10-9b62-7c1d2e3f4a08' });
    const { view } = await mount(server(orderWith([earlier, next], { refunded: '12.00', openRefund: '63.25', refundable: '0.00',
      minApproval: '0.01' }), none));
    const item = requiredElement(section(view), 'details li');
    expect(item.firstChild?.textContent).toBe(`Refunded · Customer · ৳12.00 · ${formatDateTime(requestedAt)}`);
    expect(item.textContent).toContain('Refunded ৳12.00 on 13 Dec 2026 by Staff · Ref: Cash receipt 0142');
    expect(item.textContent).toContain(`Approved ৳15.00 by mod.one · ${formatDateTime(decidedAt)}`);
  });

  it('counts what was refunded against the excess in the review dialog\'s hint (D12)', async () => {
    const entry = completed({ id: '9c9c9c9c-3d44-4f10-9b62-7c1d2e3f4a09' }, { amount: '20.00' });
    const next = request({ id: '8b8b8b8b-3d44-4f10-9b62-7c1d2e3f4a08' });
    const fields = { refunded: '20.00', openRefund: '55.25', refundable: '0.00', minApproval: '0.01' };
    const { view } = await mount(server(orderWith([entry, next], fields), none));
    const dialog = await openReview(view);
    await choose(dialog, 'Approve');
    expect(hints(dialog)).toEqual(['Up to ৳55.25', ...approveHints]);
    await unmountAll();
    const partial = completed({ id: '9c9c9c9c-3d44-4f10-9b62-7c1d2e3f4a09', approvedAmount: '2.00' }, { amount: '2.00' });
    const some = await mount(server(orderWith([partial, next], { refunded: '2.00', openRefund: '73.25', refundable: '0.00', minApproval: '0.01' }), none));
    const again = await openReview(some.view);
    await choose(again, 'Approve');
    expect(hints(again)).toEqual(['Up to ৳73.25', 'Includes ৳2.00 excess cash', ...approveHints]);
  });
});
