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

const base = { ...staffOrderBody(9), guestAccess: null as { credentialVersion: number } | null };
const flagged = { ...base.lines[0], line: 2, name: 'Flagged Syrup', quantity: 1, originalQuantity: 1, unitPrice: '40.00',
  lineTotal: '40.00', originalLineTotal: '40.00', requiresReview: true };
/** Napa x 2 (27.00) and a review-flagged Syrup x 1 (40.00), delivery 17.25: total 111.25. */
const order = { ...base, lines: [base.lines[0], flagged],
  summary: { items: '94.00', saving: '0.00', deliveryFee: '17.25', total: '111.25', originalTotal: '111.25' },
  payment: { ...base.payment, payable: '111.25' } };
const detailPath = `/api/staff/orders/${order.id}`;
const revisePath = `${detailPath}/revise`;
const note = 'Customer phoned and agreed';

/** The Order after one revision that lowered Napa from 2 to 1, by `actor` with `agreed`. */
const revisedBy = (actor: string | null, agreed = note) => ({ ...order, version: 1, revision: 2,
  lines: [{ ...order.lines[0], quantity: 1, lineTotal: '27.00' }, flagged],
  summary: { items: '67.00', saving: '0.00', deliveryFee: '17.25', total: '84.25', originalTotal: '111.25' },
  payment: { ...order.payment, payable: '84.25' },
  revisions: [{ revision: 2, at: '2026-12-06T11:00:00Z', actor, note: agreed, changes: [{ line: 1, from: 2, to: 1 }] }] });

/** An Order holding 20 revisions (the cap), each a well-formed entry lowering Napa. */
const atCap = { ...order, revision: 21,
  lines: [{ ...order.lines[0], quantity: 2, originalQuantity: 99, originalLineTotal: '2673.00' }, flagged],
  revisions: Array.from({ length: 20 }, (_, index) => ({ revision: index + 2, at: '2026-12-06T11:00:00Z', actor: 'mod.one',
    note: 'Agreed', changes: [{ line: 1, from: 99 - index, to: 98 - index }] })) };
const readyAt = '2026-12-06T10:30:00Z';
const ready = { ...order, version: 2, status: 'READY_FOR_DELIVERY',
  history: [...order.history, { status: 'CONFIRMED', at: readyAt, actor: 'mod.one', note: null, byCustomer: false },
    { status: 'READY_FOR_DELIVERY', at: readyAt, actor: 'mod.one', note: null, byCustomer: false }],
  deliveryPerson: { username: 'rider.one', eligible: true }, assignments: [{ deliveryPerson: 'rider.one', at: readyAt, actor: 'mod.one' }] };

type Answer = (path: string, init: RequestInit) => Response | Promise<Response>;

async function mount(detail: () => Response, revise: () => Response | Promise<Response>) {
  params.orderId = order.id;
  const requests: { path: string; method: string; body?: string }[] = [];
  const answer: Answer = (path) => (path.endsWith('/revise') ? revise() : detail());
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

const button = (container: ParentNode, name: string) =>
  [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === name) as HTMLButtonElement | undefined;
const action = (view: HTMLElement) => button(view.querySelector('.page-head')!, 'Reduce or remove')!;
const openDialog = (view: HTMLElement) => requiredElement<HTMLDialogElement>(view, 'dialog[open]');
const click = async (target: HTMLElement) => { await act(async () => { target.focus(); target.click(); }); await settle(); };
const type = async (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const quantity = (view: HTMLElement, name: string) =>
  requiredElement<HTMLInputElement>(openDialog(view), `input[aria-label="New quantity for ${name}"]`);
const noteField = (view: HTMLElement) => requiredElement<HTMLTextAreaElement>(openDialog(view), 'textarea');
const save = (view: HTMLElement, revision = 2) => button(openDialog(view), `Save revision v${revision}`)!;
const revises = (requests: { path: string }[]) => requests.filter((request) => request.path.endsWith('/revise'));

describe('Reduce or remove (Ticket 39 U-F2)', () => {
  it.each([
    ['PLACED', order, true], ['CONFIRMED', { ...order, status: 'CONFIRMED' }, true], ['READY_FOR_DELIVERY', ready, true],
    ['OUT_FOR_DELIVERY', { ...ready, status: 'OUT_FOR_DELIVERY' }, false], ['CANCELLED', { ...order, status: 'CANCELLED' }, false],
    ['20-revision', atCap, false],
  ])('offers the secondary action on a %s Order: %s', async (_, body, shown) => {
    const { view } = await mount(() => Response.json(body), () => Response.json({}));
    expect(requiredElement(view, 'h1').textContent).toBe(order.trackingNumber);
    const found = button(view.querySelector('.page-head')!, 'Reduce or remove');
    expect(found !== undefined).toBe(shown);
    if (found) expect(found.className).toBe('btn btn-secondary');
  });

  it('opens a dialog with one quantity per line, the intro and a disabled Save; Keep order and Escape send nothing and return focus', async () => {
    const { view, requests } = await mount(() => Response.json(order), () => Response.json({}));
    await click(action(view));
    const open = openDialog(view);
    expect(requiredElement(open, 'h2').textContent).toBe('Reduce or remove products');
    expect(open.textContent).toContain('To add or replace a product, the customer places a new order.');
    // Text inputs with a numeric keyboard (as the cart's quantity), so the mouse wheel scrolls the dialog, not a quantity.
    expect([...open.querySelectorAll('input')].map((input) => [input.type, input.inputMode, input.value]))
      .toEqual([['text', 'numeric', '2'], ['text', 'numeric', '1']]);
    expect(document.activeElement).toBe(quantity(view, 'Napa Extra 500'));
    // No add or replace control: the quantity inputs, the note and three buttons only.
    expect([...open.querySelectorAll('button')].map((candidate) => candidate.getAttribute('aria-label') ?? candidate.textContent))
      .toEqual(['Close', 'Keep order', 'Save revision v2']);
    expect(open.querySelectorAll('input:not([inputmode="numeric"]), select, a')).toHaveLength(0);
    expect(save(view).disabled).toBe(true);
    await click(button(open, 'Keep order')!);
    expect(view.querySelector('dialog[open]')).toBeNull();
    expect(document.activeElement).toBe(action(view));
    await click(action(view));
    await act(async () => { openDialog(view).dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(view.querySelector('dialog[open]')).toBeNull();
    expect(document.activeElement).toBe(action(view));
    await click(action(view));
    await click(requiredElement(openDialog(view), 'button[aria-label="Close"]'));
    expect(view.querySelector('dialog[open]')).toBeNull();
    expect(revises(requests)).toHaveLength(0);
  });

  it('shows the new total and the review warning, and enables Save only with a lowered quantity and a note', async () => {
    const { view } = await mount(() => Response.json({ ...order, review: 'APPROVED',
      reviews: [{ decision: 'APPROVED', contentsRevision: 1, at: '2026-12-06T11:00:00Z', actor: 'mod.one', reason: null }] }), () => Response.json({}));
    await click(action(view));
    await type(quantity(view, 'Napa Extra 500'), '1');
    expect(save(view).disabled).toBe(true);
    expect(requiredElement(openDialog(view), '[role="status"]').textContent).toBe('New total ৳84.25 (was ৳111.25).');
    await type(noteField(view), note);
    expect(openDialog(view).textContent).toContain(`${note.length}/500`);
    expect(save(view).disabled).toBe(false);
    await type(quantity(view, 'Flagged Syrup'), '0');
    expect(requiredElement(openDialog(view), '[role="status"]').textContent)
      .toBe('New total ৳44.25 (was ৳111.25).Flagged product changed: review needed again before dispatch.');
  });

  it('refuses to remove every product, says to cancel instead and keeps Save disabled', async () => {
    const { view } = await mount(() => Response.json(order), () => Response.json({}));
    await click(action(view));
    await type(quantity(view, 'Napa Extra 500'), '0');
    await type(quantity(view, 'Flagged Syrup'), '0');
    await type(noteField(view), note);
    expect(openDialog(view).textContent).toContain('To remove every product, cancel the order instead.');
    expect(save(view).disabled).toBe(true);
  });

  it.each([['3 on 2', '3'], ['a fraction', '2.5'], ['a negative', '-1'], ['letters', '1a'], ['empty', '']])(
    'marks %s invalid and links the message', async (_, value) => {
      const { view } = await mount(() => Response.json(order), () => Response.json({}));
      await click(action(view));
      await type(quantity(view, 'Napa Extra 500'), value);
      await type(noteField(view), note);
      const field = quantity(view, 'Napa Extra 500');
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(requiredElement(openDialog(view), `#${field.getAttribute('aria-describedby')}`).textContent)
        .toBe('Enter a whole number from 0 up to the current quantity.');
      expect(save(view).disabled).toBe(true);
    });

  it('marks the note invalid after it loses focus, not on the first keystroke', async () => {
    const { view } = await mount(() => Response.json(order), () => Response.json({}));
    await click(action(view));
    const field = noteField(view);
    await type(field, 'x'.repeat(501));
    expect(field.getAttribute('aria-invalid')).toBeNull();
    expect(openDialog(view).textContent).toContain('501/500');
    await act(async () => { field.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(openDialog(view).textContent).toContain('Use at most 500 characters.');
  });

  it('sends { version, changes, note } with only the lowered lines, then shows Order revised and the new contents', async () => {
    const { view, requests } = await mount(() => Response.json(order), () => Response.json(revisedBy(adminUser.username)));
    await click(action(view));
    await type(quantity(view, 'Napa Extra 500'), ' 1 ');
    await type(noteField(view), `  ${note}  `);
    await click(save(view));
    expect(revises(requests)).toEqual([{ path: revisePath, method: 'POST',
      body: JSON.stringify({ version: 0, changes: [{ line: 1, quantity: 1 }], note }) }]);
    expect(view.querySelector('dialog[open]')).toBeNull();
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Order revised.');
    expect(requiredElement(view, '.totals').textContent).toBe('Original order value৳111.25Delivery fee (fixed)৳17.25Current total৳84.25');
    expect([...view.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(['Current (v2)', 'Original']);
  });

  it('is busy while sending: one request however often Save is pressed, every control disabled and Escape ignored', async () => {
    const held = deferred<Response>();
    const { view, requests } = await mount(() => Response.json(order), () => held.promise);
    await click(action(view));
    await type(quantity(view, 'Napa Extra 500'), '1');
    await type(noteField(view), note);
    const form = requiredElement<HTMLFormElement>(openDialog(view), 'form');
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    const sending = save(view);
    expect([sending.disabled, sending.getAttribute('aria-busy'), button(openDialog(view), 'Keep order')!.disabled,
      requiredElement<HTMLButtonElement>(openDialog(view), 'button[aria-label="Close"]').disabled,
      quantity(view, 'Napa Extra 500').disabled, noteField(view).disabled]).toEqual([true, 'true', true, true, true, true]);
    await act(async () => { openDialog(view).dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(view.querySelector('dialog[open]')).not.toBeNull();
    expect(revises(requests)).toHaveLength(1);
    await act(async () => held.resolve(Response.json(revisedBy(adminUser.username))));
    await settle();
    expect(view.querySelector('dialog[open]')).toBeNull();
    expect(requiredElement(view, '[role="status"]').textContent).toBe('Order revised.');
  });

  it('stays open with a message after a 400, focuses the first quantity and sends nothing else', async () => {
    const { view, requests } = await mount(() => Response.json(order), () => apiErrorResponse(400, 'INVALID_REQUEST'));
    await click(action(view));
    await type(quantity(view, 'Napa Extra 500'), '1');
    await type(noteField(view), note);
    await click(save(view));
    expect(openDialog(view).textContent).toContain('Check the quantities and note and try again.');
    expect(document.activeElement).toBe(quantity(view, 'Napa Extra 500'));
    expect(revises(requests)).toHaveLength(1);
  });

  it('clears the 400 message while a repeated Save is sent and tells a second refusal again', async () => {
    let held = deferred<Response>();
    const { view } = await mount(() => Response.json(order), () => held.promise);
    await click(action(view));
    await type(quantity(view, 'Napa Extra 500'), '1');
    await type(noteField(view), note);
    await click(save(view));
    await act(async () => held.resolve(apiErrorResponse(400, 'INVALID_REQUEST')));
    await settle();
    expect(openDialog(view).querySelector('p[role="alert"]')?.textContent).toBe('Check the quantities and note and try again.');
    held = deferred<Response>();
    await click(save(view));
    expect(openDialog(view).querySelector('p[role="alert"]')).toBeNull();
    await act(async () => held.resolve(apiErrorResponse(400, 'INVALID_REQUEST')));
    await settle();
    expect(openDialog(view).querySelector('p[role="alert"]')?.textContent).toBe('Check the quantities and note and try again.');
  });

  it('shows the Current tab again after a revision saved while Original was shown', async () => {
    const third = { ...revisedBy(adminUser.username), version: 2, revision: 3,
      lines: [{ ...order.lines[0], quantity: 0, lineTotal: '0.00' }, flagged],
      summary: { items: '40.00', saving: '0.00', deliveryFee: '17.25', total: '57.25', originalTotal: '111.25' },
      payment: { ...order.payment, payable: '57.25' },
      revisions: [...revisedBy(adminUser.username).revisions,
        { revision: 3, at: '2026-12-06T11:30:00Z', actor: adminUser.username, note, changes: [{ line: 1, from: 1, to: 0 }] }] };
    const { view } = await mount(() => Response.json(revisedBy(adminUser.username)), () => Response.json(third));
    await click(button(view, 'Original')!);
    await click(action(view));
    await type(quantity(view, 'Napa Extra 500'), '0');
    await type(noteField(view), note);
    await click(save(view, 3));
    expect(requiredElement(view, '[role="tab"][aria-selected="true"]').textContent).toBe('Current (v3)');
  });

  it.each([
    ['says it went through when this user sent the same revision', () => revisedBy(adminUser.username), 'Your revision went through.'],
    ['says the Order changed when another user revised it', () => revisedBy('mod.other'), 'This order changed after you opened it.'],
    ['says the Order changed when the note differs', () => revisedBy(adminUser.username, 'Another note'), 'This order changed after you opened it.'],
  ])('reloads once after a 409 and %s', async (_, reloaded, copy) => {
    let reads = 0;
    const { view, requests } = await mount(() => Response.json(reads++ === 0 ? order : reloaded()), () => apiErrorResponse(409, 'STALE_UPDATE'));
    await click(action(view));
    await type(quantity(view, 'Napa Extra 500'), '1');
    await type(noteField(view), note);
    await click(save(view));
    expect(requests.map((request) => request.method)).toEqual(['GET', 'POST', 'GET']);
    expect(view.textContent).toContain(copy);
    expect(view.querySelector('dialog[open]')).toBeNull();
  });

  it('matches the reloaded changes by line, not by position, after a 409', async () => {
    // Lines listed out of line order: the sent changes follow the page, the reloaded entry is in line order.
    const listed = { ...order, lines: [flagged, order.lines[0]] };
    const mine = { ...listed, version: 1, revision: 2, lines: [{ ...flagged, quantity: 0, lineTotal: '0.00' },
      { ...order.lines[0], quantity: 1, lineTotal: '27.00' }],
    summary: { items: '27.00', saving: '0.00', deliveryFee: '17.25', total: '44.25', originalTotal: '111.25' },
    payment: { ...order.payment, payable: '44.25' },
    revisions: [{ revision: 2, at: '2026-12-06T11:00:00Z', actor: adminUser.username, note,
      changes: [{ line: 1, from: 2, to: 1 }, { line: 2, from: 1, to: 0 }] }] };
    let reads = 0;
    const { view, requests } = await mount(() => Response.json(reads++ === 0 ? listed : mine), () => apiErrorResponse(409, 'STALE_UPDATE'));
    await click(action(view));
    await type(quantity(view, 'Flagged Syrup'), '0');
    await type(quantity(view, 'Napa Extra 500'), '1');
    await type(noteField(view), note);
    await click(save(view));
    expect(JSON.parse(requests.find((request) => request.method === 'POST')!.body!).changes).toEqual([{ line: 2, quantity: 0 }, { line: 1, quantity: 1 }]);
    expect(view.textContent).toContain('Your revision went through.');
  });

  /** This user's revision 2, then another user's revision 3 removing the Syrup. */
  const mineThenAnother = () => {
    const mine = revisedBy(adminUser.username);
    return { ...mine, version: 2, revision: 3, lines: [mine.lines[0], { ...flagged, quantity: 0, lineTotal: '0.00' }],
      summary: { ...mine.summary, items: '27.00', total: '44.25' }, payment: { ...mine.payment, payable: '44.25' },
      revisions: [...mine.revisions, { revision: 3, at: '2026-12-06T11:05:00Z', actor: 'mod.other', note: 'Agreed again',
        changes: [{ line: 2, from: 1, to: 0 }] }] };
  };
  it.each([
    ['says it went through when the reload shows this user\'s revision', () => Response.json(revisedBy(adminUser.username)),
      'Your revision went through.'],
    ['says it went through when another revision followed this user\'s', () => Response.json(mineThenAnother()),
      'Your revision went through.'],
    ['keeps the failure when the Order is unchanged', () => Response.json(order), 'The request could not be completed.'],
    ['keeps the failure when the reload fails too', () => apiErrorResponse(500, 'INTERNAL_ERROR'), 'The request could not be completed.'],
  ])('after a lost answer reloads once and %s', async (_, reloaded, copy) => {
    let reads = 0;
    const { view, requests } = await mount(() => (reads++ === 0 ? Response.json(order) : reloaded()),
      () => { throw new TypeError('offline'); });
    await click(action(view));
    await type(quantity(view, 'Napa Extra 500'), '1');
    await type(noteField(view), note);
    await click(save(view));
    expect(requests.map((request) => request.method)).toEqual(['GET', 'POST', 'GET']);
    expect(view.textContent).toContain(copy);
    expect(view.querySelector('dialog[open]')).toBeNull();
  });
});
