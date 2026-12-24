// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import { formatDateTime } from '../src/lib/dateTime';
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
const base = { ...staffOrderBody(9), guestAccess: null } as Body;
const confirmedAt = '2026-12-06T10:00:00Z';
const readyAt = '2026-12-06T10:30:00Z';
const confirmed: Body = { ...base, version: 1, status: 'CONFIRMED',
  history: [...base.history, { status: 'CONFIRMED', at: confirmedAt, actor: 'mod.one', note: null, byCustomer: false }] };
const readyBy = (actor: string, person = 'rider.one', eligible = true): Body => ({ ...confirmed, version: 2,
  status: 'READY_FOR_DELIVERY', history: [...confirmed.history, { status: 'READY_FOR_DELIVERY', at: readyAt, actor, note: null, byCustomer: false }],
  deliveryPerson: { username: person, eligible }, assignments: [{ deliveryPerson: person, at: readyAt, actor }] });
const changedBy = (actor: string): Body => {
  const ready = readyBy('mod.one', 'rider.one', false);
  return { ...ready, version: 3, deliveryPerson: { username: 'rider.two', eligible: true },
    assignments: [...ready.assignments, { deliveryPerson: 'rider.two', at: '2026-12-06T10:45:00Z', actor }] };
};
const riderOne = '0b9e9c58-6f3c-4c35-9a52-6e5f6a3d1c01';
const riderTwo = '0b9e9c58-6f3c-4c35-9a52-6e5f6a3d1c02';
const people = { items: [{ id: riderOne, username: 'rider.one' }, { id: riderTwo, username: 'rider.two' }], totalItems: 2 };
const detailPath = `/api/staff/orders/${base.id}`;
const peoplePath = '/api/staff/delivery-people';
const stale = 'This order changed after you opened it. The latest version is shown.';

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

/** The first detail read answers `first`, later ones `reloaded()`; the picker answers `list`; commands `command()`. */
function server(first: Body, command: () => Response | Promise<Response>, reloaded: () => Body = () => first,
  list: () => Response = () => Response.json(people)): Answer {
  let reads = 0;
  return (path) => path === detailPath ? Response.json(++reads === 1 ? first : reloaded())
    : path === peoplePath ? list() : command();
}

const button = (container: ParentNode, name: string) =>
  [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === name) as HTMLButtonElement;
const pageButtons = (view: HTMLElement) => [...view.querySelectorAll('button')].filter((candidate) => !candidate.closest('dialog'))
  .map((candidate) => candidate.textContent);
const card = (view: HTMLElement) => view.querySelector<HTMLElement>('section[aria-labelledby="delivery-person-heading"]');
const openDialog = (view: HTMLElement) => view.querySelector<HTMLDialogElement>('dialog[open]');
const click = async (target: HTMLElement) => { await act(async () => { target.focus(); target.click(); }); await settle(); };
const commands = <T extends { path: string }>(requests: T[]) =>
  requests.filter((request) => request.path !== detailPath && request.path !== peoplePath);
const history = (view: HTMLElement) => [...view.querySelectorAll('details li')].map((entry) => entry.textContent);

async function choose(view: HTMLElement, username: string) {
  const select = requiredElement<HTMLSelectElement>(openDialog(view)!, 'select');
  const option = [...select.options].find((candidate) => candidate.textContent === username)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, option.value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
async function markReady(view: HTMLElement, username = 'rider.one') {
  await click(button(view.querySelector('.page-head')!, 'Mark ready for delivery'));
  await choose(view, username);
  await click(button(openDialog(view)!, 'Mark ready'));
}

describe('Mark ready for delivery (Ticket 40 U-F3)', () => {
  it('shows Not assigned on a Confirmed Order and asks for a required delivery person in the dialog', async () => {
    const { view, requests } = await mount(server(confirmed, () => Response.json({})));
    expect(requiredElement(card(view)!, 'h2').textContent).toBe('Delivery person');
    expect(card(view)!.textContent).toContain('Not assigned');
    expect(pageButtons(view)).toEqual(['Mark ready for delivery', 'Reduce or remove', 'Cancel order']);
    expect(button(view.querySelector('.page-head')!, 'Mark ready for delivery').className).toBe('btn btn-primary');
    // The card sits after the products and before the closed disclosures.
    expect(card(view)!.previousElementSibling?.getAttribute('aria-label')).toBe('Products');
    expect(card(view)!.nextElementSibling?.tagName).toBe('DETAILS');
    expect(requests.map((request) => request.path)).toEqual([detailPath]);

    await click(button(view.querySelector('.page-head')!, 'Mark ready for delivery'));
    const dialog = openDialog(view)!;
    expect(requiredElement(dialog, 'h2').textContent).toBe('Mark ready for delivery?');
    expect(dialog.textContent).toContain('The parcel is packed and handed to the delivery person you choose.');
    const select = requiredElement<HTMLSelectElement>(dialog, 'select');
    expect(requiredElement(dialog, `label[for="${select.id}"]`).textContent).toBe('Delivery person');
    expect(select.required).toBe(true);
    expect([...select.options].map((option) => [option.value, option.textContent]))
      .toEqual([['', 'Choose…'], [riderOne, 'rider.one'], [riderTwo, 'rider.two']]);
    expect(select.validity.valueMissing).toBe(true);
    expect(requests.map((request) => [request.path, request.method])).toEqual([[detailPath, 'GET'], [peoplePath, 'GET']]);
  });

  it('sends nothing without a choice, and Back or Escape close and return focus to Mark ready', async () => {
    const { view, requests } = await mount(server(confirmed, () => Response.json({})));
    const open = button(view.querySelector('.page-head')!, 'Mark ready for delivery');
    await click(open);
    await act(async () => requiredElement<HTMLFormElement>(openDialog(view)!, 'form').requestSubmit());
    await settle();
    expect(commands(requests)).toEqual([]);
    await click(button(openDialog(view)!, 'Back'));
    expect(openDialog(view)).toBeNull();
    expect(document.activeElement).toBe(button(view.querySelector('.page-head')!, 'Mark ready for delivery'));
    await click(button(view.querySelector('.page-head')!, 'Mark ready for delivery'));
    await act(async () => { openDialog(view)!.dispatchEvent(new Event('cancel', { cancelable: true })); });
    await settle();
    expect(openDialog(view)).toBeNull();
    expect(document.activeElement).toBe(button(view.querySelector('.page-head')!, 'Mark ready for delivery'));
    expect(commands(requests)).toEqual([]);
  });

  it('says who can help when no one can deliver, and cannot be submitted', async () => {
    const { view } = await mount(server(confirmed, () => Response.json({}), undefined,
      () => Response.json({ items: [], totalItems: 0 })));
    await click(button(view.querySelector('.page-head')!, 'Mark ready for delivery'));
    expect(openDialog(view)!.textContent)
      .toContain('No delivery person is available. Ask an Admin to give someone the Delivery Person role.');
    expect(openDialog(view)!.querySelector('select')).toBeNull();
    expect(button(openDialog(view)!, 'Mark ready').disabled).toBe(true);
  });

  it('marks ready once with the version and person, announces it politely and shows the assignee', async () => {
    const { view, requests } = await mount(server(confirmed, () => Response.json(readyBy(adminUser.username))));
    await markReady(view);
    expect(commands(requests)).toEqual([
      { path: `${detailPath}/ready`, method: 'POST', body: `{"version":1,"deliveryPersonId":"${riderOne}"}` }]);
    expect(openDialog(view)).toBeNull();
    expect(requiredElement(view, '[role="status"].alert').textContent).toBe('Order is ready for delivery.');
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
    expect(requiredElement(view, '.page-head .chip').className).toBe('chip chip-brand');
    expect(requiredElement(view, '.page-head .chip').textContent).toBe('Ready for delivery');
    expect(card(view)!.textContent).toContain('rider.one');
    expect(pageButtons(view)).toEqual(['Reduce or remove', 'Cancel order', 'Change delivery person']);
    expect(history(view)).toEqual(['Placed · 6 Dec 2026, 3:15 pm', 'Confirmed · 6 Dec 2026, 4:00 pm · mod.one',
      `Ready for delivery · 6 Dec 2026, 4:30 pm · ${adminUser.username} (to rider.one)`]);
  });

  const mine = 'went through when this user marked it ready';
  it.each([
    ['a lost answer', mine, () => Promise.reject(new TypeError('network')), () => readyBy(adminUser.username), 'Your change went through.'],
    ['a lost answer', 'changed when another user marked it ready', () => Promise.reject(new ApiError('REQUEST_FAILED', 0)),
      () => readyBy('mod.one'), stale],
    ['a server failure', mine, () => apiErrorResponse(500, 'INTERNAL_ERROR'), () => readyBy(adminUser.username), 'Your change went through.'],
    ['an unreadable answer', mine, () => Response.json({}), () => readyBy(adminUser.username), 'Your change went through.'],
  ])('reloads once after %s and says it %s', async (_, __, answer, reloaded, copy) => {
    const { view, requests } = await mount(server(confirmed, answer, reloaded));
    await markReady(view);
    expect(requests.map((request) => request.method)).toEqual(['GET', 'GET', 'POST', 'GET']);
    expect(requiredElement(view, '[role="alert"]').textContent).toBe(copy);
    expect(openDialog(view)).toBeNull();
  });
});

describe('Delivery person card (Ticket 40 U-F3)', () => {
  it('warns about an assignee who can no longer deliver and changes to someone else', async () => {
    const ready = readyBy('mod.one', 'rider.one', false);
    const { view, requests } = await mount(server(ready, () => Response.json(changedBy(adminUser.username))));
    expect(card(view)!.textContent).toContain('This person can no longer deliver. Choose someone else.');
    expect(button(card(view)!, 'Change delivery person').className).toBe('btn btn-secondary');
    await click(button(card(view)!, 'Change delivery person'));
    const select = requiredElement<HTMLSelectElement>(openDialog(view)!, 'select');
    // The current assignee is not offered again; there is no unassign.
    expect([...select.options].map((option) => option.textContent)).toEqual(['Choose…', 'rider.two']);
    await choose(view, 'rider.two');
    await click(button(openDialog(view)!, 'Change'));
    expect(commands(requests)).toEqual([
      { path: `${detailPath}/assignment`, method: 'POST', body: `{"version":2,"deliveryPersonId":"${riderTwo}"}` }]);
    expect(requiredElement(view, '[role="status"].alert').textContent).toBe('Delivery person changed.');
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
    expect(card(view)!.textContent).not.toContain('can no longer deliver');
    expect(history(view).slice(2)).toEqual(['Ready for delivery · 6 Dec 2026, 4:30 pm · mod.one (to rider.one)',
      `Delivery person changed to rider.two · 6 Dec 2026, 4:45 pm · ${adminUser.username}`]);
  });

  it("reloads once after a 409 to a change and shows the other user's assignee", async () => {
    const { view, requests } = await mount(server(readyBy('mod.one'), () => apiErrorResponse(409, 'STALE_UPDATE'),
      () => changedBy('mod.one')));
    await click(button(card(view)!, 'Change delivery person'));
    await choose(view, 'rider.two');
    await click(button(openDialog(view)!, 'Change'));
    expect(requests.map((request) => request.method)).toEqual(['GET', 'GET', 'POST', 'GET']);
    expect(requiredElement(view, '[role="alert"]').textContent).toBe(stale);
    expect(card(view)!.textContent).toContain('rider.two');
  });

  it('announces and focuses a repeated change again: the status clears when the next command starts', async () => {
    const second = deferred<Response>();
    const first = changedBy(adminUser.username);
    const back: Body = { ...first, version: 4, deliveryPerson: { username: 'rider.one', eligible: true },
      assignments: [...first.assignments, { deliveryPerson: 'rider.one', at: '2026-12-06T11:00:00Z', actor: adminUser.username }] };
    let commandsSent = 0;
    const { view } = await mount(server(readyBy('mod.one'), () => ++commandsSent === 1 ? Response.json(first) : second.promise));
    await click(button(card(view)!, 'Change delivery person'));
    await choose(view, 'rider.two');
    await click(button(openDialog(view)!, 'Change'));
    expect(requiredElement(view, '[role="status"].alert').textContent).toBe('Delivery person changed.');
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));

    await click(button(card(view)!, 'Change delivery person'));
    await choose(view, 'rider.one');
    await click(button(openDialog(view)!, 'Change'));
    expect(view.querySelector('[role="status"].alert')).toBeNull();
    await act(async () => second.resolve(Response.json(back)));
    await settle();
    expect(requiredElement(view, '[role="status"].alert').textContent).toBe('Delivery person changed.');
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
  });

  it('says a lost change went through when the reload shows this user\'s assignment', async () => {
    const { view } = await mount(server(readyBy('mod.one'), () => Promise.reject(new TypeError('network')),
      () => changedBy(adminUser.username)));
    await click(button(card(view)!, 'Change delivery person'));
    await choose(view, 'rider.two');
    await click(button(openDialog(view)!, 'Change'));
    expect(requiredElement(view, '[role="alert"]').textContent).toBe('Your change went through.');
  });

  it('shows only the username once Out for delivery, and a former user for a deleted assignee', async () => {
    const ready = readyBy('mod.one');
    const out: Body = { ...ready, version: 3, status: 'OUT_FOR_DELIVERY',
      history: [...ready.history, { status: 'OUT_FOR_DELIVERY', at: '2026-12-06T11:00:00Z', actor: 'rider.one', note: null, byCustomer: false }],
      assignments: [{ ...ready.assignments[0], deliveryPerson: null }] };
    const { view } = await mount(server(out, () => Response.json({})));
    expect(card(view)!.textContent).toBe('Delivery personrider.one');
    expect(pageButtons(view)).toEqual(['Record cancellation request']);
    expect(history(view).slice(2)).toEqual(['Ready for delivery · 6 Dec 2026, 4:30 pm · mod.one (to a former user)',
      'Out for delivery · 6 Dec 2026, 5:00 pm · rider.one']);
  });

  it('has no card on a Placed Order', async () => {
    const { view } = await mount(server(base, () => Response.json({})));
    expect(card(view)).toBeNull();
  });
});

const outAt = '2026-12-06T11:00:00Z';
const failedAt = '2026-12-06T13:00:00Z';
const retriedAt = '2026-12-06T14:00:00Z';
const entryOf = (status: string, actor: string | null, at: string, note: string | null = null) => ({ status, at, actor, note, byCustomer: false });
const outOf = (eligible = true): Body => {
  const ready = readyBy('mod.one', 'rider.one', eligible);
  return { ...ready, version: 3, status: 'OUT_FOR_DELIVERY', history: [...ready.history, entryOf('OUT_FOR_DELIVERY', 'rider.one', outAt)] };
};
const failedOf = (eligible = true, note = 'Nobody home\nCalled twice'): Body => {
  const out = outOf(eligible);
  return { ...out, version: 4, status: 'FAILED_DELIVERY', history: [...out.history, entryOf('FAILED_DELIVERY', 'rider.one', failedAt, note)] };
};
const retriedBy = (actor: string, person = 'rider.two'): Body => {
  const failed = failedOf();
  return { ...failed, version: 5, status: 'OUT_FOR_DELIVERY', deliveryPerson: { username: person, eligible: true },
    history: [...failed.history, entryOf('OUT_FOR_DELIVERY', actor, retriedAt)],
    assignments: [...failed.assignments, { deliveryPerson: person, at: retriedAt, actor }] };
};
const returnedBy = (actor: string): Body => ({ ...failedOf(), version: 5, status: 'RETURNED',
  history: [...failedOf().history, entryOf('RETURNED', actor, retriedAt)] });
const failedByStaff = (actor: string): Body => ({ ...outOf(false), version: 4, status: 'FAILED_DELIVERY',
  history: [...outOf(false).history, entryOf('FAILED_DELIVERY', actor, failedAt, 'Phone off')] });
const head = (view: HTMLElement) => view.querySelector<HTMLElement>('.page-head')!;
const polite = (view: HTMLElement) => requiredElement(view, 'div[role="status"]').textContent;
const setText = (area: HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
  area.dispatchEvent(new Event('input', { bubbles: true }));
});

describe('Arrange retry and Record return (Ticket 41 U-F4)', () => {
  it('offers Arrange retry as the one primary and Record return beside it on a Failed delivery Order', async () => {
    const { view } = await mount(server(failedOf(), () => Response.json({})));
    expect(pageButtons(view)).toEqual(['Arrange retry', 'Record return', 'Record cancellation request']);
    expect(button(head(view), 'Arrange retry').className).toBe('btn btn-primary');
    expect(button(head(view), 'Record return').className).toBe('btn btn-secondary');
    expect(head(view).querySelectorAll('.btn-primary')).toHaveLength(1);
    expect(card(view)!.textContent).toContain(`Last attempt failed · ${formatDateTime(failedAt)} · “Nobody home\nCalled twice”`);
    expect(card(view)!.textContent).not.toContain('can no longer deliver');
    expect(requiredElement(head(view), '.chip').textContent).toBe('Failed delivery');
    expect(requiredElement(head(view), '.chip').className).toBe('chip chip-danger');
  });

  it('shows no outcome control on Delivered or Returned Orders (a Delivered one offers only Ticket 42\'s cash record), and no primary on an Out for delivery Order', async () => {
    const delivered: Body = { ...outOf(), version: 4, status: 'DELIVERED',
      history: [...outOf().history, entryOf('DELIVERED', 'rider.one', failedAt)] };
    for (const [order, chip, className, buttons] of [[delivered, 'Delivered', 'chip chip-success', ['Record cash collected']],
      [returnedBy('mod.one'), 'Returned', 'chip', []], [outOf(), 'Out for delivery', 'chip chip-brand', ['Record cancellation request']]] as const) {
      const { view } = await mount(server(order, () => Response.json({})));
      expect(pageButtons(view)).toEqual(buttons);
      expect([requiredElement(head(view), '.chip').textContent, requiredElement(head(view), '.chip').className]).toEqual([chip, className]);
      await unmountAll();
    }
  });

  it('asks which delivery person, preselecting the eligible assignee, and sends the chosen one', async () => {
    const { view, requests } = await mount(server(failedOf(), () => Response.json(retriedBy(adminUser.username))));
    await click(button(head(view), 'Arrange retry'));
    const dialog = openDialog(view)!;
    expect(requiredElement(dialog, 'h2').textContent).toBe('Send this order out again?');
    expect(dialog.textContent).toContain('The parcel goes back out with the delivery person you choose.');
    const select = requiredElement<HTMLSelectElement>(dialog, 'select');
    expect(requiredElement(dialog, `label[for="${select.id}"]`).textContent).toBe('Delivery person');
    expect([...select.options].map((option) => option.textContent)).toEqual(['Choose…', 'rider.one', 'rider.two']);
    expect(select.value).toBe(riderOne);
    await choose(view, 'rider.two');
    await click(button(dialog, 'Send out again'));
    expect(commands(requests)).toEqual([
      { path: `${detailPath}/retry`, method: 'POST', body: `{"version":4,"deliveryPersonId":"${riderTwo}"}` }]);
    expect(openDialog(view)).toBeNull();
    expect(polite(view)).toBe('Order sent out again.');
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
    expect(pageButtons(view)).toEqual(['Record cancellation request']);
    expect(requiredElement(head(view), '.chip').textContent).toBe('Out for delivery');
    expect(history(view).slice(-3)).toEqual([
      `Delivery failed · ${formatDateTime(failedAt)} · rider.one — “Nobody home\nCalled twice”`,
      `Out for delivery · ${formatDateTime(retriedAt)} · ${adminUser.username}`,
      `Delivery person changed to rider.two · ${formatDateTime(retriedAt)} · ${adminUser.username}`]);
  });

  it('warns about an assignee who can no longer deliver and does not preselect them', async () => {
    const { view } = await mount(server(failedOf(false), () => Response.json({})));
    expect(card(view)!.textContent).toContain('This person can no longer deliver. Choose someone else.');
    expect(pageButtons(view)).toEqual(['Arrange retry', 'Record return', 'Record cancellation request']);
    await click(button(head(view), 'Arrange retry'));
    expect(requiredElement<HTMLSelectElement>(openDialog(view)!, 'select').value).toBe('');
  });

  it('sends Back and Escape nothing and returns focus to the button that opened the dialog', async () => {
    const { view, requests } = await mount(server(failedOf(), () => Response.json({})));
    for (const name of ['Arrange retry', 'Record return']) {
      await click(button(head(view), name));
      await click(button(openDialog(view)!, 'Back'));
      expect(openDialog(view)).toBeNull();
      expect(document.activeElement).toBe(button(head(view), name));
      await click(button(head(view), name));
      await act(async () => { openDialog(view)!.dispatchEvent(new Event('cancel', { cancelable: true })); });
      await settle();
      expect(document.activeElement).toBe(button(head(view), name));
    }
    expect(commands(requests)).toEqual([]);
  });

  it('records the return after a warning with no field, once, and announces it', async () => {
    const answer = deferred<Response>();
    const { view, requests } = await mount(server(failedOf(), () => answer.promise));
    await click(button(head(view), 'Record return'));
    const dialog = openDialog(view)!;
    expect(requiredElement(dialog, 'h2').textContent).toBe('Record parcel returned?');
    expect(dialog.textContent).toContain(
      'Only record this when the parcel is physically back at the store. It does not refund money or restock products.');
    expect(dialog.querySelectorAll('input, textarea, select')).toHaveLength(0);
    expect(requests.some((request) => request.path === peoplePath)).toBe(false);
    const confirm = button(dialog, 'Record return');
    await act(async () => { confirm.click(); confirm.click(); });
    expect(confirm.disabled).toBe(true);
    await act(async () => dialog.close());
    expect(dialog.open).toBe(true);
    await act(async () => answer.resolve(Response.json(returnedBy(adminUser.username))));
    await settle();
    expect(commands(requests)).toEqual([{ path: `${detailPath}/returned`, method: 'POST', body: '{"version":4}' }]);
    expect(polite(view)).toBe('Return recorded.');
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
    expect(pageButtons(view)).toEqual([]);
    expect(history(view).at(-1)).toBe(`Returned · ${formatDateTime(retriedAt)} · ${adminUser.username}`);
  });

  // Retry, return and failed attempt share one lost-answer rule; a return differs only in its target status.
  it('reloads after a retry 409 or lost answer and judges by the reloaded History', async () => {
    const run = async (view: HTMLElement) => {
      await click(button(head(view), 'Arrange retry'));
      await click(button(openDialog(view)!, 'Send out again'));
    };
    const after = (actor: string) => retriedBy(actor, 'rider.one');
    const failed = failedOf();
    const stalled = await mount(server(failed, () => apiErrorResponse(409, 'STALE_UPDATE'), () => after('mod.one')));
    await run(stalled.view);
    expect(requiredElement(stalled.view, '[role="alert"]').textContent).toBe(stale);
    await unmountAll();
    for (const [reloaded, copy] of [[() => after(adminUser.username), 'Your change went through.'], [() => after('mod.one'), stale],
      [() => failed, 'The request could not be completed.']] as const) {
      const { view, requests } = await mount(server(failed, () => Promise.reject(new TypeError('network')), reloaded));
      await run(view);
      expect(requiredElement(view, '[role="alert"]').textContent).toBe(copy);
      expect(commands(requests)).toHaveLength(1);
      await unmountAll();
    }
    const returned = await mount(server(failed, () => Promise.reject(new TypeError('network')), () => returnedBy(adminUser.username)));
    await click(button(head(returned.view), 'Record return'));
    await click(button(openDialog(returned.view)!, 'Record return'));
    expect(requiredElement(returned.view, '[role="alert"]').textContent).toBe('Your change went through.');
  });
});

describe('Record failed attempt for an ineligible assignee (Ticket 41 U-F4)', () => {
  it('shows the warning and the secondary action only while Out for delivery with an ineligible assignee', async () => {
    const { view } = await mount(server(outOf(false), () => Response.json({})));
    expect(card(view)!.textContent).toContain('This person can no longer deliver.');
    expect(card(view)!.textContent).not.toContain('Choose someone else');
    expect(button(card(view)!, 'Record failed attempt').className).toBe('btn btn-secondary');
    expect(pageButtons(view)).toEqual(['Record cancellation request', 'Record failed attempt']);
    expect([...head(view).querySelectorAll('button')].map((candidate) => candidate.textContent)).toEqual(['Record cancellation request']);
    await unmountAll();
    const eligible = await mount(server(outOf(true), () => Response.json({})));
    expect(card(eligible.view)!.textContent).toBe('Delivery personrider.one');
    expect(pageButtons(eligible.view)).toEqual(['Record cancellation request']);
  });

  it('asks for a note with the hint, refuses an invalid one inline without a request, and records a valid one', async () => {
    const answer = deferred<Response>();
    const { view, requests } = await mount(server(outOf(false), () => answer.promise));
    await click(button(card(view)!, 'Record failed attempt'));
    const dialog = openDialog(view)!;
    expect(dialog.textContent).toContain('The next delivery person sees this note.');
    // The dialog keeps describing itself with the hint, so the warning is still announced while the field shows an error.
    const hint = () => document.getElementById(dialog.getAttribute('aria-describedby') ?? '')?.textContent;
    expect(hint()).toBe('The next delivery person sees this note.');
    const area = requiredElement<HTMLTextAreaElement>(dialog, 'textarea');
    expect(area.maxLength).toBe(500);
    expect(requiredElement(dialog, `label[for="${area.id}"]`).textContent).toBe('Short note for the team');
    await click(button(dialog, 'Record failed attempt'));
    const error = requiredElement(dialog, '.field-error');
    expect(error.textContent).toBe('Write a short note.');
    expect(area.getAttribute('aria-describedby')).toBe(error.id);
    expect(hint()).toBe('The next delivery person sees this note.');
    expect(commands(requests)).toEqual([]);
    expect(openDialog(view)).toBe(dialog);
    await setText(area, ' Phone off ');
    const form = requiredElement<HTMLFormElement>(dialog, 'form');
    await act(async () => { form.requestSubmit(); form.requestSubmit(); });
    await settle();
    // While the note is being sent, a second submit sends nothing and a browser close reopens the dialog.
    await act(async () => dialog.close());
    expect(dialog.open).toBe(true);
    await act(async () => answer.resolve(Response.json(failedByStaff(adminUser.username))));
    await settle();
    expect(commands(requests)).toEqual([{ path: `${detailPath}/failed`, method: 'POST', body: '{"version":3,"note":"Phone off"}' }]);
    expect(openDialog(view)).toBeNull();
    expect(polite(view)).toBe('Failed attempt recorded.');
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
    expect(pageButtons(view)).toEqual(['Arrange retry', 'Record return', 'Record cancellation request']);
    expect(card(view)!.textContent).toContain(`Last attempt failed · ${formatDateTime(failedAt)} · “Phone off”`);
  });

  it('keeps the dialog open with the note after a 400, and returns focus to the button on Back', async () => {
    const { view } = await mount(server(outOf(false), () => apiErrorResponse(400, 'INVALID_REQUEST')));
    await click(button(card(view)!, 'Record failed attempt'));
    await setText(requiredElement<HTMLTextAreaElement>(openDialog(view)!, 'textarea'), 'Phone off');
    await click(button(openDialog(view)!, 'Record failed attempt'));
    expect(requiredElement<HTMLTextAreaElement>(openDialog(view)!, 'textarea').value).toBe('Phone off');
    expect(requiredElement(openDialog(view)!, '.field-error').textContent).toBe('Check the note and try again.');
    await click(button(openDialog(view)!, 'Back'));
    expect(document.activeElement).toBe(button(card(view)!, 'Record failed attempt'));
  });

  it('reloads once after a lost answer and says it went through when this user recorded it', async () => {
    const { view, requests } = await mount(server(outOf(false), () => Promise.reject(new TypeError('network')),
      () => failedByStaff(adminUser.username)));
    await click(button(card(view)!, 'Record failed attempt'));
    await setText(requiredElement<HTMLTextAreaElement>(openDialog(view)!, 'textarea'), 'Phone off');
    await click(button(openDialog(view)!, 'Record failed attempt'));
    expect(commands(requests)).toHaveLength(1);
    expect(requiredElement(view, '[role="alert"]').textContent).toBe('Your change went through.');
    expect(openDialog(view)).toBeNull();
  });
});
