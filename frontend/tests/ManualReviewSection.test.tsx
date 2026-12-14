// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { StaffOrderDetail } from '../src/staffOrders/StaffOrderDetail';
import { adminUser, apiErrorResponse, deferred, restoredStaff, staffOrderBody } from './fakeApi';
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

type Body = ReturnType<typeof staffOrderBody> & { guestAccess: null };
const pending: Body = { ...staffOrderBody(7), review: 'PENDING', guestAccess: null,
  lines: [{ ...staffOrderBody(7).lines[0], requiresReview: true }] };
const confirmedPending: Body = { ...pending, version: 1, status: 'CONFIRMED',
  history: [...pending.history, { status: 'CONFIRMED', at: '2026-12-06T10:00:00Z', actor: 'mod.one', note: null, byCustomer: false }] };
const at = '2026-12-06T11:00:00.000001Z';
const approvedBy = (actor: string): Body => ({ ...pending, version: 1, review: 'APPROVED',
  reviews: [{ decision: 'APPROVED', contentsRevision: 1, at, actor, reason: null }] });
const rejectedBy = (actor: string, reason = 'Synthetic: stock could not be confirmed'): Body => ({
  ...pending, version: 1, status: 'CANCELLED', review: 'REJECTED',
  history: [...pending.history, { status: 'CANCELLED', at, actor, note: null, byCustomer: false }],
  reviews: [{ decision: 'REJECTED', contentsRevision: 1, at, actor, reason }] });
const detailPath = `/api/staff/orders/${pending.id}`;
const stale = 'This order changed after you opened it. The latest version is shown.';

type Answer = (path: string, init: RequestInit) => Response | Promise<Response>;

async function mount(answer: Answer) {
  params.orderId = pending.id;
  const requests: { path: string; method: string; body?: string }[] = [];
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue(restoredStaff),
    authenticatedFetch: async (path, init, read) => {
      // Ticket 52's customer-messages read is not under test here: an Order without messages, kept out of `requests`.
      if (path.endsWith('/customer-messages')) return read(Response.json({ items: [], totalItems: 0 }));
      requests.push({ path, method: init.method ?? 'GET', ...(init.body ? { body: String(init.body) } : {}) });
      return read(await answer(path, init));
    },
  });
  const view = await renderWithSession(createElement(StaffOrderDetail), source);
  await settle();
  return { view, requests };
}

/** The first detail read answers `first`, later ones `reloaded()`; commands answer `command()`. */
function server(first: Body, command: () => Response | Promise<Response>, reloaded: () => Body = () => first): Answer {
  let reads = 0;
  return (path) => path === detailPath ? Response.json(++reads === 1 ? first : reloaded()) : command();
}

const button = (container: ParentNode, name: string) =>
  [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === name) as HTMLButtonElement;
const card = (view: HTMLElement) => view.querySelector<HTMLElement>('section[aria-labelledby="manual-review-heading"]');
const openDialog = (view: HTMLElement) => view.querySelector<HTMLDialogElement>('dialog[open]');
const click = async (target: HTMLElement) => { await act(async () => { target.focus(); target.click(); }); await settle(); };
const chips = (view: HTMLElement) => [...view.querySelectorAll('.page-head .chip')].map((chip) => chip.textContent);
const commands = <T extends { path: string }>(requests: T[]) => requests.filter((request) => request.path !== detailPath);
const setText = (area: HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
  area.dispatchEvent(new Event('input', { bubbles: true }));
});

async function approve(view: HTMLElement) {
  await click(button(card(view)!, 'Approve'));
  await click(button(openDialog(view)!, 'Approve'));
}
async function reject(view: HTMLElement, reason = 'Synthetic: stock could not be confirmed') {
  await click(button(card(view)!, 'Reject order'));
  await setText(requiredElement<HTMLTextAreaElement>(openDialog(view)!, 'textarea'), reason);
  await click(button(openDialog(view)!, 'Reject order'));
}

describe('Manual review card (Ticket 37 U-F3)', () => {
  it('offers Approve as secondary beside Confirm order or Mark ready, and as primary on a Ready Order', async () => {
    const { view } = await mount(server(pending, () => Response.json({})));
    expect(requiredElement(view, '#manual-review-heading').textContent).toBe('Manual review');
    expect(card(view)!.textContent).toContain('This order contains products marked for review. Approve after your manual check, or reject the whole order.');
    expect(button(view.querySelector('.page-head')!, 'Confirm order').className).toBe('btn btn-primary');
    expect(button(card(view)!, 'Approve').className).toBe('btn btn-secondary');
    expect(button(card(view)!, 'Reject order').className).toBe('btn btn-danger-outline');
    expect(view.querySelector('dialog textarea')).toBeNull();
    await unmountAll();
    const { view: confirmedView } = await mount(server(confirmedPending, () => Response.json({})));
    expect(button(confirmedView, 'Confirm order')).toBeUndefined();
    // Ticket 40 §10.1: Mark ready for delivery is the Confirmed Order's one primary action.
    expect(button(confirmedView.querySelector('.page-head')!, 'Mark ready for delivery').className).toBe('btn btn-primary');
    expect(button(card(confirmedView)!, 'Approve').className).toBe('btn btn-secondary');
    await unmountAll();
    const readyPending: Body = { ...confirmedPending, version: 2, status: 'READY_FOR_DELIVERY',
      history: [...confirmedPending.history, { status: 'READY_FOR_DELIVERY', at: '2026-12-06T10:10:00Z', actor: 'mod.one', note: null, byCustomer: false }],
      deliveryPerson: { username: 'rider.one', eligible: true },
      assignments: [{ deliveryPerson: 'rider.one', at: '2026-12-06T10:10:00Z', actor: 'mod.one' }] };
    const { view: readyView } = await mount(server(readyPending, () => Response.json({})));
    expect(button(readyView, 'Mark ready for delivery')).toBeUndefined();
    expect(button(card(readyView)!, 'Approve').className).toBe('btn btn-primary');
    expect(button(readyView, 'Change delivery person').className).toBe('btn btn-secondary');
  });

  it('opens an approve confirmation with no note field; Keep reviewing and Escape send nothing and return focus', async () => {
    const { view, requests } = await mount(server(pending, () => Response.json({})));
    const open = button(card(view)!, 'Approve');
    await click(open);
    const dialog = openDialog(view)!;
    expect(requiredElement(dialog, 'h2').textContent).toBe('Approve this order?');
    expect(dialog.textContent).toContain('The approval covers the order\'s current contents');
    expect(dialog.querySelector('textarea, input')).toBeNull();
    expect([...dialog.querySelectorAll('button')].map((item) => item.textContent)).toEqual(['Keep reviewing', 'Approve']);
    await click(button(dialog, 'Keep reviewing'));
    expect(openDialog(view)).toBeNull();
    expect(document.activeElement).toBe(open);
    await click(open);
    await act(async () => { openDialog(view)!.dispatchEvent(new Event('cancel', { cancelable: true })); });
    await settle();
    expect(openDialog(view)).toBeNull();
    expect(document.activeElement).toBe(open);
    expect(commands(requests)).toEqual([]);
  });

  it('approves once with the loaded version; the status and Confirm order stay, the card goes', async () => {
    const answer = deferred<Response>();
    const { view, requests } = await mount(server(pending, () => answer.promise));
    await click(button(card(view)!, 'Approve'));
    const submit = button(openDialog(view)!, 'Approve');
    await act(async () => { submit.click(); submit.click(); });
    expect(submit.disabled).toBe(true);
    expect(button(openDialog(view)!, 'Keep reviewing').disabled).toBe(true);
    await act(async () => answer.resolve(Response.json(approvedBy(adminUser.username))));
    await settle();
    expect(commands(requests)).toEqual([{ path: `${detailPath}/approve`, method: 'POST', body: '{"version":0}' }]);
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Order approved.');
    expect(chips(view)).toEqual(['Placed', 'Approved']);
    expect(card(view)).toBeNull();
    expect(button(view.querySelector('.page-head')!, 'Confirm order')).toBeDefined();
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
    expect([...view.querySelectorAll('details li')].map((entry) => entry.textContent))
      .toEqual(['Placed · 6 Dec 2026, 3:15 pm', `Approved · 6 Dec 2026, 5:00 pm · ${adminUser.username}`]);
  });

  it.each([
    ['empty', '', 'Enter the reason.', 0],
    ['whitespace only', ' \n\t ', 'Enter the reason.', 0],
    ['501 units after strip', ` ${'x'.repeat(501)} `, 'Shorten the reason to 500 characters or fewer.', 501],
    ['499 units and an emoji', `${'x'.repeat(499)}😀`, 'Shorten the reason to 500 characters or fewer.', 501],
    ['500 units after a kept no-break space', ` ${'x'.repeat(500)}`, 'Shorten the reason to 500 characters or fewer.', 501],
    ['a tab inside', 'stock\tcheck', 'Remove tabs and other special characters from the reason.', 11],
  ])('refuses a reason that is %s in the dialog, with focus on the field and no request', async (_, reason, copy, units) => {
    const { view, requests } = await mount(server(pending, () => Response.json({})));
    await click(button(card(view)!, 'Reject order'));
    const dialog = openDialog(view)!;
    expect(requiredElement(dialog, 'h2').textContent).toBe('Reject this order?');
    expect(requiredElement(dialog, 'label').textContent).toBe('Reason (sent to the customer as written)');
    const field = requiredElement<HTMLTextAreaElement>(dialog, 'textarea');
    expect(field.hasAttribute('maxlength')).toBe(false);
    expect(dialog.textContent).toContain('0/500');
    expect(dialog.querySelector('[role="alert"]')).toBeNull();
    await setText(field, reason);
    expect(dialog.textContent).toContain(`${units}/500`);
    await click(button(dialog, 'Reject order'));
    expect(requiredElement(dialog, '[role="alert"]').textContent).toBe(copy);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field);
    expect(openDialog(view)).toBe(dialog);
    expect(commands(requests)).toEqual([]);
    await act(async () => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); });
    await settle();
    expect(openDialog(view)).toBeNull();
    expect(document.activeElement).toBe(button(card(view)!, 'Reject order'));
  });

  it.each([
    ['500 units', ` ${'x'.repeat(500)}\n`, 'x'.repeat(500)],
    ['498 units and an emoji', `${'x'.repeat(498)}😀`, `${'x'.repeat(498)}😀`],
    ['kept no-break spaces', ` ${'x'.repeat(498)}﻿`, ` ${'x'.repeat(498)}﻿`],
  ])('accepts a reason of %s and sends it stripped', async (_, typed, sent) => {
    const { view, requests } = await mount(server(pending, () => Response.json(rejectedBy(adminUser.username, sent))));
    await reject(view, typed);
    expect(JSON.parse(commands(requests)[0].body!)).toEqual({ version: 0, reason: sent });
  });

  it('rejects with the reason; the Order shows Cancelled and Rejected, the reason in History, no card and no Confirm order', async () => {
    const reason = 'Synthetic: line one\nline two';
    const { view, requests } = await mount(server(pending, () => Response.json(rejectedBy(adminUser.username, reason))));
    await reject(view, reason);
    expect(commands(requests)).toEqual([{ path: `${detailPath}/reject`, method: 'POST',
      body: JSON.stringify({ version: 0, reason }) }]);
    expect(openDialog(view)).toBeNull();
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Order rejected and cancelled.');
    expect(chips(view)).toEqual(['Cancelled', 'Rejected']);
    expect(card(view)).toBeNull();
    expect(button(view, 'Confirm order')).toBeUndefined();
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
    const lines = [...view.querySelectorAll('details li')];
    expect(lines.map((entry) => entry.querySelector('time')?.textContent)).toEqual(['Placed · 6 Dec 2026, 3:15 pm',
      `Rejected · 6 Dec 2026, 5:00 pm · ${adminUser.username}`, `Cancelled · 6 Dec 2026, 5:00 pm · ${adminUser.username}`]);
    expect(requiredElement(lines[1], 'p').textContent).toBe(reason);
  });

  it('keeps the dialog open for a 400 with "Check the reason and try again." and focus on the field', async () => {
    const { view, requests } = await mount(server(pending, () => apiErrorResponse(400, 'INVALID_REQUEST')));
    await reject(view);
    const dialog = openDialog(view)!;
    expect(requiredElement(dialog, '[role="alert"]').textContent).toBe('Check the reason and try again.');
    expect(document.activeElement).toBe(requiredElement(dialog, 'textarea'));
    expect(requests.map((request) => request.method)).toEqual(['GET', 'POST']);
  });

  it.each(['approve', 'reject'] as const)('reloads once after a 409 to %s and says the Order changed', async (kind) => {
    const { view, requests } = await mount(server(pending, () => apiErrorResponse(409, 'STALE_UPDATE'),
      () => approvedBy('owner.admin')));
    await (kind === 'approve' ? approve(view) : reject(view));
    expect(requests.map((request) => request.method)).toEqual(['GET', 'POST', 'GET']);
    expect(openDialog(view)).toBeNull();
    expect(requiredElement(view, '[role="alert"]').textContent).toBe(stale);
    expect(chips(view)).toEqual(['Placed', 'Approved']);
    expect(card(view)).toBeNull();
  });

  it.each([
    ['approve', 'went through when the reload shows this user\'s approval', () => approvedBy(adminUser.username), 'Your decision went through.'],
    ['reject', 'went through when the reload shows this user\'s rejection', () => rejectedBy(adminUser.username), 'Your decision went through.'],
    ['approve', 'changed when another user approved', () => approvedBy('mod.one'), stale],
    ['reject', 'changed when this user\'s approval is shown instead', () => approvedBy(adminUser.username), stale],
  ] as const)('after a lost %s answer, says it %s', async (kind, _, reloaded, copy) => {
    const { view, requests } = await mount(server(pending, () => Promise.reject(new TypeError('network')), reloaded));
    await (kind === 'approve' ? approve(view) : reject(view));
    expect(requests.map((request) => request.method)).toEqual(['GET', 'POST', 'GET']);
    expect(requiredElement(view, '[role="alert"]').textContent).toBe(copy);
    expect(button(view, 'Try again')).toBeUndefined();
    expect(card(view)).toBeNull();
    expect(openDialog(view)).toBeNull();
  });

  it.each(['approve', 'reject'] as const)('after a failed %s that left the review pending, Try again only reloads', async (kind) => {
    const { view, requests } = await mount(server(pending, () => apiErrorResponse(503, 'INTERNAL_ERROR')));
    await (kind === 'approve' ? approve(view) : reject(view));
    expect(requests.map((request) => request.method)).toEqual(['GET', 'POST', 'GET']);
    const alert = requiredElement(view, '[role="alert"]');
    expect(alert.textContent).toBe('The request could not be completed.');
    expect(document.activeElement).toBe(alert);
    expect(card(view)).not.toBeNull();
    await click(button(view, 'Try again'));
    expect(requests.map((request) => request.method)).toEqual(['GET', 'POST', 'GET', 'GET']);
    expect(view.querySelector('[role="alert"]')).toBeNull();
    expect(card(view)).not.toBeNull();
  });

  it('shows Order not found after a 404 to a command', async () => {
    const { view } = await mount(server(pending, () => apiErrorResponse(404, 'NOT_FOUND')));
    await approve(view);
    expect(requiredElement(view, 'h1').textContent).toBe('Order not found');
  });

  it('ignores Escape and a browser close while the answer is held, then sends one request and shows the outcome', async () => {
    const answer = deferred<Response>();
    const reason = 'Synthetic: stock could not be confirmed';
    const { view, requests } = await mount(server(pending, () => answer.promise));
    await reject(view, reason);
    const dialog = openDialog(view)!;
    const cancel = new Event('cancel', { cancelable: true });
    await act(async () => { dialog.dispatchEvent(cancel); });
    expect(cancel.defaultPrevented).toBe(true);
    await act(async () => { dialog.close(); });
    await settle();
    expect(openDialog(view)).toBe(dialog);
    await act(async () => { dialog.querySelector('form')!.requestSubmit(); });
    expect(commands(requests)).toHaveLength(1);
    await act(async () => answer.resolve(Response.json(rejectedBy(adminUser.username, reason))));
    await settle();
    expect(commands(requests)).toEqual([{ path: `${detailPath}/reject`, method: 'POST',
      body: JSON.stringify({ version: 0, reason }) }]);
    expect(openDialog(view)).toBeNull();
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Order rejected and cancelled.');
  });

  it('keeps the Order and shows the failure for a refused command without a reload', async () => {
    const { view, requests } = await mount(server(pending, () => apiErrorResponse(403, 'ACCESS_DENIED')));
    await approve(view);
    expect(requests.map((request) => request.method)).toEqual(['GET', 'POST']);
    expect(requiredElement(view, '[role="alert"]').textContent).toBe('You don’t have permission to do that.');
    expect(card(view)).not.toBeNull();
  });
});

describe('Manual review card after a revision (Ticket 39 D20)', () => {
  const revised: Body = { ...pending, version: 1, revision: 2,
    lines: [{ ...pending.lines[0], quantity: 1, lineTotal: '27.00' }],
    summary: { ...pending.summary, items: '27.00', total: '44.25' }, payment: { ...pending.payment, payable: '44.25' },
    revisions: [{ revision: 2, at, actor: 'mod.one', note: 'Customer agreed', changes: [{ line: 1, from: 2, to: 1 }] }] };

  it('reads Approve contents v{revision} on the card after a revision, and plain Approve before one', async () => {
    const { view } = await mount(server(revised, () => Response.json({})));
    expect(button(card(view)!, 'Approve contents v2').className).toBe('btn btn-secondary');
    expect(button(card(view)!, 'Approve')).toBeUndefined();
    await unmountAll();
    const { view: plain } = await mount(server(pending, () => Response.json({})));
    expect(button(card(plain)!, 'Approve')).toBeDefined();
  });
});
