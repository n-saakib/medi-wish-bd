// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  markAccountPricesSeen, readAccountCart, reloadAccountCart, removeAccountLine, resetAccountCart, setAccountQuantity,
  syncAccountCart,
} from '../src/cart/accountCartStore';
import { addToCart, cartStorageKey, readMergeId, resetCartForTests } from '../src/cart/cartStore';
import { mergeNoticeKey, readMergeNotice, resetMergeNoticeForTests } from '../src/cart/mergeNotice';
import { accountCartRoutes, apiErrorResponse, deferred, flushTasks, type FakeCartProduct } from './fakeApi';

const idA = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01';
const idB = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e02';
const product = (name: string, price: string): FakeCartProduct => ({ name, saleUnit: 'Strip of 10 tablets', price });
const catalog = { [idA]: product('Cetrizol 10', '27.00'), [idB]: product('Napa', '12.00') };
const shown = (name: string, price: string) => ({ name, saleUnit: 'Strip of 10 tablets', price });
const quantities = () => Object.fromEntries((readAccountCart().lines ?? []).map((line) => [line.productId, line.quantity]));

let server: ReturnType<typeof accountCartRoutes>;

beforeEach(() => {
  sessionStorage.clear();
  resetCartForTests();
  resetMergeNoticeForTests();
  resetAccountCart();
  server = accountCartRoutes({ lines: [{ productId: idA, quantity: 2, seenPrice: '27.00' }], catalog });
});
afterEach(() => {
  resetAccountCart();
  vi.restoreAllMocks();
});

describe('sync (T24 U-F10–U-F16)', () => {
  it('T24 U-F10 without guest lines reads the cart once: loading, then ready', async () => {
    syncAccountCart(server, 1);
    expect(readAccountCart().status).toBe('loading');
    expect(readAccountCart().lines).toBeNull();
    await flushTasks();
    expect(server.requests.map((request) => `${request.method} ${request.path}`)).toEqual(['GET /api/user/me/cart']);
    expect(readAccountCart()).toMatchObject({ status: 'ready', generation: 1, pending: false, mergeFailed: false });
    expect(quantities()).toEqual({ [idA]: 2 });
  });

  it('T24 U-F11 with guest lines sends one merge with the stored id; on success the guest key goes and no GET follows', async () => {
    addToCart(idB, 3, shown('Napa', '12.00'));
    const mergeId = readMergeId();
    syncAccountCart(server, 1);
    await flushTasks();
    expect(server.requests).toEqual([{
      method: 'POST', path: '/api/user/me/cart/merges', body: { mergeId, lines: [{ productId: idB, quantity: 3 }] },
    }]);
    expect(sessionStorage.getItem(cartStorageKey)).toBeNull();
    expect(quantities()).toEqual({ [idA]: 2, [idB]: 3 });
    expect(sessionStorage.getItem(mergeNoticeKey)).toBeNull();
  });

  it('T24 U-F12 a version 1 guest cart gets a merge id saved before the request is sent', async () => {
    sessionStorage.setItem(cartStorageKey, JSON.stringify({
      v: 1, lines: [{ productId: idB, quantity: 1, seenPrice: '12.00', name: 'Napa', saleUnit: 'Strip of 10 tablets' }],
    }));
    resetCartForTests();
    let storedAtSend: unknown;
    server.intercept = () => {
      storedAtSend = JSON.parse(sessionStorage.getItem(cartStorageKey)!);
      return undefined;
    };
    syncAccountCart(server, 1);
    await flushTasks();
    const sent = server.requests[0].body as { mergeId: string };
    expect(storedAtSend).toMatchObject({ v: 2, mergeId: sent.mergeId });
    expect(sent.mergeId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('T24 U-F13 a failed merge keeps the guest key and its id, loads the cart, and Try again sends the same id', async () => {
    addToCart(idB, 1, shown('Napa', '12.00'));
    const mergeId = readMergeId();
    server.intercept = (method) => (method === 'POST' ? apiErrorResponse(503, 'INTERNAL_ERROR') : undefined);
    syncAccountCart(server, 1);
    await flushTasks();
    expect(readAccountCart()).toMatchObject({ status: 'ready', mergeFailed: true });
    expect(quantities()).toEqual({ [idA]: 2 });
    expect(readMergeId()).toBe(mergeId);
    expect(sessionStorage.getItem(cartStorageKey)).not.toBeNull();
    server.intercept = () => { throw new TypeError('Failed to fetch'); };
    reloadAccountCart();
    await flushTasks();
    expect(readAccountCart().mergeFailed).toBe(true);
    server.intercept = undefined;
    reloadAccountCart();
    await flushTasks();
    const merges = server.calls('POST').map((request) => (request.body as { mergeId: string }).mergeId);
    expect(merges).toEqual([mergeId, mergeId, mergeId]);
    expect(readAccountCart().mergeFailed).toBe(false);
    expect(sessionStorage.getItem(cartStorageKey)).toBeNull();
    expect(quantities()).toEqual({ [idA]: 2, [idB]: 1 });
  });

  it('a reload while the merge is on its way waits for it, so the merged lines are never replaced by an older read', async () => {
    addToCart(idB, 3, shown('Napa', '12.00'));
    const mergeId = readMergeId();
    const held = deferred<Response>();
    server.intercept = (method) => (method === 'POST' ? held.promise : undefined);
    syncAccountCart(server, 1);
    reloadAccountCart();
    await flushTasks();
    expect(server.calls('GET'), 'no read overtakes the merge').toEqual([]);
    server.intercept = undefined;
    held.resolve(server.answer('POST', '/api/user/me/cart/merges', { mergeId, lines: [{ productId: idB, quantity: 3 }] }));
    await flushTasks();
    expect(quantities()).toEqual({ [idA]: 2, [idB]: 3 });
    reloadAccountCart();
    await flushTasks();
    expect(server.calls('GET'), 'after the merge a reload reads again').toHaveLength(1);
  });

  it('T24 U-F14 a closing account keeps the guest lines, loads the cart and does not retry the merge', async () => {
    addToCart(idB, 1, shown('Napa', '12.00'));
    server.closing = true;
    syncAccountCart(server, 1);
    await flushTasks();
    expect(readAccountCart()).toMatchObject({ status: 'ready', closing: true, mergeFailed: false });
    expect(sessionStorage.getItem(cartStorageKey)).not.toBeNull();
    reloadAccountCart();
    await flushTasks();
    expect(server.calls('POST')).toHaveLength(1);
    expect(server.calls('GET')).toHaveLength(2);
  });

  it('a closing account with no guest lines is read-only from its first read, and sends no write', async () => {
    server.closing = true;
    syncAccountCart(server, 1);
    await flushTasks();
    expect(readAccountCart()).toMatchObject({ status: 'ready', closing: true, failure: null });
    expect(quantities()).toEqual({ [idA]: 2 });
    setAccountQuantity(idA, 3);
    markAccountPricesSeen('changed');
    await flushTasks();
    expect(server.requests.map((request) => request.method)).toEqual(['GET']);
    expect(readAccountCart().failure).toMatchObject({ productId: idA, reason: 'closing' });
    expect(quantities()).toEqual({ [idA]: 2 });
  });

  it('a read that answers ACTIVE again lifts the closing state', async () => {
    server.closing = true;
    syncAccountCart(server, 1);
    await flushTasks();
    server.closing = false;
    reloadAccountCart();
    await flushTasks();
    expect(readAccountCart().closing).toBe(false);
    setAccountQuantity(idA, 3);
    await flushTasks();
    expect(server.calls('PUT')).toHaveLength(1);
    expect(quantities()).toEqual({ [idA]: 3 });
  });

  it('a read sent before a refused write cannot lift the closing state when it answers ACTIVE late', async () => {
    syncAccountCart(server, 1);
    await flushTasks();
    const late = deferred<Response>();
    server.intercept = (method) => (method === 'GET' ? late.promise : undefined);
    reloadAccountCart();
    server.intercept = undefined;
    const active = server.answer('GET', '/api/user/me/cart', undefined);
    server.closing = true;
    setAccountQuantity(idA, 3);
    await flushTasks();
    expect(readAccountCart().closing).toBe(true);
    late.resolve(active);
    await flushTasks();
    expect(readAccountCart().closing, 'the older ACTIVE answer is dropped').toBe(true);
    expect(quantities()).toEqual({ [idA]: 2 });
  });

  it('T24 U-F15 an answer for an earlier session is dropped', async () => {
    addToCart(idB, 1, shown('Napa', '12.00'));
    const held = deferred<Response>();
    server.intercept = () => held.promise;
    syncAccountCart(server, 1);
    resetAccountCart();
    held.resolve(server.answer('POST', '/api/user/me/cart/merges', server.requests[0].body));
    await flushTasks();
    expect(readAccountCart()).toMatchObject({ status: 'idle', generation: null, lines: null });
    expect(readMergeNotice()).toBeNull();
  });

  it('T24 U-F16 two sync calls for the same generation send one request; a new generation starts again', async () => {
    syncAccountCart(server, 1);
    syncAccountCart(server, 1);
    await flushTasks();
    expect(server.requests).toHaveLength(1);
    syncAccountCart(server, 2);
    await flushTasks();
    expect(server.requests).toHaveLength(2);
    expect(readAccountCart().generation).toBe(2);
  });

  it('a failed first read is failed; Try again reads again', async () => {
    server.intercept = () => apiErrorResponse(500, 'INTERNAL_ERROR');
    syncAccountCart(server, 1);
    await flushTasks();
    expect(readAccountCart()).toMatchObject({ status: 'failed', lines: null });
    server.intercept = undefined;
    reloadAccountCart();
    expect(readAccountCart().status).toBe('loading');
    await flushTasks();
    expect(readAccountCart().status).toBe('ready');
  });
});

describe('commands (T24 U-F17–U-F20)', () => {
  async function ready() {
    syncAccountCart(server, 1);
    await flushTasks();
    server.requests.length = 0;
  }

  it('T24 U-F17 edits show at once; five rapid changes send at most two absolute PUTs, the last one final', async () => {
    await ready();
    for (const quantity of [3, 4, 5, 6, 7]) setAccountQuantity(idA, quantity);
    expect(quantities()).toEqual({ [idA]: 7 });
    expect(readAccountCart().pending).toBe(true);
    expect(readAccountCart().lines![0].changed).toBe(true);
    await flushTasks();
    const puts = server.calls('PUT');
    expect(puts.length).toBeLessThanOrEqual(2);
    expect(puts.map((request) => request.body)).toEqual([{ quantity: 3 }, { quantity: 7 }]);
    expect(readAccountCart()).toMatchObject({ pending: false });
    expect(readAccountCart().lines![0]).toMatchObject({ quantity: 7, changed: false, lineTotal: '189.00' });
  });

  it('T24 U-F17 a new Product shows with its shown name at once; removing sends DELETE, never quantity 0', async () => {
    await ready();
    setAccountQuantity(idB, 1, shown('Napa', '12.00'));
    expect(readAccountCart().lines!.map((line) => line.product?.name)).toEqual(['Cetrizol 10', 'Napa']);
    await flushTasks();
    removeAccountLine(idB);
    expect(quantities()).toEqual({ [idA]: 2 });
    await flushTasks();
    expect(server.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      `PUT /api/user/me/cart/lines/${idB}`, `DELETE /api/user/me/cart/lines/${idB}`,
    ]);
    expect(server.calls('PUT').every((request) => (request.body as { quantity: number }).quantity > 0)).toBe(true);
  });

  it('T24 U-F18 a failed command restores the server copy from a reload and says so', async () => {
    await ready();
    server.intercept = (method) => (method === 'PUT' ? apiErrorResponse(500, 'INTERNAL_ERROR') : undefined);
    setAccountQuantity(idA, 5);
    await flushTasks();
    expect(quantities()).toEqual({ [idA]: 2 });
    expect(readAccountCart()).toMatchObject({ updateFailed: true, pending: false, failure: { productId: idA, reason: 'updateFailed' } });
    expect(server.calls('GET')).toHaveLength(1);
    server.intercept = undefined;
    setAccountQuantity(idA, 3);
    await flushTasks();
    expect(readAccountCart().updateFailed).toBe(false);
  });

  it('T24 U-F18 CART_FULL is a full outcome; ACCOUNT_CLOSING closes the cart and later edits send nothing', async () => {
    await ready();
    server.intercept = (method) => (method === 'PUT' ? apiErrorResponse(409, 'CART_FULL') : undefined);
    setAccountQuantity(idB, 1, shown('Napa', '12.00'));
    await flushTasks();
    expect(readAccountCart()).toMatchObject({ updateFailed: false, failure: { productId: idB, reason: 'full' } });
    expect(quantities()).toEqual({ [idA]: 2 });
    server.intercept = undefined;
    server.closing = true;
    setAccountQuantity(idA, 4);
    await flushTasks();
    expect(readAccountCart()).toMatchObject({ closing: true, updateFailed: false, failure: { productId: idA, reason: 'closing' } });
    expect(quantities()).toEqual({ [idA]: 2 });
    const sent = server.requests.length;
    setAccountQuantity(idA, 5);
    removeAccountLine(idA);
    await flushTasks();
    expect(server.requests).toHaveLength(sent);
  });

  it('CART_FULL that drops a queued edit of another Product also says the update failed', async () => {
    await ready();
    const held = deferred<Response>();
    server.intercept = (method) => (method === 'PUT' ? held.promise : undefined);
    setAccountQuantity(idB, 1, shown('Napa', '12.00'));
    setAccountQuantity(idA, 6);
    held.resolve(apiErrorResponse(409, 'CART_FULL'));
    server.intercept = undefined;
    await flushTasks();
    expect(readAccountCart()).toMatchObject({ updateFailed: true, failure: { productId: idB, reason: 'full' } });
    expect(quantities()).toEqual({ [idA]: 2 });
  });

  it('T24 U-F19 reset empties the store, drops queued commands and ignores a late answer', async () => {
    await ready();
    const held = deferred<Response>();
    server.intercept = () => held.promise;
    setAccountQuantity(idA, 3);
    setAccountQuantity(idA, 4);
    resetAccountCart();
    held.resolve(server.answer('PUT', `/api/user/me/cart/lines/${idA}`, { quantity: 3 }));
    await flushTasks();
    expect(server.requests).toHaveLength(1);
    expect(readAccountCart()).toMatchObject({ status: 'idle', lines: null, pending: false });
  });

  it('Rec-4 an older answer never replaces a newer copy', async () => {
    await ready();
    const first = deferred<Response>();
    server.intercept = (method) => (method === 'GET' ? first.promise : undefined);
    reloadAccountCart();
    server.intercept = undefined;
    setAccountQuantity(idA, 8);
    await flushTasks();
    expect(quantities()).toEqual({ [idA]: 8 });
    first.resolve(Response.json({
      cart: { lines: [], summary: { items: '0.00', saving: '0.00', availableLines: 0, unavailableLines: 0 }, pricedOn: '2026-12-04' },
      seenPrices: [], accountState: 'ACTIVE', merge: null,
    }));
    await flushTasks();
    expect(quantities()).toEqual({ [idA]: 8 });
  });

  it('marks prices seen once per changed set', async () => {
    await ready();
    markAccountPricesSeen('a');
    markAccountPricesSeen('a');
    await flushTasks();
    expect(server.calls('PUT')).toEqual([{ method: 'PUT', path: '/api/user/me/cart/seen-prices', body: undefined }]);
  });

  it('asks again to mark prices seen after a failed attempt', async () => {
    await ready();
    server.intercept = (method) => (method === 'PUT' ? apiErrorResponse(503, 'INTERNAL_ERROR') : undefined);
    markAccountPricesSeen('a');
    await flushTasks();
    server.intercept = undefined;
    markAccountPricesSeen('a');
    await flushTasks();
    expect(server.calls('PUT')).toHaveLength(2);
    expect(readAccountCart().closing).toBe(false);
  });

  it('T24 U-F20 the store writes no web storage key of its own', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    await ready();
    setAccountQuantity(idB, 2, shown('Napa', '12.00'));
    removeAccountLine(idA);
    markAccountPricesSeen('x');
    reloadAccountCart();
    await flushTasks();
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
});
