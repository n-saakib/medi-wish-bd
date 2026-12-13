// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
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
  decidedBy: null, decidedAt: null, ...over });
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
  orderWith([approved({ decidedBy, approvedAmount: amount })], { openRefund: amount, minApproval: null,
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
const approveHints = ['Staff only.', 'An approval is final and blocks voiding this cash until the refund is recorded.'];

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
    const { view } = await mount(server(orderWith(entries, { openRefund: '20.00', refundable: '55.25', minApproval: null }), none));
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
    expect(section(view).textContent).toContain('Another staff member must decide refunds on your own order.');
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
