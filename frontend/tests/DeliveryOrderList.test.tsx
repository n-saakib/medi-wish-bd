// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DeliveryOrderList } from '../src/delivery/DeliveryOrderList';
import { formatDateTime } from '../src/lib/dateTime';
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

/**
 * The page opens on To deliver (Ticket 41 D17). The Ticket 40 tests are about Ready to pick up, so by default the helpers
 * open that tab and forget the first To deliver read, leaving `requests` as the Ticket 40 tests counted them.
 */
async function openReady(view: HTMLElement, requests: unknown[]) {
  const tab = [...view.querySelectorAll<HTMLButtonElement>('.pill-tabs button')].find((candidate) => candidate.textContent === 'Ready to pick up');
  if (!tab) return;
  const before = requests.length;
  await act(async () => { tab.click(); });
  await settle();
  requests.splice(0, before);
}

async function mount(lists: Lists, pickup: () => Response | Promise<Response> = () => Response.json(outOf(first)),
  user: typeof rider | typeof signedInUser = rider, tab: 'ready' | 'out' = 'ready') {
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
  if (tab === 'ready') await openReady(view, requests);
  return { view, requests };
}

/** Like `mount`, but the lists are paged by 20 from live arrays; `pickup` answers with the request's path. */
async function mountPaged(ready: Item[], out: Item[], pickup: (path: string, body?: string) => Response | Promise<Response>,
  firstReady: Item[] = ready, tab: 'ready' | 'out' = 'ready') {
  const requests: { path: string; method: string; body?: string }[] = [];
  let reads = 0;
  const source = createSessionSource({
    restoreSession: vi.fn().mockResolvedValue({ user: rider, staff: false }),
    authenticatedFetch: async (path, init, read) => {
      requests.push({ path, method: init.method ?? 'GET', ...(init.body ? { body: String(init.body) } : {}) });
      const url = new URL(path, 'https://api.example.test');
      const status = url.searchParams.get('status');
      if (!status) return read(await pickup(path, init.body ? String(init.body) : undefined));
      const pageNumber = Number(url.searchParams.get('page'));
      // The first Ready read may show a list that then changes, as when another Order left meanwhile.
      const items = status === 'READY_FOR_DELIVERY' ? (reads++ === 0 ? firstReady : ready) : out;
      return read(Response.json({ items: items.slice(pageNumber * 20, pageNumber * 20 + 20), page: pageNumber, size: 20,
        totalItems: items.length }));
    },
  });
  const view = await renderWithSession(createElement('main', null, createElement(DeliveryOrderList)), source);
  await settle();
  if (tab === 'ready') await openReady(view, requests);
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

  it('shows Ready to pick up with each card\'s contact, products, cash and pickup control', async () => {
    const { view, requests } = await mount({ READY_FOR_DELIVERY: () => [first, waiting], OUT_FOR_DELIVERY: () => [] });
    expect(lists(requests)).toEqual(['/api/delivery/orders?status=READY_FOR_DELIVERY&page=0']);
    expect(requiredElement(view, 'h1').textContent).toBe('My deliveries');
    const tabs = [...view.querySelectorAll('.pill-tabs button')];
    expect(tabs.map((tab) => [tab.textContent, tab.getAttribute('aria-pressed')]))
      .toEqual([['To deliver', 'false'], ['Ready to pick up', 'true']]);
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
        if (path.includes('OUT_FOR_DELIVERY')) return read(Response.json(page([])));
        return read(++readyReads === 1 ? Response.json(page([first])) : apiErrorResponse(500, 'INTERNAL_ERROR'));
      },
    });
    const view = await renderWithSession(createElement('main', null, createElement(DeliveryOrderList)), source);
    await settle();
    await openReady(view, []);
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
        return read(++reads === 1 ? apiErrorResponse(500, 'INTERNAL_ERROR') : Response.json(page([outFirst])));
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

const attempt = { at: '2026-12-08T08:15:00Z', note: 'Synthetic: nobody home' };
const outFirst = outOf(first);
const retried: Item = { ...outOf(deliveryOrderBody(3)), previousAttempt: attempt };
const deliveredOf = (item: Item): Item => ({ ...item, status: 'DELIVERED', version: item.version + 1 });
const failedOf = (item: Item, note: string): Item => ({ ...item, status: 'FAILED_DELIVERY', version: item.version + 1,
  previousAttempt: { at: '2026-12-09T08:00:00Z', note } });
const deliveredPath = `/api/delivery/orders/${first.id}/delivered`;
const failedPath = `/api/delivery/orders/${first.id}/failed`;
const outList = '/api/delivery/orders?status=OUT_FOR_DELIVERY&page=0';
const posts = (requests: { method: string }[]) => requests.filter((request) => request.method === 'POST');
const setText = (area: HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
  area.dispatchEvent(new Event('input', { bubbles: true }));
});

async function fail(view: HTMLElement, note = 'Nobody home') {
  await click(button(cards(view)[0], 'Couldn\'t deliver'));
  await setText(requiredElement<HTMLTextAreaElement>(openDialog(view)!, 'textarea'), note);
  await click(button(openDialog(view)!, 'Record failed attempt'));
}
async function deliver(view: HTMLElement) {
  await click(button(cards(view)[0], 'Delivered'));
  await click(button(openDialog(view)!, 'Confirm delivered'));
}

describe('To deliver (Ticket 41 U-F3)', () => {
  it('opens on To deliver with Delivered as the one primary, Couldn\'t deliver beside it, and Retry with the previous attempt', async () => {
    const { view, requests } = await mount({ READY_FOR_DELIVERY: () => [], OUT_FOR_DELIVERY: () => [outFirst, retried] },
      undefined, rider, 'out');
    expect(lists(requests)).toEqual([outList]);
    expect([...view.querySelectorAll('.pill-tabs button')].map((tab) => [tab.textContent, tab.getAttribute('aria-pressed')]))
      .toEqual([['To deliver', 'true'], ['Ready to pick up', 'false']]);
    const [plain, again] = cards(view);
    expect(requiredElement(plain, '.card-head').textContent).toBe(`${first.trackingNumber}Out for delivery`);
    expect(plain.querySelector('.chip-danger')).toBeNull();
    expect([...plain.querySelectorAll('p')].some((line) => line.textContent?.startsWith('Previous attempt'))).toBe(false);
    expect(button(plain, 'Delivered').className).toBe('btn btn-primary');
    expect(button(plain, 'Couldn\'t deliver').className).toBe('btn btn-danger-outline');
    expect(plain.querySelectorAll('.btn-primary')).toHaveLength(1);
    expect(button(plain, 'Picked up')).toBeUndefined();
    const chip = requiredElement(again, '.chip-danger');
    expect([chip.textContent, chip.className]).toEqual(['Retry', 'chip chip-danger']);
    expect([...again.querySelectorAll('p')].find((line) => line.textContent?.startsWith('Previous attempt'))?.textContent)
      .toBe(`Previous attempt ${formatDateTime(attempt.at)}: “${attempt.note}”`);
    // As designed, the line opens the card body, and a long unbroken note wraps (review-reason) instead of overflowing.
    const line = requiredElement(again, '.card-body').firstElementChild!;
    expect(line.textContent?.startsWith('Previous attempt')).toBe(true);
    expect(line.classList.contains('review-reason')).toBe(true);
  });

  it('says what each tab is empty of', async () => {
    const { view } = await mount({ READY_FOR_DELIVERY: () => [], OUT_FOR_DELIVERY: () => [] }, undefined, rider, 'out');
    expect(view.textContent).toContain('Nothing to deliver.');
    await click(button(view, 'Ready to pick up'));
    expect(view.textContent).toContain('Nothing to pick up.');
  });

  it('confirms Delivered once with the version, reloads To deliver, focuses the heading and says Marked delivered.', async () => {
    let done = false;
    const answer = deferred<Response>();
    const { view, requests } = await mount({ READY_FOR_DELIVERY: () => [], OUT_FOR_DELIVERY: () => done ? [] : [outFirst] },
      () => answer.promise, rider, 'out');
    await click(button(cards(view)[0], 'Delivered'));
    const dialog = openDialog(view)!;
    expect(requiredElement(dialog, 'h2').textContent).toBe('Confirm delivery');
    expect(dialog.textContent).toContain(`${first.trackingNumber} handed to the customer.`);
    expect(dialog.querySelectorAll('input, textarea, select')).toHaveLength(0);
    const confirm = button(dialog, 'Confirm delivered');
    await act(async () => { confirm.click(); confirm.click(); });
    expect(confirm.disabled).toBe(true);
    done = true;
    await act(async () => answer.resolve(Response.json(deliveredOf(outFirst))));
    await settle();
    expect(posts(requests)).toEqual([{ path: deliveredPath, method: 'POST', body: '{"version":3}' }]);
    expect(lists(requests)).toEqual([outList, outList]);
    expect(openDialog(view)).toBeNull();
    expect(polite(view)).toBe('Marked delivered.');
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
    expect(view.textContent).toContain('Nothing to deliver.');
  });

  it.each(['Delivered', 'Couldn\'t deliver'])('closes %s on Back or Escape without a request and returns focus to its card button', async (name) => {
    const { view, requests } = await mount({ READY_FOR_DELIVERY: () => [], OUT_FOR_DELIVERY: () => [outFirst] },
      undefined, rider, 'out');
    await click(button(cards(view)[0], name));
    await click(button(openDialog(view)!, 'Back'));
    expect(openDialog(view)).toBeNull();
    expect(document.activeElement).toBe(button(cards(view)[0], name));
    await click(button(cards(view)[0], name));
    await act(async () => { openDialog(view)!.dispatchEvent(new Event('cancel', { cancelable: true })); });
    await settle();
    expect(openDialog(view)).toBeNull();
    expect(document.activeElement).toBe(button(cards(view)[0], name));
    expect(posts(requests)).toEqual([]);
  });

  it('asks for a short note: an invalid one shows its inline error linked to the field and sends nothing', async () => {
    const { view, requests } = await mount({ READY_FOR_DELIVERY: () => [], OUT_FOR_DELIVERY: () => [outFirst] },
      undefined, rider, 'out');
    await click(button(cards(view)[0], 'Couldn\'t deliver'));
    const dialog = openDialog(view)!;
    expect(requiredElement(dialog, 'h2').textContent).toBe('Couldn\'t deliver');
    const area = requiredElement<HTMLTextAreaElement>(dialog, 'textarea');
    expect(requiredElement(dialog, `label[for="${area.id}"]`).textContent).toBe('Short note for the team');
    expect(area.maxLength).toBe(500);
    for (const [note, message] of [
      ['', 'Write a short note.'], ['   ', 'Write a short note.'],
      ['stock\tcheck', 'Remove tabs and other special characters from the note.'],
      ['a\uD83Db', 'Remove tabs and other special characters from the note.'],
      ['x'.repeat(501), 'Shorten the note to 500 characters or fewer.'],
    ]) {
      await setText(area, note);
      await click(button(dialog, 'Record failed attempt'));
      const error = requiredElement(dialog, '.field-error');
      expect(error.textContent).toBe(message);
      expect(error.getAttribute('role')).toBe('alert');
      expect(area.getAttribute('aria-describedby')).toBe(error.id);
      expect(openDialog(view)).toBe(dialog);
    }
    expect(posts(requests)).toEqual([]);
  });

  it('records a failed attempt with the stripped note, reloads To deliver and says Failed attempt recorded.', async () => {
    let done = false;
    const { view, requests } = await mount({ READY_FOR_DELIVERY: () => [], OUT_FOR_DELIVERY: () => done ? [] : [outFirst] },
      () => { done = true; return Response.json(failedOf(outFirst, 'Nobody home')); }, rider, 'out');
    await fail(view, '  Nobody home \n');
    expect(posts(requests)).toEqual([{ path: failedPath, method: 'POST', body: '{"version":3,"note":"Nobody home"}' }]);
    expect(openDialog(view)).toBeNull();
    expect(polite(view)).toBe('Failed attempt recorded.');
    expect(document.activeElement).toBe(requiredElement(view, 'h1'));
    expect(JSON.stringify(requests)).not.toContain('Previous attempt');
  });

  it('keeps the dialog open with the note and an inline error after a 400, and reads nothing again', async () => {
    const { view, requests } = await mount({ READY_FOR_DELIVERY: () => [], OUT_FOR_DELIVERY: () => [outFirst] },
      () => apiErrorResponse(400, 'INVALID_REQUEST'), rider, 'out');
    await fail(view);
    const dialog = openDialog(view)!;
    expect(requiredElement<HTMLTextAreaElement>(dialog, 'textarea').value).toBe('Nobody home');
    expect(requiredElement(dialog, '.field-error').textContent).toBe('Check the note and try again.');
    expect(lists(requests)).toEqual([outList]);
    expect(polite(view)).toBe('');
  });

  it('rejects an answer for another status or version as an invalid response and judges by the list', async () => {
    const { view } = await mount({ READY_FOR_DELIVERY: () => [], OUT_FOR_DELIVERY: () => [outFirst] },
      () => Response.json({ ...deliveredOf(outFirst), status: 'FAILED_DELIVERY' }), rider, 'out');
    await deliver(view);
    expect(requiredElement(view, '[role="alert"]').textContent).toBe('The service returned an invalid response.');
    expect(polite(view)).toBe('');
    expect(cards(view)).toHaveLength(1);
  });

  describe.each([['Delivered', deliver], ['Couldn\'t deliver', fail]] as const)('after %s is refused or lost', (_, perform) => {
    const gone = (out: Item[]) => out.splice(0);
    const other = (out: Item[], item: Item) => out.splice(0, out.length, item);
    it.each([
      ['a 404', () => apiErrorResponse(404, 'NOT_FOUND'), () => undefined, 'This order is no longer assigned to you.'],
      ['a 409 once the Order left the list', () => apiErrorResponse(409, 'STALE_UPDATE'), gone, 'This order was already updated.'],
      ['a 409 with the Order at another version', () => apiErrorResponse(409, 'STALE_UPDATE'),
        (out: Item[]) => other(out, { ...outFirst, version: 5 }), 'This order changed. Check it and try again.'],
      ['a lost answer once the Order left the list', () => Promise.reject(new TypeError('network')), gone,
        'This order was already updated.'],
      ['a lost answer with a retry already back out', () => Promise.reject(new TypeError('network')),
        (out: Item[]) => other(out, { ...outFirst, version: 7, previousAttempt: attempt }), 'This order changed. Check it and try again.'],
    ])('tells the outcome politely and sends no second command after %s', async (__, answer, change, copy) => {
      const out = [outFirst];
      const { view, requests } = await mountPaged([], out, () => { change(out); return answer(); }, [], 'out');
      await perform(view);
      expect(polite(view)).toBe(copy);
      expect(view.querySelector('[role="alert"]')).toBeNull();
      expect(document.activeElement).toBe(requiredElement(view, 'h1'));
      expect(posts(requests)).toHaveLength(1);
    });

    it('shows the failure with Try again, not "changed", after a lost answer with the Order still at the sent version', async () => {
      const out = [outFirst];
      const { view, requests } = await mountPaged([], out, () => Promise.reject(new TypeError('network')), [], 'out');
      await perform(view);
      expect(requiredElement(view, '[role="alert"]').textContent).toBe('The request could not be completed.');
      expect(polite(view)).toBe('');
      await click(button(view, 'Try again'));
      expect(view.querySelector('[role="alert"]')).toBeNull();
      expect(posts(requests)).toHaveLength(1);
    });

    it('says "changed", never "already updated", when the pages read do not cover all of To deliver', async () => {
      const out = [outFirst];
      const crowd = Array.from({ length: 101 }, (_, index) => outOf(deliveryOrderBody(index + 10)));
      const { view, requests } = await mountPaged([], out, () => { out.splice(0, out.length, ...crowd);
        return Promise.reject(new TypeError('network')); }, [], 'out');
      await perform(view);
      expect(lists(requests).filter((path) => path.includes('OUT_FOR_DELIVERY'))).toHaveLength(7);
      expect(polite(view)).toBe('This order changed. Check it and try again.');
    });
  });

  it('reads the new last page, not a blank one, after the last card of a later page is recorded', async () => {
    const all = Array.from({ length: 21 }, (_, index) => outOf(deliveryOrderBody(index + 1)));
    const last = all[20];
    const { view, requests } = await mountPaged([], all, () => { all.pop(); return Response.json(deliveredOf(last)); }, [], 'out');
    await click(button(view, 'Next'));
    expect(cards(view)).toHaveLength(1);
    await click(button(cards(view)[0], 'Delivered'));
    await click(button(openDialog(view)!, 'Confirm delivered'));
    expect(lists(requests).slice(-2)).toEqual(['/api/delivery/orders?status=OUT_FOR_DELIVERY&page=1',
      '/api/delivery/orders?status=OUT_FOR_DELIVERY&page=0']);
    expect(polite(view)).toBe('Marked delivered.');
    expect(cards(view)).toHaveLength(20);
  });
});

describe('Cancellation requested (Ticket 43 U-F5)', () => {
  const requested: Item = { ...outFirst, version: 5, cancellationRequested: true };
  const warning = 'Cancellation requested. Support will call you. Deliver only if they tell you to; otherwise return the parcel.';

  it('replaces the Out chip with Cancel requested, shows the warning and makes Delivered secondary, still sending', async () => {
    const { view, requests } = await mount({ READY_FOR_DELIVERY: () => [], OUT_FOR_DELIVERY: () => [requested, retried] },
      () => Response.json({ ...deliveredOf(requested), cancellationRequested: false }), rider, 'out');
    const [flagged, plain] = cards(view);
    const chip = requiredElement(flagged, '.card-head .chip');
    expect([chip.textContent, chip.className]).toEqual(['Cancel requested', 'chip chip-warn']);
    expect(flagged.textContent).not.toContain('Out for delivery');
    expect(requiredElement(flagged, '.alert').textContent).toBe(warning);
    expect(button(flagged, 'Delivered').className).toBe('btn btn-secondary');
    expect(flagged.querySelectorAll('.btn-primary')).toHaveLength(0);
    expect(plain.querySelector('.alert-warn')).toBeNull();
    expect(button(plain, 'Delivered').className).toBe('btn btn-primary');
    await click(button(flagged, 'Delivered'));
    await click(button(openDialog(view)!, 'Confirm delivered'));
    expect(posts(requests)).toEqual([{ path: `/api/delivery/orders/${first.id}/delivered`, method: 'POST', body: '{"version":5}' }]);
  });

  it('says changed once a request arrives meanwhile, and already updated after staff recorded the return', async () => {
    for (const [change, copy] of [
      [(out: Item[]) => out.splice(0, out.length, requested), 'This order changed. Check it and try again.'],
      [(out: Item[]) => out.splice(0), 'This order was already updated.'],
    ] as const) {
      const out = [outFirst];
      const { view } = await mountPaged([], out, () => { change(out); return apiErrorResponse(409, 'STALE_UPDATE'); }, [], 'out');
      await deliver(view);
      expect(polite(view)).toBe(copy);
      if (out.length > 0) {
        const [flagged] = cards(view);
        expect(requiredElement(flagged, '.card-head .chip').textContent).toBe('Cancel requested');
        expect(requiredElement(flagged, '.alert').textContent).toBe(warning);
      }
      await unmountAll();
    }
  });
});
