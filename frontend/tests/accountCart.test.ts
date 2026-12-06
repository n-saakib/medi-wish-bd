import { describe, expect, it, vi } from 'vitest';
import { ApiError, requestFailure } from '../src/lib/api';
import {
  deleteCartLine, loadAccountCart, markCartPricesSeen, mergeGuestCart, projectAccountCart, putCartLine,
} from '../src/lib/accountCart';
import { accountCartBody, apiErrorResponse, type FakeCartProduct } from './fakeApi';

const idA = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01';
const idB = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e02';
const idC = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e03';
const mergeId = '3f2b8c1d-6e4a-4b9f-8c2d-1a2b3c4d5e6f';
const catalog: Record<string, FakeCartProduct> = { [idA]: { name: 'Cetrizol 10', saleUnit: 'Strip of 10 tablets', price: '27.00', saving: '3.00' } };
const body = () => accountCartBody([{ productId: idA, quantity: 3, seenPrice: '30.00' }, { productId: idB, quantity: 1, seenPrice: null }], catalog);
const fullMerge = { mergeId, replayed: false, merged: [idA], capped: [idA], notMerged: [{ productId: idB, reason: 'UNAVAILABLE' }] };

/** A session whose `authenticatedFetch` answers with `response` and records what it was asked. */
function session(response: () => Response | Promise<Response> = () => Response.json(body())) {
  const calls: { path: string; init: RequestInit }[] = [];
  return {
    calls,
    async authenticatedFetch<T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>): Promise<T> {
      calls.push({ path, init });
      return read(await response());
    },
  };
}

describe('account cart requests (T24 U-F6)', () => {
  it('sends each command through authenticatedFetch with its method, path and body only', async () => {
    const client = session();
    await loadAccountCart(client);
    await putCartLine(client, idA.toUpperCase(), 4);
    await deleteCartLine(client, idA);
    await mergeGuestCart(client, mergeId, [
      { productId: idA, quantity: 2, seenPrice: '27.00', name: 'Cetrizol 10', saleUnit: 'Strip' } as never,
    ]);
    await markCartPricesSeen(client);
    expect(client.calls).toHaveLength(5);
    expect(client.calls.map(({ path, init }) => [init.method, path, init.body ?? null])).toEqual([
      ['GET', '/api/user/me/cart', null],
      ['PUT', `/api/user/me/cart/lines/${idA}`, '{"quantity":4}'],
      ['DELETE', `/api/user/me/cart/lines/${idA}`, null],
      ['POST', '/api/user/me/cart/merges', JSON.stringify({ mergeId, lines: [{ productId: idA, quantity: 2 }] })],
      ['PUT', '/api/user/me/cart/seen-prices', null],
    ]);
    expect(client.calls[3].init.body).not.toMatch(/seenPrice|name|saleUnit/);
    expect(client.calls[1].init.headers).toEqual({ 'Content-Type': 'application/json' });
  });
});

describe('projectAccountCart (T24 U-F7, U-F8)', () => {
  it('T24 U-F7 accepts an empty cart, an UNAVAILABLE line, and merge null or full', () => {
    expect(projectAccountCart(accountCartBody([], {}))).toEqual({
      cart: { lines: [], summary: { items: '0.00', saving: '0.00', availableLines: 0, unavailableLines: 0 }, pricedOn: '2026-12-04' },
      seenPrices: [], accountState: 'ACTIVE', merge: null,
    });
    const projected = projectAccountCart({ ...body(), merge: fullMerge })!;
    expect(projected.cart.lines.map((line) => line.status)).toEqual(['AVAILABLE', 'UNAVAILABLE']);
    expect(projectAccountCart({ ...body(), accountState: 'CLOSURE_REQUESTED' })!.accountState).toBe('CLOSURE_REQUESTED');
    expect(projected.seenPrices).toEqual([{ productId: idA, price: '30.00' }]);
    expect(projected.merge).toEqual(fullMerge);
  });

  const lines51 = Array.from({ length: 51 }, (_, index) => ({
    productId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, quantity: 1, seenPrice: null,
  }));
  it.each([
    ['a duplicate line id', () => {
      const value = body();
      value.cart.lines[1] = { ...value.cart.lines[0] };
      value.cart.summary.availableLines = 2;
      value.cart.summary.unavailableLines = 0;
      return value;
    }],
    ['51 lines', () => accountCartBody(lines51, {})],
    ['a seen price for a Product not in the cart', () => ({ ...body(), seenPrices: [{ productId: idC, price: '1.00' }] })],
    ['a bad seen price', () => ({ ...body(), seenPrices: [{ productId: idA, price: '30' }] })],
    ['an 8-digit seen price', () => ({ ...body(), seenPrices: [{ productId: idA, price: '12345678.00' }] })],
    ['an unknown reason', () => ({ ...body(), merge: { ...fullMerge, notMerged: [{ productId: idB, reason: 'OUT' }] } })],
    ['a capped id not merged', () => ({ ...body(), merge: { ...fullMerge, capped: [idC] } })],
    ['an id both merged and not merged', () => ({ ...body(), merge: { ...fullMerge, notMerged: [{ productId: idA, reason: 'CART_FULL' }] } })],
    ['a bad merge id', () => ({ ...body(), merge: { ...fullMerge, mergeId: 'x' } })],
    ['no account state', () => {
      const value: Partial<ReturnType<typeof body>> = body();
      delete value.accountState;
      return value;
    }],
    ['an unknown account state', () => ({ ...body(), accountState: 'CLOSED' })],
    ['no merge key', () => {
      const value: Partial<ReturnType<typeof body>> = body();
      delete value.merge;
      return value;
    }],
    ['a 13-digit total', () => {
      const value = body();
      value.cart.summary.items = '1234567890123.00';
      return value;
    }],
    ['an upper-case line id', () => {
      const value = body();
      value.cart.lines[0].productId = idA.toUpperCase();
      return value;
    }],
  ])('T24 U-F8 rejects %s', (_name, make) => {
    expect(projectAccountCart(make())).toBeUndefined();
  });
});

describe('account cart errors (T24 U-F9)', () => {
  it.each([
    [400, 'INVALID_REQUEST'], [401, 'AUTHENTICATION_REQUIRED'], [404, 'NOT_FOUND'], [409, 'CART_FULL'],
    [409, 'ACCOUNT_CLOSING'], [500, 'INTERNAL_ERROR'],
  ])('maps %i %s to a bounded error', async (status, code) => {
    await expect(putCartLine(session(() => apiErrorResponse(status, code)), idA, 2)).rejects.toEqual(new ApiError(code, status));
  });

  it('keeps a network failure or a timeout as the session client reports it', async () => {
    const failing = { authenticatedFetch: vi.fn().mockRejectedValue(requestFailure()) };
    await expect(loadAccountCart(failing)).rejects.toMatchObject({ code: 'REQUEST_FAILED', status: 0 });
  });

  it('refuses a malformed 200 answer as INVALID_RESPONSE', async () => {
    await expect(loadAccountCart(session(() => Response.json({ cart: null })))).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
});
