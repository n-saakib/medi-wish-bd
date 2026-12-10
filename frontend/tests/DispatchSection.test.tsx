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
const base = { ...staffOrderBody(9), guestAccess: null } as Body;
const confirmedAt = '2026-12-06T10:00:00Z';
const readyAt = '2026-12-06T10:30:00Z';
const confirmed: Body = { ...base, version: 1, status: 'CONFIRMED',
  history: [...base.history, { status: 'CONFIRMED', at: confirmedAt, actor: 'mod.one' }] };
const readyBy = (actor: string, person = 'rider.one', eligible = true): Body => ({ ...confirmed, version: 2,
  status: 'READY_FOR_DELIVERY', history: [...confirmed.history, { status: 'READY_FOR_DELIVERY', at: readyAt, actor }],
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
    expect(pageButtons(view)).toEqual(['Mark ready for delivery']);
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
    expect(pageButtons(view)).toEqual(['Change delivery person']);
    expect(history(view)).toEqual(['Placed · 6 Dec 2026, 3:15 pm', 'Confirmed · 6 Dec 2026, 4:00 pm · mod.one',
      `Ready for delivery · 6 Dec 2026, 4:30 pm · ${adminUser.username} (to rider.one)`]);
  });

  it('reloads after a 409 and says the Order changed', async () => {
    const { view, requests } = await mount(server(confirmed, () => apiErrorResponse(409, 'STALE_UPDATE'),
      () => readyBy('mod.one')));
    await markReady(view);
    expect(requests.filter((request) => request.path === detailPath)).toHaveLength(2);
    expect(requiredElement(view, '[role="alert"]').textContent).toBe(stale);
    expect(view.textContent).not.toContain('Order is ready for delivery.');
  });

  it.each([
    ['went through when this user marked it ready', () => readyBy(adminUser.username), 'Your change went through.'],
    ['changed when another user marked it ready', () => readyBy('mod.one'), stale],
    ['failed when it is still Confirmed', () => confirmed, 'The request could not be completed.'],
  ])('reloads once after a lost answer and says it %s', async (_, reloaded, copy) => {
    const { view, requests } = await mount(server(confirmed, () => Promise.reject(new TypeError('network')), reloaded));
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
      history: [...ready.history, { status: 'OUT_FOR_DELIVERY', at: '2026-12-06T11:00:00Z', actor: 'rider.one' }],
      assignments: [{ ...ready.assignments[0], deliveryPerson: null }] };
    const { view } = await mount(server(out, () => Response.json({})));
    expect(card(view)!.textContent).toBe('Delivery personrider.one');
    expect(pageButtons(view)).toEqual([]);
    expect(history(view).slice(2)).toEqual(['Ready for delivery · 6 Dec 2026, 4:30 pm · mod.one (to a former user)',
      'Out for delivery · 6 Dec 2026, 5:00 pm · rider.one']);
  });

  it('has no card on a Placed Order', async () => {
    const { view } = await mount(server(base, () => Response.json({})));
    expect(card(view)).toBeNull();
  });
});
