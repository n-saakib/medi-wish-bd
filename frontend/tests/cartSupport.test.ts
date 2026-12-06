import { describe, expect, it } from 'vitest';
import {
  accountCartPaths, accountCartRoute, accountCartSuffix, appliedCalls, cartCopy, cartQuantities, expectAccountCart, paddedJson,
  requestLines, storedLine, type AccountCart, type CartCall,
} from './browser/cartSupport';
import { apiUrl } from './browser/testApi';

// The Ticket 23 body-limit, stored-cart and header-count checks rely on these helpers: a wrong byte count would test
// the wrong side of the 16 KiB limit, and a request built with a price would hide a leak the specs look for.
describe('Ticket 23 cart helpers', () => {
  it('pads JSON with whitespace to an exact UTF-8 byte length without changing its value', () => {
    const body = { lines: [{ productId: '0f0e0d0c-0b0a-4908-8706-050403020100', quantity: 1 }], note: 'ব' };
    for (const bytes of [Buffer.byteLength(JSON.stringify(body)), 200, 16_384, 16_385]) {
      const text = paddedJson(body, bytes);
      expect(Buffer.byteLength(text, 'utf8')).toBe(bytes);
      expect(JSON.parse(text)).toEqual(body);
    }
    expect(() => paddedJson(body, 10)).toThrow('cannot shrink');
    expect(() => paddedJson(body, 300.5)).toThrow('cannot shrink');
  });

  it('stores the shown price as seenPrice and quotes only productId and quantity', () => {
    const card = {
      id: '0f0e0d0c-0b0a-4908-8706-050403020100', name: 'Synthetic tablet', saleUnit: 'Box of 50 strips',
      price: { sellingPrice: '30.00', mrp: '45.00', price: '27.00', saving: '3.00', discount: null },
    };
    const line = storedLine(card, 2);
    expect(line).toEqual({
      productId: card.id, quantity: 2, seenPrice: '27.00', name: 'Synthetic tablet', saleUnit: 'Box of 50 strips',
    });
    expect(storedLine(card).quantity).toBe(1);
    const lines = requestLines({ lines: [line, { ...line, productId: 'a', quantity: 5 }] });
    expect(lines).toEqual([{ productId: card.id, quantity: 2 }, { productId: 'a', quantity: 5 }]);
    for (const entry of lines) expect(Object.keys(entry).sort()).toEqual(['productId', 'quantity']);
  });

  it('names one Product in the singular and others in the plural', () => {
    expect(cartCopy.headerCount(1)).toBe('Cart, 1 Product');
    expect(cartCopy.headerCount(2)).toBe('Cart, 2 Products');
    expect(cartCopy.headerCount(50)).toBe('Cart, 50 Products');
  });
});

// The Ticket 24 specs trust these helpers to tell a valid cart response from a malformed one, to leave out the `401`
// attempts of an expired token and to recognise an account-cart URL; a lenient validator would hide a contract break.
describe('Ticket 24 account cart helpers', () => {
  const idA = '0f0e0d0c-0b0a-4908-8706-050403020100';
  const idB = '1f0e0d0c-0b0a-4908-8706-050403020100';
  const idC = '2f0e0d0c-0b0a-4908-8706-050403020100';
  const mergeId = '3f0e0d0c-0b0a-4908-8706-050403020100';
  const price = { sellingPrice: '30.00', mrp: null, price: '30.00', saving: '0.00', discount: null };
  const available = (productId: string, quantity: number) => ({
    productId, quantity, status: 'AVAILABLE' as const,
    product: { name: 'Synthetic tablet', genericName: null, saleUnit: 'Strip of 10 tablets', image: null },
    price, lineTotal: (30 * quantity).toFixed(2), lineSaving: '0.00',
  });
  const unavailable = (productId: string, quantity: number) => ({
    productId, quantity, status: 'UNAVAILABLE' as const, product: null, price: null, lineTotal: null, lineSaving: null,
  });
  const cart = (overrides: Partial<AccountCart> = {}): AccountCart => ({
    cart: {
      lines: [available(idA, 2), unavailable(idB, 1)],
      summary: { items: '60.00', saving: '0.00', availableLines: 1, unavailableLines: 1 },
      pricedOn: '2026-12-05',
    },
    seenPrices: [{ productId: idA, price: '30.00' }, { productId: idB, price: '12.50' }],
    accountState: 'ACTIVE',
    merge: { mergeId, replayed: false, merged: [idA], capped: [idA], notMerged: [{ productId: idC, reason: 'CART_FULL' }] },
    ...overrides,
  } as AccountCart);

  it('accepts a valid cart response, with or without a merge outcome', () => {
    expect(() => expectAccountCart(cart())).not.toThrow();
    expect(() => expectAccountCart(cart({ merge: null, seenPrices: [] }))).not.toThrow();
    expect(() => expectAccountCart(cart({ accountState: 'CLOSURE_REQUESTED' }))).not.toThrow();
    expect(cartQuantities(cart())).toEqual([[idA, 2], [idB, 1]]);
    // A replay may name a merged Product whose line was removed since.
    expect(() => expectAccountCart(cart({
      merge: { mergeId, replayed: true, merged: [idC], capped: [], notMerged: [] },
    }))).not.toThrow();
  });

  it.each([
    ['an extra top-level key', { ...cart(), userId: 'u' }],
    ['a missing merge key', { cart: cart().cart, seenPrices: cart().seenPrices, accountState: 'ACTIVE' }],
    ['a missing account state', { cart: cart().cart, seenPrices: cart().seenPrices, merge: null }],
    ['an unknown account state', cart({ accountState: 'CLOSED' as never })],
    ['a seen price for a Product that is not a line', cart({ seenPrices: [{ productId: idC, price: '1.00' }] })],
    ['a seen price that is not unit money', cart({ seenPrices: [{ productId: idA, price: '30' }] })],
    ['seen prices out of line order', cart({ seenPrices: [{ productId: idB, price: '12.50' }, { productId: idA, price: '30.00' }] })],
    ['a seen price with an extra key', cart({ seenPrices: [{ productId: idA, price: '30.00', name: 'x' }] as never })],
    ['a merge without replayed', cart({ merge: { mergeId, merged: [], capped: [], notMerged: [] } as never })],
    ['a merge id that is not a lower-case UUID', cart({ merge: { ...cart().merge!, mergeId: mergeId.toUpperCase() } })],
    ['a capped Product that was not merged', cart({ merge: { ...cart().merge!, capped: [idB] } })],
    ['a Product both merged and not merged', cart({ merge: { ...cart().merge!, notMerged: [{ productId: idA, reason: 'UNAVAILABLE' }] } })],
    ['an unknown reason', cart({ merge: { ...cart().merge!, notMerged: [{ productId: idC, reason: 'OTHER' }] } as never })],
    ['a first-time merge naming a Product that is not a line', cart({ merge: { ...cart().merge!, merged: [idA, idC], notMerged: [] } })],
    ['a duplicate line', cart({ cart: { ...cart().cart, lines: [available(idA, 2), available(idA, 2)] } })],
    ['a quantity above 99', cart({ cart: { ...cart().cart, lines: [available(idA, 100), unavailable(idB, 1)] } })],
  ])('rejects %s', (_label, body) => {
    expect(() => expectAccountCart(body as AccountCart)).toThrow();
  });

  it('leaves the 401 and failed attempts out of the applied calls and filters by method and path', () => {
    const call = (status: number, method: string, path: string): CartCall => ({ status, method, path, body: null });
    const calls = [
      call(401, 'POST', accountCartPaths.merges), call(200, 'POST', accountCartPaths.merges), call(0, 'GET', accountCartPaths.cart),
      call(200, 'GET', accountCartPaths.cart), call(409, 'PUT', accountCartPaths.line(idA)), call(200, 'PUT', accountCartPaths.seenPrices),
    ];
    expect(appliedCalls(calls)).toHaveLength(4);
    expect(appliedCalls(calls, 'POST', accountCartPaths.merges)).toEqual([calls[1]]);
    expect(appliedCalls(calls, 'PUT').map((entry) => entry.status), 'a refusal is an answer').toEqual([409, 200]);
    expect(appliedCalls(calls, 'GET')).toEqual([calls[3]]);
  });

  it('recognises account-cart URLs of the test API only', () => {
    expect(accountCartSuffix(`${apiUrl}${accountCartRoute}`)).toBe('');
    expect(accountCartSuffix(`${apiUrl}${accountCartPaths.line(idA)}`)).toBe(`/lines/${idA}`);
    expect(accountCartSuffix(`${apiUrl}${accountCartPaths.merges}?x=1`)).toBe('/merges');
    expect(accountCartSuffix(`${apiUrl}${accountCartPaths.seenPrices}`)).toBe('/seen-prices');
    expect(accountCartSuffix(`${apiUrl}${accountCartRoute}s`), 'a longer path segment is another route').toBeNull();
    expect(accountCartSuffix(`${apiUrl}/api/cart/quote`), 'the guest quote is not an account-cart route').toBeNull();
    expect(accountCartSuffix(`${apiUrl}/api/user/me`)).toBeNull();
    expect(accountCartSuffix(`https://example.test${accountCartRoute}`), 'another origin').toBeNull();
  });

  it('builds the merge notice sentences of plan 4.8 from the stored name and Sale Unit', () => {
    for (const text of [cartCopy.mergeCapped('Box of 50 strips', 'Synthetic tablet'), cartCopy.mergeFull('Synthetic tablet'),
      cartCopy.mergeUnavailable('Synthetic tablet')]) {
      expect(text).toContain('Synthetic tablet');
    }
    expect(cartCopy.mergeCapped('Box of 50 strips', 'Synthetic tablet')).toContain('Box of 50 strips');
    expect(new Set([cartCopy.mergeFull('x'), cartCopy.mergeUnavailable('x'), cartCopy.mergeCapped('u', 'x')]).size).toBe(3);
  });
});
