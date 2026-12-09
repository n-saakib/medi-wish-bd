// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DeliveryOrderList } from '../src/delivery/DeliveryOrderList';
import { apiErrorResponse, deferred, deliveryOrderBody, signedInUser } from './fakeApi';
import { createSessionSource, renderWithSession, requiredElement, settle, unmountAll } from './renderWithSession';

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/delivery' }));

// jsdom has no modal dialogs; these keep `open` in step and fire `close` as the browser does.
beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value(this: HTMLDialogElement) {
    if (!this.open) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  } });
});
afterEach(async () => { await unmountAll(); router.replace.mockClear(); });

type Item = ReturnType<typeof deliveryOrderBody>;
const rider = { ...signedInUser, username: 'rider.one', role: 'DELIVERY_PERSON' } as const;
const first = deliveryOrderBody(1);
const waiting: Item = { ...deliveryOrderBody(2), pickupAllowed: false,
  lines: [{ name: 'Seclo 20', saleUnit: 'Strip of 14 capsules', quantity: 1 }, ...deliveryOrderBody(2).lines] };
const outOf = (item: Item): Item => ({ ...item, version: item.version + 1, status: 'OUT_FOR_DELIVERY', pickupAllowed: false });
const page = (items: unknown[], number = 0) => ({ items, page: number, size: 20, totalItems: items.length });
const pickupPath = `/api/delivery/orders/${first.id}/pickup`;

type Lists = { READY_FOR_DELIVERY: () => Item[]; OUT_FOR_DELIVERY: () => Item[] };

async function mount(lists: Lists, pickup: () => Response | Promise<Response> = () => Response.json(outOf(first)),
  user: typeof rider | typeof signedInUser = rider) {
  const requests: { path: string; method: string; body?: string }[] = [];
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue({ user, staff: false }),
    authenticatedFetch: async (path, init, read) => {
      requests.push({ path, method: init.method ?? 'GET', ...(init.body ? { body: String(init.body) } : {}) });
      const status = new URL(path, 'https://api.example.test').searchParams.get('status') as keyof Lists | null;
      return read(await (status ? Response.json(page(lists[status]())) : pickup()));
    },
  });
  const view = await renderWithSession(createElement('main', null, createElement(DeliveryOrderList)), source);
  await settle();
  return { view, requests };
}

/** Like `mount`, but the lists are paged by 20 from live arrays; `pickup` answers with the request's path. */
async function mountPaged(ready: Item[], out: Item[], pickup: (path: string) => Response | Promise<Response>,
  firstReady: Item[] = ready) {
  const requests: { path: string; method: string }[] = [];
  let reads = 0;
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue({ user: rider, staff: false }),
    authenticatedFetch: async (path, init, read) => {
      requests.push({ path, method: init.method ?? 'GET' });
      const url = new URL(path, 'https://api.example.test');
      const status = url.searchParams.get('status');
      if (!status) return read(await pickup(path));
      const pageNumber = Number(url.searchParams.get('page'));
      // The first Ready read may show a list that then changes, as when another Order left meanwhile.
      const items = status === 'READY_FOR_DELIVERY' ? (reads++ === 0 ? firstReady : ready) : out;
      return read(Response.json({ items: items.slice(pageNumber * 20, pageNumber * 20 + 20), page: pageNumber, size: 20,
        totalItems: items.length }));
    },
  });
  const view = await renderWithSession(createElement('main', null, createElement(DeliveryOrderList)), source);
  await settle();
  return { view, requests };
}

const button = (container: ParentNode, name: string) =>
  [...container.querySelectorAll('button')].find((candidate) => candidate.textContent === name) as HTMLButtonElement;
const cards = (view: HTMLElement) => [...view.querySelectorAll<HTMLElement>('article.delivery-card')];
const openDialog = (view: HTMLElement) => view.querySelector<HTMLDialogElement>('dialog[open]');
const click = async (target: HTMLElement) => { await act(async () => { target.focus(); target.click(); }); await settle(); };
const polite = (view: HTMLElement) => requiredElement(view, 'div[role="status"]').textContent;
const lists = (requests: { path: string }[]) => requests.filter((request) => request.path.includes('?')).map((request) => request.path);

async function pickUp(view: HTMLElement) {
  await click(button(cards(view)[0], 'Picked up'));
  await click(button(openDialog(view)!, 'Picked up'));
}

describe('My deliveries (Ticket 40 U-F5)', () => {
  it('sends a Customer to the account page without reading the list', async () => {
    const { view, requests } = await mount({ READY_FOR_DELIVERY: () => [], OUT_FOR_DELIVERY: () => [] }, undefined, signedInUser);
    expect(router.replace).toHaveBeenCalledWith('/account');
    expect(requests).toEqual([]);
    expect(view.querySelector('h1')).toBeNull();
  });

  it('shows the Ready tab first with each card\'s contact, products, cash and pickup control', async () => {
    const { view, requests } = await mount({ READY_FOR_DELIVERY: () => [first, waiting], OUT_FOR_DELIVERY: () => [] });
    expect(lists(requests)).toEqual(['/api/delivery/orders?status=READY_FOR_DELIVERY&page=0']);
    expect(requiredElement(view, 'h1').textContent).toBe('My deliveries');
    const tabs = [...view.querySelectorAll('.pill-tabs button')];
    expect(tabs.map((tab) => [tab.textContent, tab.getAttribute('aria-pressed')]))
      .toEqual([['Ready to pick up', 'true'], ['On the way', 'false']]);
    const [card, other] = cards(view);
    expect(requiredElement(card, '.card-head').textContent).toBe(`${first.trackingNumber}Ready for delivery`);
    expect(requiredElement(card, 'a[href^="tel:"]').getAttribute('href')).toBe('tel:01712345678');
    expect(requiredElement(card, 'a[href^="tel:"]').textContent).toBe('01712345678');
    expect(requiredElement(card, '.addr').textContent).toBe('House 12, Road 5, Dhaka');
    expect(requiredElement<HTMLDetailsElement>(card, 'details').open).toBe(false);
    expect(requiredElement(card, 'summary').textContent).toBe('1 product');
    expect(requiredElement(card, 'details li').textContent).toBe('Napa Extra 500 · Strip of 10 tablets × 2');
    expect(requiredElement(card, '.panel-tint').textContent).toBe('Cash to collect৳71.25');
    expect(button(card, 'Picked up').className).toBe('btn btn-primary');
    expect(requiredElement(other, 'summary').textContent).toBe('2 products');
    expect(button(other, 'Picked up')).toBeUndefined();
    expect(other.textContent).toContain('Not ready for pickup yet. Check with the store.');
    expect(other.textContent).not.toMatch(/review/i);
  });

  it('shows On the way without pickup controls, and each tab\'s empty state', async () => {
    const { view, requests } = await mount({ READY_FOR_DELIVERY: () => [], OUT_FOR_DELIVERY: () => [outOf(first)] });
    expect(view.textContent).toContain('Nothing to pick up.');
    await click(button(view, 'On the way'));
    expect(lists(requests).at(-1)).toBe('/api/delivery/orders?status=OUT_FOR_DELIVERY&page=0');
    expect(button(view, 'On the way').getAttribute('aria-pressed')).toBe('true');
    expect(requiredElement(cards(view)[0], '.chip').textContent).toBe('Out for delivery');
    expect(cards(view)[0].querySelector('button')).toBeNull();
    expect(cards(view)[0].textContent).not.toContain('Not ready for pickup yet');
  });

  it('picks up once with the version, then reloads Ready, focuses the heading and says Picked up', async () => {
    let picked = false;
    const answer = deferred<Response>();
    const { view, requests } = await mount({ READY_FOR_DELIVERY: () => picked ? [] : [first], OUT_FOR_DELIVERY: () => [] },
      () => answer.promise);
    await click(button(cards(view)[0], 'Picked up'));
    const dialog = openDialog(view)!;
    expect(requiredElement(dialog, 'h2').textContent).toBe('Picked up this parcel?');
    expect(dialog.textContent).toContain(`Confirm you have the parcel for ${first.trackingNumber}.`);
    const confirm = button(dialog, 'Picked up');
    await act(async () => { confirm.click(); confirm.click(); });
    expect(confirm.disabled).toBe(true);
    picked = true;
    await act(async () => answer.resolve(Response.json(outOf(first))));
    await settle();
    expect(requests.filter((request) => request.method === 'POST'))
      .toEqual([{ path: pickupPath, method: 'POST', body: '{"version":2}' }]);
    expect(lists(requests)).toEqual(Array(2).fill('/api/delivery/orders?status=READY_FOR_DELIVERY&page=0'));
    expect(openDialog(view)).toBeNull();
    expect(polite(view)).toBe('Picked up.');
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
    expect(view.textContent).toContain('Nothing to pick up.');
  });

  it('closes on Back or Escape without a request and returns focus to the card\'s Picked up', async () => {
    const { view, requests } = await mount({ READY_FOR_DELIVERY: () => [first], OUT_FOR_DELIVERY: () => [] });
    await click(button(cards(view)[0], 'Picked up'));
    await click(button(openDialog(view)!, 'Back'));
    expect(openDialog(view)).toBeNull();
    expect(document.activeElement).toBe(button(cards(view)[0], 'Picked up'));
    await click(button(cards(view)[0], 'Picked up'));
    await act(async () => { openDialog(view)!.dispatchEvent(new Event('cancel', { cancelable: true })); });
    await settle();
    expect(openDialog(view)).toBeNull();
    expect(document.activeElement).toBe(button(cards(view)[0], 'Picked up'));
    expect(requests.filter((request) => request.method === 'POST')).toEqual([]);
  });

  it.each([
    ['404', () => apiErrorResponse(404, 'NOT_FOUND'), [] as Item[], [] as Item[], 'This order is no longer assigned to you.'],
    ['409 while still Ready', () => apiErrorResponse(409, 'STALE_UPDATE'), [first], [], 'This order changed. Check it and try again.'],
    ['409 once On the way', () => apiErrorResponse(409, 'STALE_UPDATE'), [], [outOf(first)], 'Picked up.'],
    ['lost answer once On the way', () => Promise.reject(new TypeError('network')), [], [outOf(first)], 'Picked up.'],
    ['lost answer once gone', () => Promise.reject(new TypeError('network')), [], [], 'This order is no longer assigned to you.'],
  ])('after a %s reloads Ready first and tells the outcome politely', async (_, pickup, ready, out, copy) => {
    let picked = false;
    const { view, requests } = await mount({ READY_FOR_DELIVERY: () => picked ? ready : [first], OUT_FOR_DELIVERY: () => out },
      () => { picked = true; return pickup(); });
    await pickUp(view);
    expect(lists(requests)[1]).toBe('/api/delivery/orders?status=READY_FOR_DELIVERY&page=0');
    expect(polite(view)).toBe(copy);
    expect(view.querySelector('[role="alert"]')).toBeNull();
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
  });

  it('announces a repeated outcome again: the status clears when the next pickup starts, then says Picked up. again', async () => {
    const second = deliveryOrderBody(2);
    const ready = [first, second];
    const answer = deferred<Response>();
    let hold = false;
    const { view } = await mountPaged(ready, [], (path) => {
      const item = path.includes(first.id) ? first : second;
      ready.splice(ready.indexOf(item), 1);
      return hold ? answer.promise : Response.json(outOf(item));
    });
    await pickUp(view);
    expect(polite(view)).toBe('Picked up.');
    hold = true;
    await click(button(cards(view)[0], 'Picked up'));
    await click(button(openDialog(view)!, 'Picked up'));
    expect(polite(view)).toBe('');
    await act(async () => answer.resolve(Response.json(outOf(second))));
    await settle();
    expect(polite(view)).toBe('Picked up.');
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
  });

  it('does not claim the Order is no longer assigned when it may be on another Ready page', async () => {
    const others = Array.from({ length: 21 }, (_, index) => deliveryOrderBody(index + 10));
    const { view } = await mountPaged(others, [], () => Promise.reject(new TypeError('network')), [first, ...others]);
    await pickUp(view);
    expect(polite(view)).toBe('This order changed. Check it and try again.');
  });

  it('does not claim the Order is no longer assigned when the On the way pages read do not cover all of them', async () => {
    const out = Array.from({ length: 101 }, (_, index) => outOf(deliveryOrderBody(index + 10)));
    const { view, requests } = await mountPaged([], out, () => Promise.reject(new TypeError('network')), [first]);
    await pickUp(view);
    expect(lists(requests).filter((path) => path.includes('OUT_FOR_DELIVERY'))).toHaveLength(5);
    expect(polite(view)).toBe('This order changed. Check it and try again.');
  });

  it('does not claim the Order is no longer assigned from an emptied later Ready page', async () => {
    const all = Array.from({ length: 21 }, (_, index) => deliveryOrderBody(index + 1));
    const { view } = await mountPaged(all, [], () => { all.splice(0, 1); return Promise.reject(new TypeError('network')); });
    await click(button(view, 'Next'));
    await pickUp(view);
    expect(polite(view)).toBe('This order changed. Check it and try again.');
  });

  it('still says Picked up when the pickup went through but the Ready reload failed', async () => {
    let readyReads = 0;
    const source = createSessionSource({
      restoreSession: vi.fn().mockResolvedValue({ user: rider, staff: false }),
      authenticatedFetch: async (path, _init, read) => {
        if (!path.includes('?')) return read(Response.json(outOf(first)));
        return read(++readyReads === 1 ? Response.json(page([first])) : apiErrorResponse(500, 'INTERNAL_ERROR'));
      },
    });
    const view = await renderWithSession(createElement('main', null, createElement(DeliveryOrderList)), source);
    await settle();
    await pickUp(view);
    expect(polite(view)).toBe('Picked up.');
    expect(requiredElement(view, '[role="alert"]').textContent).toBe('The request could not be completed.');
  });

  it('reloads the previous page, not a blank list, after the last card of a later Ready page is picked up', async () => {
    const all = Array.from({ length: 21 }, (_, index) => deliveryOrderBody(index + 1));
    const last = all[20];
    const { view, requests } = await mountPaged(all, [], () => { all.pop(); return Response.json(outOf(last)); });
    await click(button(view, 'Next'));
    expect(cards(view)).toHaveLength(1);
    await pickUp(view);
    expect(lists(requests).slice(-2)).toEqual(['/api/delivery/orders?status=READY_FOR_DELIVERY&page=1',
      '/api/delivery/orders?status=READY_FOR_DELIVERY&page=0']);
    expect(polite(view)).toBe('Picked up.');
    expect(cards(view)).toHaveLength(20);
  });

  it('shows the failure with Try again after a lost answer when the Order is still Ready, and Try again only reloads', async () => {
    const { view, requests } = await mount({ READY_FOR_DELIVERY: () => [first], OUT_FOR_DELIVERY: () => [] },
      () => Promise.reject(new TypeError('network')));
    await pickUp(view);
    expect(requiredElement(view, '[role="alert"]').textContent).toBe('The request could not be completed.');
    expect(cards(view)).toHaveLength(1);
    await click(button(view, 'Try again'));
    expect(view.querySelector('[role="alert"]')).toBeNull();
    expect(lists(requests)).toEqual(Array(3).fill('/api/delivery/orders?status=READY_FOR_DELIVERY&page=0'));
    expect(requests.filter((request) => request.method === 'POST')).toHaveLength(1);
  });

  it('shows a failed list with Try again', async () => {
    let reads = 0;
    const requests: string[] = [];
    const source = createSessionSource({
      restoreSession: vi.fn().mockResolvedValue({ user: rider, staff: false }),
      authenticatedFetch: async (path, _init, read) => {
        requests.push(path);
        return read(++reads === 1 ? apiErrorResponse(500, 'INTERNAL_ERROR') : Response.json(page([first])));
      },
    });
    const view = await renderWithSession(createElement('main', null, createElement(DeliveryOrderList)), source);
    await settle();
    expect(document.activeElement).toBe(requiredElement(view, '[role="alert"]'));
    await click(button(view, 'Try again'));
    expect(requests).toHaveLength(2);
    expect(cards(view)).toHaveLength(1);
  });
});
