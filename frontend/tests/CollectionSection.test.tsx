// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import { dhakaInputValue, formatDateTime } from '../src/lib/dateTime';
import { PaymentDetails } from '../src/staffOrders/CollectionSection';
import { StaffOrderDetail } from '../src/staffOrders/StaffOrderDetail';
import {
  adminUser, apiErrorResponse, deferred, refundFields, restoredStaff, staffOrderBody, type StaffCollectionBody,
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
const base = { ...staffOrderBody(9), guestAccess: null } as Body;
const pickupAt = '2026-12-09T05:30:00Z';
const deliveredAt = '2026-12-09T09:12:40.123456Z';
const event = (status: string, at: string, actor: string | null) => ({ status, at, actor, note: null as string | null, byCustomer: false });
const delivered: Body = { ...base, version: 6, status: 'DELIVERED',
  history: [...base.history, event('CONFIRMED', '2026-12-09T04:00:00Z', 'mod.one'),
    event('READY_FOR_DELIVERY', '2026-12-09T05:00:00Z', 'mod.one'), event('OUT_FOR_DELIVERY', pickupAt, 'rider.one'),
    event('DELIVERED', deliveredAt, 'rider.one')],
  deliveryPerson: { username: 'rider.one', eligible: true },
  assignments: [{ deliveryPerson: 'rider.one', at: '2026-12-09T05:00:00Z', actor: 'mod.one' }] };
const payable = '71.25';
const entry = (over: Partial<StaffCollectionBody> = {}): StaffCollectionBody => ({ amount: payable, collectedAt: '2026-12-09T09:12:00Z',
  recordedAt: '2026-12-09T10:00:00Z', actor: adminUser.username, note: null, voidedAt: null, voidedBy: null, voidReason: null, ...over });
const voidedEntry = (over: Partial<StaffCollectionBody> = {}) => entry({ amount: '712.50', note: 'Typed ten times.',
  voidedAt: '2026-12-09T10:30:00Z', voidedBy: 'mod.one', voidReason: 'Typed 712.50 instead of 71.25.', ...over });
/** The Delivered Order with `collections` (oldest first): collected, excess and state follow the one active entry. */
function withCollections(collections: StaffCollectionBody[], version = 7): Body {
  const active = collections.find((candidate) => candidate.voidedAt === null);
  const cents = (money: string) => BigInt(money.replace('.', ''));
  const collected = active ? cents(active.amount) : 0n;
  const excess = collected > cents(payable) ? collected - cents(payable) : 0n;
  const money = (units: bigint) => `${units / 100n}.${String(units % 100n).padStart(2, '0')}`;
  return { ...delivered, version, payment: { method: 'COD', state: active ? 'COLLECTED' : 'NOT_COLLECTED', payable,
    collected: money(collected), excess: money(excess), collections, ...refundFields(money(collected)) } };
}
const detailPath = `/api/staff/orders/${base.id}`;
const recordPath = `${detailPath}/collection`;
const voidPath = `${detailPath}/collection/void`;
const stale = 'This order changed after you opened it. The latest version is shown.';
const wentThrough = 'Your change went through.';
const badRequest = 'Check the amount, time and note and try again.';

type Answer = (path: string, init: RequestInit) => Response | Promise<Response>;

async function mount(answer: Answer) {
  params.orderId = base.id;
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

/** The first detail read answers `first`, later ones `reloaded()`; every command answers `command()`. */
function server(first: Body, command: () => Response | Promise<Response>, reloaded: () => Body = () => first): Answer {
  let reads = 0;
  return (path) => path === detailPath ? Response.json(++reads === 1 ? first : reloaded()) : command();
}

const commands = (requests: { path: string }[]) => requests.filter((request) => request.path !== detailPath);
const head = (view: HTMLElement) => requiredElement<HTMLElement>(view, '.page-head');
const button = (container: ParentNode, name: string) =>
  [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === name) as HTMLButtonElement;
const pageButtons = (view: HTMLElement) => [...view.querySelectorAll('button')].filter((candidate) => !candidate.closest('dialog'))
  .map((candidate) => candidate.textContent);
const openDialog = (view: HTMLElement) => view.querySelector<HTMLDialogElement>('dialog[open]');
const payment = (view: HTMLElement) => [...view.querySelectorAll('details')].find((details) =>
  details.querySelector('summary')?.textContent?.startsWith('Payment')) as HTMLDetailsElement;
const click = async (target: HTMLElement) => { await act(async () => { target.focus(); target.click(); }); await settle(); };
const field = (dialog: HTMLElement, label: string) => {
  const named = [...dialog.querySelectorAll('label')].find((candidate) => candidate.textContent === label);
  return requiredElement<HTMLInputElement & HTMLTextAreaElement>(dialog, `#${named!.htmlFor}`);
};
async function type(target: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const alerts = (container: ParentNode) => [...container.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent);
const describedBy = (control: Element, alert: Element) => (control.getAttribute('aria-describedby') ?? '').split(' ').includes(alert.id);
const openRecord = async (view: HTMLElement) => {
  await click(button(head(view), 'Record cash collected'));
  return requiredElement<HTMLDialogElement>(view, 'dialog[open]');
};
const openVoid = async (view: HTMLElement) => {
  await click(button(payment(view), 'Void collection'));
  return requiredElement<HTMLDialogElement>(view, 'dialog[open]');
};
const submit = (dialog: HTMLElement, name: string) => click(button(dialog, name));
const recordedBody = (version: number, amount: string, note: string | null, collectedAt = '2026-12-09T09:12:00Z') =>
  JSON.stringify({ version, amount, collectedAt, note });

describe('Record cash collected (Ticket 42 U-F3)', () => {
  it('is the one primary action of a Delivered Order with no collection, and of nothing else', async () => {
    const { view, requests } = await mount(server(delivered, () => Response.json({})));
    expect(pageButtons(view)).toEqual(['Record cash collected']);
    expect(button(head(view), 'Record cash collected').className).toBe('btn btn-primary');
    expect(head(view).querySelectorAll('.btn-primary')).toHaveLength(1);
    expect(requests.map((request) => request.path)).toEqual([detailPath]);
    await unmountAll();
    const collected = await mount(server(withCollections([entry()]), () => Response.json({})));
    expect(pageButtons(collected.view)).toEqual(['Void collection']);
    await unmountAll();
    const out = await mount(server({ ...delivered, status: 'OUT_FOR_DELIVERY' }, () => Response.json({})));
    expect(pageButtons(out.view)).toEqual(['Record cancellation request']);
  });

  it('opens a dialog prefilled with the Order total and the Delivered minute in Bangladesh time', async () => {
    const { view } = await mount(server(delivered, () => Response.json({})));
    const dialog = await openRecord(view);
    expect(requiredElement(dialog, 'h2').textContent).toBe('Record cash collected');
    expect(dialog.textContent).toContain(`Enter the cash the store actually received for ${delivered.trackingNumber}. `
      + 'This does not change the delivery status.');
    const amount = field(dialog, 'Cash received (৳)');
    expect([amount.value, amount.getAttribute('inputmode'), amount.type]).toEqual([payable, 'decimal', 'text']);
    const time = field(dialog, 'Received at');
    expect([time.type, time.value, time.min]).toEqual(['datetime-local', '2026-12-09T15:12', '2026-12-09T11:30']);
    const hint = requiredElement(dialog, `#${time.getAttribute('aria-describedby')}`);
    expect(hint.textContent).toBe('Bangladesh time');
    expect(field(dialog, 'Note (optional)').value).toBe('');
    expect(requiredElement<HTMLFormElement>(dialog, 'form').noValidate).toBe(true);
    expect([...dialog.querySelectorAll('button')].map((candidate) => candidate.textContent)).toEqual(['Back', 'Record collection']);
  });

  it.each([
    ['an empty amount', ''],
    ['a zero amount', '0'],
    ['three decimals', '1.234'],
    ['a negative amount', '-1'],
    ['a thousands comma', '1,000'],
    ['a leading space', ' 316'],
    ['a trailing space', '71.25 '],
  ])('shows an inline alert for %s and sends nothing', async (_, typed) => {
    const { view, requests } = await mount(server(delivered, () => Response.json({})));
    const dialog = await openRecord(view);
    await type(field(dialog, 'Cash received (৳)'), typed);
    await submit(dialog, 'Record collection');
    const alert = requiredElement(dialog, '[role="alert"]');
    expect(alert.textContent).toBe('Enter an amount such as 316 or 316.50.');
    expect(describedBy(field(dialog, 'Cash received (৳)'), alert)).toBe(true);
    expect(openDialog(view)).toBe(dialog);
    expect(commands(requests)).toEqual([]);
  });

  it('refuses a missing time, a time before the parcel left the store and a time in the future', async () => {
    const { view, requests } = await mount(server(delivered, () => Response.json({})));
    const dialog = await openRecord(view);
    const time = field(dialog, 'Received at');
    const hintId = requiredElement(dialog, `#${time.getAttribute('aria-describedby')}`).id;
    for (const [typed, message] of [['', 'Enter the date and time the cash was received.'],
      ['2026-12-09T11:29', 'The time can’t be before the parcel left the store.'],
      ['2099-01-01T10:00', 'The time can’t be in the future.']] as const) {
      await type(time, typed);
      await submit(dialog, 'Record collection');
      const alert = requiredElement(dialog, '[role="alert"]');
      expect(alert.textContent).toBe(message);
      expect(describedBy(time, alert)).toBe(true);
      expect(time.getAttribute('aria-describedby')).toContain(hintId);
    }
    expect(commands(requests)).toEqual([]);
  });

  it('accepts a time a few minutes ahead of this browser\'s clock and leaves the final check to the server', async () => {
    const { view, requests } = await mount(server(delivered, () => Response.json({})));
    const dialog = await openRecord(view);
    await type(field(dialog, 'Received at'), dhakaInputValue(Date.now() + 3 * 60_000));
    await submit(dialog, 'Record collection');
    expect(commands(requests)).toHaveLength(1);
    await unmountAll();
  });

  it('shows a hint for a difference, outside any live region, and switches the note label and aria-required', async () => {
    const { view } = await mount(server(delivered, () => Response.json({})));
    const dialog = await openRecord(view);
    const amount = field(dialog, 'Cash received (৳)');
    const difference = () => dialog.querySelector('.field p.hint:not([id$="-time-hint"])')?.textContent ?? '';
    expect([difference(), field(dialog, 'Note (optional)').getAttribute('aria-required')]).toEqual(['', null]);
    await type(amount, '55.25');
    expect(difference()).toBe('This is ৳16.00 less than the order total. Explain the difference in the note.');
    expect(dialog.querySelector('[aria-live]')).toBeNull();
    expect(field(dialog, 'Note (required)').getAttribute('aria-required')).toBe('true');
    await type(amount, '3160');
    expect(difference()).toBe('This is ৳3,088.75 more than the order total. Explain the difference in the note.');
    await type(amount, 'abc');
    expect([difference(), field(dialog, 'Note (optional)').value]).toEqual(['', '']);
    await type(amount, '71.250');
    expect(difference()).toBe('');
    await type(amount, '71.2');
    expect(field(dialog, 'Note (required)')).toBeTruthy();
    await type(amount, '71.25');
    expect(field(dialog, 'Note (optional)').getAttribute('aria-required')).toBeNull();
  });

  it('sends the prefilled amount with note null, also for a blank note', async () => {
    const { view, requests } = await mount(server(delivered, () => Response.json(withCollections([entry()]))));
    const dialog = await openRecord(view);
    await type(field(dialog, 'Note (optional)'), '  \t\n ');
    await submit(dialog, 'Record collection');
    expect(commands(requests)).toEqual([{ path: recordPath, method: 'POST', body: recordedBody(6, payable, null) }]);
  });

  it('treats an amount equal to the total at another scale as equal', async () => {
    const { view, requests } = await mount(server(delivered, () => Response.json(withCollections([entry()]))));
    const dialog = await openRecord(view);
    await type(field(dialog, 'Cash received (৳)'), '71.250'.slice(0, 5));
    await type(field(dialog, 'Cash received (৳)'), '71.2');
    await type(field(dialog, 'Cash received (৳)'), '71.25');
    await submit(dialog, 'Record collection');
    expect(commands(requests)).toEqual([{ path: recordPath, method: 'POST', body: recordedBody(6, payable, null) }]);
  });

  it('asks for the explanation of a difference, clears the error when the amount is equal again, then sends the stripped note', async () => {
    const answer = withCollections([entry({ amount: '55.25', note: 'Gave a discount.' })]);
    const { view, requests } = await mount(server(delivered, () => Response.json(answer)));
    const dialog = await openRecord(view);
    const amount = field(dialog, 'Cash received (৳)');
    await type(amount, '55.25');
    for (const blank of ['', '   ']) {
      await type(field(dialog, 'Note (required)'), blank);
      await submit(dialog, 'Record collection');
      const alert = requiredElement(dialog, '[role="alert"]');
      expect(alert.textContent).toBe('Add a note explaining the difference.');
      expect(describedBy(field(dialog, 'Note (required)'), alert)).toBe(true);
      expect(field(dialog, 'Note (required)').getAttribute('aria-invalid')).toBe('true');
    }
    expect(commands(requests)).toEqual([]);
    await type(amount, payable);
    expect(alerts(dialog)).toEqual([]);
    await type(amount, '55.25');
    await type(field(dialog, 'Note (required)'), '  Gave a discount.  ');
    await submit(dialog, 'Record collection');
    expect(commands(requests)).toEqual([{ path: recordPath, method: 'POST', body: recordedBody(6, '55.25', 'Gave a discount.') }]);
  });

  it('refuses a note with a control character and limits it to 500 characters', async () => {
    const { view, requests } = await mount(server(delivered, () => Response.json({})));
    const dialog = await openRecord(view);
    const note = field(dialog, 'Note (optional)');
    expect(note.maxLength).toBe(500);
    await type(note, 'a\u0007b');
    await submit(dialog, 'Record collection');
    expect(alerts(dialog)).toEqual(['Remove tabs and other special characters from the note.']);
    expect(commands(requests)).toEqual([]);
  });

  it('records, announces it politely, moves focus to the heading and shows the collected payment', async () => {
    const answer = withCollections([entry({ amount: '75.25', note: 'No change.' })]);
    const { view } = await mount(server(delivered, () => Response.json(answer)));
    const dialog = await openRecord(view);
    await type(field(dialog, 'Cash received (৳)'), '75.25');
    await type(field(dialog, 'Note (required)'), 'No change.');
    await submit(dialog, 'Record collection');
    expect(openDialog(view)).toBeNull();
    expect(requiredElement(view, '[role="status"].alert').textContent).toBe('Cash collection recorded.');
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
    expect(pageButtons(view)).toEqual(['Void collection']);
    expect(requiredElement(payment(view), 'summary .chip').textContent).toBe('COD · collected');
    expect(requiredElement(payment(view), 'summary .chip').className).toBe('chip chip-success');
  });

  it('keeps the dialog and its inputs on a 400, a 403, a server failure and a lost answer that a reload shows unchanged', async () => {
    for (const [answer, message] of [[() => apiErrorResponse(400, 'INVALID_REQUEST'), badRequest],
      [() => apiErrorResponse(403, 'ACCESS_DENIED'), 'You don’t have permission to do that.'],
      [() => apiErrorResponse(500, 'INTERNAL_ERROR'), 'The request could not be completed.'],
      [() => Promise.reject(new TypeError('network')), 'The request could not be completed.']] as const) {
      const { view, requests } = await mount(server(delivered, answer));
      const dialog = await openRecord(view);
      await type(field(dialog, 'Cash received (৳)'), '55.25');
      await type(field(dialog, 'Note (required)'), 'Kept note.');
      await submit(dialog, 'Record collection');
      expect(alerts(dialog)).toEqual([message]);
      expect(openDialog(view)).toBe(dialog);
      expect([field(dialog, 'Cash received (৳)').value, field(dialog, 'Note (required)').value]).toEqual(['55.25', 'Kept note.']);
      expect(button(dialog, 'Record collection').disabled).toBe(false);
      expect(commands(requests)).toHaveLength(1);
      await unmountAll();
    }
  });

  it('returns focus to the amount after a kept server failure', async () => {
    const { view } = await mount(server(delivered, () => apiErrorResponse(500, 'INTERNAL_ERROR')));
    const dialog = await openRecord(view);
    await submit(dialog, 'Record collection');
    expect(alerts(dialog)).toEqual(['The request could not be completed.']);
    expect(document.activeElement).toBe(field(dialog, 'Cash received (৳)'));
  });

  it('disables Record collection while the request is pending, so a double press sends one request', async () => {
    const pending = deferred<Response>();
    const { view, requests } = await mount(server(delivered, () => pending.promise));
    const dialog = await openRecord(view);
    const send = button(dialog, 'Record collection');
    await act(async () => { send.click(); });
    expect(send.disabled).toBe(true);
    expect(button(dialog, 'Back').disabled).toBe(true);
    await act(async () => { requiredElement<HTMLFormElement>(dialog, 'form').requestSubmit(); });
    await act(async () => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); });
    expect(openDialog(view)).toBe(dialog);
    expect(commands(requests)).toHaveLength(1);
    await act(async () => pending.resolve(Response.json(withCollections([entry()]))));
    await settle();
    expect(openDialog(view)).toBeNull();
  });

  it('closes on a 409 and shows the reloaded Order with the stale notice', async () => {
    const other = withCollections([entry({ actor: 'mod.one' })], 8);
    const { view } = await mount(server(delivered, () => apiErrorResponse(409, 'STALE_UPDATE'), () => other));
    const dialog = await openRecord(view);
    await submit(dialog, 'Record collection');
    expect(openDialog(view)).toBeNull();
    expect(requiredElement(view, '[role="alert"]').textContent).toBe(stale);
    expect(pageButtons(view)).toEqual(['Void collection']);
  });

  it('closes on a 409 whose reload fails and shows the reload failure on the page with Try again', async () => {
    let reads = 0;
    const { view } = await mount((path) => path === detailPath
      ? (++reads === 1 ? Response.json(delivered) : apiErrorResponse(500, 'INTERNAL_ERROR'))
      : apiErrorResponse(409, 'STALE_UPDATE'));
    const dialog = await openRecord(view);
    await submit(dialog, 'Record collection');
    expect(openDialog(view)).toBeNull();
    expect(alerts(view)).toEqual(['The request could not be completed.']);
    expect(button(view, 'Try again')).toBeTruthy();
  });

  it('points the amount at the difference hint only while the hint is shown', async () => {
    const { view } = await mount(server(delivered, () => Response.json({})));
    const dialog = await openRecord(view);
    const amount = field(dialog, 'Cash received (৳)');
    const ids = () => (amount.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
    expect(ids()).toEqual([]);
    await type(amount, '55.25');
    const hint = requiredElement(dialog, `[id="${ids()[0]}"]`);
    expect(hint.textContent).toBe('This is ৳16.00 less than the order total. Explain the difference in the note.');
    expect(ids()).toEqual([hint.id]);
    await type(amount, 'abc');
    await submit(dialog, 'Record collection');
    expect(ids()).toEqual([requiredElement(dialog, '[role="alert"]').id]);
    for (const id of ids()) expect(dialog.querySelector(`[id="${id}"]`)).not.toBeNull();
  });

  it('shows the not-found view on a 404', async () => {
    const { view } = await mount(server(delivered, () => apiErrorResponse(404, 'NOT_FOUND')));
    const dialog = await openRecord(view);
    await submit(dialog, 'Record collection');
    expect(openDialog(view)).toBeNull();
    expect(requiredElement(view, 'h1').textContent).toBe('Order not found');
  });

  it('after a lost answer says it went through for this user\'s active entry at a higher version, else stale', async () => {
    for (const [reloaded, copy] of [[() => withCollections([entry()]), wentThrough],
      [() => withCollections([entry({ actor: 'mod.one' })]), stale],
      [() => withCollections([voidedEntry({ voidedBy: adminUser.username })]), stale]] as const) {
      const { view } = await mount(server(delivered, () => Promise.reject(new ApiError('NETWORK', 0)), reloaded));
      await submit(await openRecord(view), 'Record collection');
      expect(openDialog(view)).toBeNull();
      expect(requiredElement(view, '[role="alert"]').textContent).toBe(copy);
      await unmountAll();
    }
  });

  it('after a lost answer whose reload is unchanged keeps the dialog with the failure, and Record collection tries again', async () => {
    let tries = 0;
    const { view, requests } = await mount(server(delivered,
      () => ++tries === 1 ? Promise.reject(new ApiError('NETWORK', 0)) : Response.json(withCollections([entry()]))));
    const dialog = await openRecord(view);
    await submit(dialog, 'Record collection');
    expect(alerts(dialog)).toEqual(['The request could not be completed.']);
    expect(openDialog(view)).toBe(dialog);
    await submit(dialog, 'Record collection');
    expect(openDialog(view)).toBeNull();
    expect(commands(requests).map((request) => request.path)).toEqual([recordPath, recordPath]);
  });

  it('closes on Back and Escape without sending anything and returns focus to Record cash collected', async () => {
    const { view, requests } = await mount(server(delivered, () => Response.json({})));
    const dialog = await openRecord(view);
    await click(button(dialog, 'Back'));
    expect(openDialog(view)).toBeNull();
    expect(document.activeElement).toBe(button(head(view), 'Record cash collected'));
    const again = await openRecord(view);
    await act(async () => { again.dispatchEvent(new Event('cancel', { cancelable: true })); });
    await settle();
    expect(openDialog(view)).toBeNull();
    expect(document.activeElement).toBe(button(head(view), 'Record cash collected'));
    expect(commands(requests)).toEqual([]);
  });
});

describe('Void collection (Ticket 42 U-F3)', () => {
  const collected = withCollections([entry()]);

  it('opens a dialog that requires a reason, and sends nothing for an empty or control-character reason', async () => {
    const { view, requests } = await mount(server(collected, () => Response.json({})));
    expect(button(payment(view), 'Void collection').className).toBe('btn btn-secondary mt-16');
    const dialog = await openVoid(view);
    expect(requiredElement(dialog, 'h2').textContent).toBe('Void this collection?');
    expect(dialog.textContent).toContain('Use this only to correct a mistake. The record stays in the payment history and no longer counts.');
    const reason = field(dialog, 'Reason');
    expect(reason.getAttribute('aria-required')).toBe('true');
    expect(button(dialog, 'Void collection').className).toBe('btn btn-danger');
    for (const [typed, message] of [['  ', 'Write a reason.'], ['a\u0007b', 'Remove tabs and other special characters from the reason.']] as const) {
      await type(reason, typed);
      await submit(dialog, 'Void collection');
      const alert = requiredElement(dialog, '[role="alert"]');
      expect(alert.textContent).toBe(message);
      expect(describedBy(reason, alert)).toBe(true);
    }
    expect(commands(requests)).toEqual([]);
  });

  it('voids with the stripped reason, announces it and offers Record cash collected again', async () => {
    const answer = withCollections([voidedEntry()], 8);
    const { view, requests } = await mount(server(collected, () => Response.json(answer)));
    const dialog = await openVoid(view);
    await type(field(dialog, 'Reason'), '  Typed it twice.  ');
    await submit(dialog, 'Void collection');
    expect(commands(requests)).toEqual([{ path: voidPath, method: 'POST', body: '{"version":7,"reason":"Typed it twice."}' }]);
    expect(openDialog(view)).toBeNull();
    expect(requiredElement(view, '[role="status"].alert').textContent).toBe('Collection voided.');
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
    expect(pageButtons(view)).toEqual(['Record cash collected']);
    expect(requiredElement(payment(view), 'summary .chip').textContent).toBe('COD · not collected');
  });

  it('keeps the dialog and the reason on a 400, a 403 and a failure the reload shows unchanged', async () => {
    for (const [answer, message] of [[() => apiErrorResponse(400, 'INVALID_REQUEST'), 'Check the reason and try again.'],
      [() => apiErrorResponse(403, 'ACCESS_DENIED'), 'You don’t have permission to do that.'],
      [() => apiErrorResponse(503, 'SERVICE_UNAVAILABLE'), 'The request could not be completed.']] as const) {
      const { view } = await mount(server(collected, answer));
      const dialog = await openVoid(view);
      await type(field(dialog, 'Reason'), 'Kept reason.');
      await submit(dialog, 'Void collection');
      expect(alerts(dialog)).toEqual([message]);
      expect(openDialog(view)).toBe(dialog);
      expect(field(dialog, 'Reason').value).toBe('Kept reason.');
      await unmountAll();
    }
  });

  it('returns focus to the reason after a kept server failure', async () => {
    const { view } = await mount(server(collected, () => apiErrorResponse(503, 'SERVICE_UNAVAILABLE')));
    const dialog = await openVoid(view);
    await type(field(dialog, 'Reason'), 'Kept reason.');
    await submit(dialog, 'Void collection');
    expect(alerts(dialog)).toEqual(['The request could not be completed.']);
    expect(document.activeElement).toBe(field(dialog, 'Reason'));
  });

  it('closes on a 409 with the stale notice and on a 404 with the not-found view', async () => {
    const { view } = await mount(server(collected, () => apiErrorResponse(409, 'STALE_UPDATE'), () => withCollections([voidedEntry()], 8)));
    const dialog = await openVoid(view);
    await type(field(dialog, 'Reason'), 'Reason.');
    await submit(dialog, 'Void collection');
    expect(openDialog(view)).toBeNull();
    expect(requiredElement(view, '[role="alert"]').textContent).toBe(stale);
    await unmountAll();
    const gone = await mount(server(collected, () => apiErrorResponse(404, 'NOT_FOUND')));
    const second = await openVoid(gone.view);
    await type(field(second, 'Reason'), 'Reason.');
    await submit(second, 'Void collection');
    expect(requiredElement(gone.view, 'h1').textContent).toBe('Order not found');
  });

  it('after a lost answer says it went through only for no active entry and this user\'s newest void, else stale', async () => {
    const mine = voidedEntry({ voidedBy: adminUser.username, voidedAt: '2026-12-09T11:00:00Z' });
    for (const [reloaded, copy] of [
      [() => withCollections([mine], 8), wentThrough],
      [() => withCollections([voidedEntry({ voidedBy: adminUser.username }),
        voidedEntry({ voidedBy: 'mod.one', voidedAt: '2026-12-09T12:00:00Z' })], 8), stale],
      [() => withCollections([mine, entry({ recordedAt: '2026-12-09T11:30:00Z' })], 9), stale],
      [() => withCollections([voidedEntry({ voidedBy: 'mod.one', voidedAt: '2026-12-09T12:00:00Z' }), mine], 8), wentThrough],
      [() => withCollections([voidedEntry({ voidedBy: 'mod.one' })], 8), stale]] as const) {
      const { view } = await mount(server(collected, () => Promise.reject(new TypeError('network')), reloaded));
      const dialog = await openVoid(view);
      await type(field(dialog, 'Reason'), 'Reason.');
      await submit(dialog, 'Void collection');
      expect(openDialog(view)).toBeNull();
      expect(requiredElement(view, '[role="alert"]').textContent).toBe(copy);
      await unmountAll();
    }
  });

  it('is disabled while pending, and keeps the dialog when the lost answer\'s reload shows the same version', async () => {
    const pending = deferred<Response>();
    const { view, requests } = await mount(server(collected, () => pending.promise));
    const dialog = await openVoid(view);
    await type(field(dialog, 'Reason'), 'Reason.');
    const send = button(dialog, 'Void collection');
    await act(async () => { send.click(); });
    expect(send.disabled).toBe(true);
    await act(async () => { send.click(); });
    expect(commands(requests)).toHaveLength(1);
    await act(async () => pending.reject(new ApiError('NETWORK', 0)));
    await settle();
    expect(alerts(dialog)).toEqual(['The request could not be completed.']);
    expect(openDialog(view)).toBe(dialog);
    expect(send.disabled).toBe(false);
  });

  it('returns focus to Void collection after Back and Escape, sending nothing', async () => {
    const { view, requests } = await mount(server(collected, () => Response.json({})));
    await click(button(await openVoid(view), 'Back'));
    expect(document.activeElement).toBe(button(payment(view), 'Void collection'));
    const again = await openVoid(view);
    await act(async () => { again.dispatchEvent(new Event('cancel', { cancelable: true })); });
    await settle();
    expect(openDialog(view)).toBeNull();
    expect(document.activeElement).toBe(button(payment(view), 'Void collection'));
    expect(commands(requests)).toEqual([]);
  });
});

describe('Payment disclosure (Ticket 42 U-F3)', () => {
  const render = (order: Body, locked: boolean) => renderWithSession(
    createElement(PaymentDetails, { order: order as never, username: adminUser.username, locked, onStart: vi.fn(), onOutcome: vi.fn() }),
    createSessionSource({ restoreSession: vi.fn().mockResolvedValue(restoredStaff) }));

  it('shows the not collected figures with a warning chip and no entry', async () => {
    const view = await render(delivered, false);
    expect(requiredElement(view, 'summary').textContent).toBe('Payment COD · not collected');
    expect(requiredElement(view, 'summary .chip').className).toBe('chip chip-warn');
    expect(requiredElement(view, 'dl').textContent).toBe('Order total৳71.25Collected৳0.00');
    expect(view.textContent).not.toContain('received');
    expect(view.querySelectorAll('details details')).toHaveLength(0);
    expect(pageButtons(view)).toEqual([]);
  });

  it('shows the active entry in one line with its note, and a shortfall as Less than the order total', async () => {
    const view = await render(withCollections([entry({ amount: '55.25', note: 'Gave a discount.', actor: null })]), false);
    expect(requiredElement(view, 'dl').textContent).toBe('Order total৳71.25Collected৳55.25Less than the order total৳16.00');
    const line = [...view.querySelectorAll('p')].find((paragraph) => paragraph.textContent?.includes('received'))!;
    expect(line.textContent).toBe(`৳55.25 received ${formatDateTime('2026-12-09T09:12:00Z')} · recorded by Staff on `
      + formatDateTime('2026-12-09T10:00:00Z'));
    expect(view.textContent).toContain('Note: Gave a discount.');
    expect(requiredElement(view, 'summary .chip').textContent).toBe('COD · collected');
    expect(pageButtons(view)).toEqual(['Void collection']);
  });

  it('shows an excess as More than the order total with grouped thousands', async () => {
    const view = await render(withCollections([entry({ amount: '3160.00', note: 'x' })]), false);
    expect(requiredElement(view, 'dl').textContent).toBe('Order total৳71.25Collected৳3,160.00More than the order total৳3,088.75');
  });

  it('lists voided entries under Earlier records, each as one line, beside the active one', async () => {
    const view = await render(withCollections([voidedEntry(), entry({ recordedAt: '2026-12-09T11:00:00Z' })], 8), false);
    const earlier = requiredElement<HTMLDetailsElement>(view, 'details details');
    expect(requiredElement(earlier, 'summary').textContent).toBe('Earlier records');
    expect([...earlier.querySelectorAll('li')].map((item) => item.textContent)).toEqual([
      `Voided ${formatDateTime('2026-12-09T10:30:00Z')} by mod.one: “Typed 712.50 instead of 71.25.”`]);
    expect(view.querySelectorAll('li')).toHaveLength(1);
  });

  it('names a deleted voider Staff and offers no Void collection once the only entry is voided', async () => {
    const view = await render(withCollections([voidedEntry({ voidedBy: null })], 8), false);
    expect(requiredElement(view, 'details details li').textContent).toContain('by Staff:');
    expect(requiredElement(view, 'summary .chip').textContent).toBe('COD · not collected');
    expect(pageButtons(view)).toEqual([]);
  });

  it('hides Void collection while locked but still shows the figures and the history', async () => {
    const order = withCollections([voidedEntry(), entry()], 8);
    const locked = await render(order, true);
    expect(pageButtons(locked)).toEqual([]);
    expect(locked.textContent).toContain('Collected৳71.25');
    expect(locked.textContent).toContain('Earlier records');
    await unmountAll();
    expect(pageButtons(await render(order, false))).toEqual(['Void collection']);
  });
  it('replaces Void collection with a muted line while a refund is approved or completed (Ticket 35)', async () => {
    const approvedRefund = { id: '6d1f4c52-2a0b-4a1e-8f55-0f5a1b7c9e01', source: 'CUSTOMER' as const, state: 'APPROVED' as const,
      requestedAmount: '71.25', customerReason: 'Damaged.', requestedAt: '2026-12-09T11:00:00Z', approvedAmount: '20.00',
      decisionReason: 'Confirmed.', decidedBy: 'mod.one', decidedAt: '2026-12-09T12:00:00Z', refund: null };
    const open = withCollections([entry()]);
    const blockedOrder = { ...open, payment: { ...open.payment, openRefund: '20.00', refundable: '51.25', refunds: [approvedRefund] } };
    const view = await render(blockedOrder, false);
    expect(pageButtons(view)).toEqual([]);
    expect(view.textContent).toContain('Void isn\'t available while a refund is approved against this cash.');
    await unmountAll();
    const completed = { ...open, payment: { ...open.payment, refunded: '20.00', refundable: '51.25' } };
    const done = await render(completed, false);
    expect(pageButtons(done)).toEqual([]);
    expect(done.textContent).toContain('Void isn\'t available because a refund was recorded against this cash.');
    expect(done.textContent).not.toContain('while a refund is approved');
    await unmountAll();
    const both = { ...completed, payment: { ...completed.payment, openRefund: '10.00', refundable: '41.25', refunds: [approvedRefund] } };
    const bothView = await render(both, false);
    expect(bothView.textContent).toContain('because a refund was recorded against this cash.');
    expect(bothView.textContent).not.toContain('while a refund is approved');
    await unmountAll();
    const pendingOnly = { ...open, payment: { ...open.payment, openRefund: '71.25', refundable: '0.00', minApproval: '0.01',
      refunds: [{ ...approvedRefund, state: 'PENDING_REVIEW' as const, approvedAmount: null, decisionReason: null, decidedBy: null,
        decidedAt: null }] } };
    const stillVoidable = await render(pendingOnly, false);
    expect(pageButtons(stillVoidable)).toEqual(['Void collection']);
    expect(stillVoidable.textContent).not.toContain('Void isn\'t available');
  });
});
