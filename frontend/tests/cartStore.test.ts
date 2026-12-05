// @vitest-environment jsdom
import { act, createElement } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  acknowledgePrices, addToCart, cartStorageKey, clearCart, ensureMergeId, parseStoredCart, readCart, readMergeId, removeFromCart,
  resetCartForTests, setCartQuantity, subscribeCart, useCartCount, type CartLine,
} from '../src/cart/cartStore';
import { projectCartQuote } from '../src/lib/cartQuote';
import { cartQuoteBody } from './fakeApi';

const idA = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01';
const idB = '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e02';
const shown = (name = 'Cetrizol 10', price = '27.00') => ({ name, saleUnit: 'Strip of 10 tablets', price });
const line = (productId: string, quantity = 1, extra: Record<string, unknown> = {}) =>
  ({ productId, quantity, seenPrice: '27.00', name: 'Cetrizol 10', saleUnit: 'Strip of 10 tablets', ...extra });
const idFor = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const raw = () => sessionStorage.getItem(cartStorageKey);
const stored = () => JSON.parse(raw() ?? 'null') as { v: number; mergeId: string; lines: CartLine[] } | null;
const store = (value: unknown) => {
  sessionStorage.setItem(cartStorageKey, typeof value === 'string' ? value : JSON.stringify(value));
  resetCartForTests();
};

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  resetCartForTests();
});
afterEach(() => vi.restoreAllMocks());

describe('cart store changes', () => {
  it('U-F1 adds a new line with its quantity and the shown price, name and Sale Unit', () => {
    expect(addToCart(idA, 2, shown())).toBe('added');
    expect(readCart()).toEqual([{ productId: idA, quantity: 2, seenPrice: '27.00', name: 'Cetrizol 10', saleUnit: 'Strip of 10 tablets' }]);
    expect(cartStorageKey).toBe('mediwish.cart');
  });

  it('U-F1 stores the id in lower case and refuses a quantity outside 1–99 or a bad shown value', () => {
    expect(addToCart(idA.toUpperCase(), 1, shown())).toBe('added');
    expect(readCart()[0].productId).toBe(idA);
    for (const quantity of [0, 100, 1.5, Number.NaN]) expect(addToCart(idB, quantity, shown())).toBe('invalid');
    expect(addToCart(idB, 1, shown('Cetrizol 10', '27'))).toBe('invalid');
    expect(addToCart(idB, 1, shown(''))).toBe('invalid');
    expect(addToCart('not-an-id', 1, shown())).toBe('invalid');
    expect(readCart()).toHaveLength(1);
  });

  it('U-F2 adding a Product already in the cart sums the quantity and keeps its first shown values', () => {
    addToCart(idA, 2, shown());
    expect(addToCart(idA, 3, shown('Renamed', '30.00'))).toBe('added');
    expect(readCart()).toEqual([line(idA, 5)]);
  });

  it('U-F3 caps a line at 99 and reports it', () => {
    addToCart(idA, 98, shown());
    expect(addToCart(idA, 5, shown())).toBe('capped');
    expect(readCart()[0].quantity).toBe(99);
    expect(addToCart(idA, 1, shown())).toBe('capped');
    expect(readCart()[0].quantity).toBe(99);
  });

  it('U-F4 refuses a 51st line as full and stores nothing new', () => {
    for (let index = 0; index < 50; index += 1) expect(addToCart(idFor(index), 1, shown())).toBe('added');
    expect(addToCart(idFor(50), 1, shown())).toBe('full');
    expect(readCart()).toHaveLength(50);
    expect(stored()?.lines.some((item) => item.productId === idFor(50))).toBe(false);
    expect(addToCart(idFor(0), 1, shown())).toBe('added');
    expect(readCart()[0].quantity).toBe(2);
  });

  it('U-F5 setQuantity clamps to 1–99 and refuses a non-integer', () => {
    addToCart(idA, 2, shown());
    setCartQuantity(idA, 0);
    expect(readCart()[0].quantity).toBe(1);
    setCartQuantity(idA, 150);
    expect(readCart()[0].quantity).toBe(99);
    setCartQuantity(idA, 2.5);
    setCartQuantity(idA, Number.NaN);
    expect(readCart()[0].quantity).toBe(99);
  });

  it('U-F6 removes a line', () => {
    addToCart(idA, 1, shown());
    addToCart(idB, 1, shown('Napa'));
    removeFromCart(idA);
    expect(readCart().map((item) => item.productId)).toEqual([idB]);
    expect(stored()?.lines.map((item) => item.productId)).toEqual([idB]);
  });

  it('U-F7 removing or setting an unknown id changes nothing and notifies nobody', () => {
    addToCart(idA, 1, shown());
    const before = readCart();
    const listener = vi.fn();
    subscribeCart(listener);
    removeFromCart(idB);
    setCartQuantity(idB, 3);
    expect(readCart()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('parseStoredCart', () => {
  const valid = line(idA);

  it('accepts a valid stored cart', () => {
    expect(parseStoredCart(JSON.stringify({ v: 1, lines: [valid] }))).toEqual([valid]);
  });

  it.each([
    ['a bad UUID', { productId: 'abc' }],
    ['quantity 0', { quantity: 0 }],
    ['quantity 100', { quantity: 100 }],
    ['quantity "2"', { quantity: '2' }],
    ['a fractional quantity', { quantity: 1.5 }],
    ['a bad seenPrice', { seenPrice: '27' }],
    ['an 8-digit seenPrice', { seenPrice: '12345678.00' }],
    ['a missing name', { name: undefined }],
    ['an empty name', { name: '' }],
    ['a 161-character name', { name: 'n'.repeat(161) }],
    ['an empty Sale Unit', { saleUnit: '' }],
    ['an 81-character Sale Unit', { saleUnit: 's'.repeat(81) }],
    ['a number name', { name: 5 }],
  ])('U-F8 drops a line with %s and keeps the others', (_name, change) => {
    const bad = { ...valid, productId: idB, ...change };
    expect(parseStoredCart(JSON.stringify({ v: 1, lines: [bad, valid] }))).toEqual([valid]);
  });

  it('U-F8 accepts the longest name and Sale Unit', () => {
    const long = line(idA, 1, { name: 'n'.repeat(160), saleUnit: 's'.repeat(80), seenPrice: '9999999.99' });
    expect(parseStoredCart(JSON.stringify({ v: 1, lines: [long] }))).toEqual([long]);
  });

  it('U-F8 drops an array or a scalar in place of a line', () => {
    expect(parseStoredCart(JSON.stringify({ v: 1, lines: [[idA, 1], 'line', null, valid] }))).toEqual([valid]);
  });

  it('U-F8 drops a duplicate id, also in another case, and stores ids in lower case', () => {
    const upper = line(idA.toUpperCase(), 3);
    expect(parseStoredCart(JSON.stringify({ v: 1, lines: [upper, line(idA, 2)] }))).toEqual([line(idA, 3)]);
  });

  it('U-F9 strips unknown line keys such as a price', () => {
    const parsed = parseStoredCart(JSON.stringify({ v: 1, lines: [{ ...valid, price: '0.01', total: '1.00' }] }));
    expect(parsed).toEqual([valid]);
    expect(Object.keys(parsed[0]).sort()).toEqual(['name', 'productId', 'quantity', 'saleUnit', 'seenPrice']);
  });

  it('U-F9 keeps only the first 50 of 60 valid lines', () => {
    const lines = Array.from({ length: 60 }, (_, index) => line(idFor(index)));
    const parsed = parseStoredCart(JSON.stringify({ v: 1, lines }));
    expect(parsed).toHaveLength(50);
    expect(parsed.map((item) => item.productId)).toEqual(lines.slice(0, 50).map((item) => item.productId));
  });

  it.each([
    ['nothing', null],
    ['v 3 (Ticket 24: v 2 is now read)', JSON.stringify({ v: 3, mergeId: idB, lines: [valid] })],
    ['no version', JSON.stringify({ lines: [valid] })],
    ['bad JSON', '{"v":1,'],
    ['a number', '5'],
    ['a string', '"cart"'],
    ['null', 'null'],
    ['an array', JSON.stringify([valid])],
    ['lines as an object', JSON.stringify({ v: 1, lines: { 0: valid } })],
    ['lines as a string', JSON.stringify({ v: 1, lines: 'valid' })],
  ])('U-F10 returns an empty cart for %s', (_name, value) => {
    expect(parseStoredCart(value)).toEqual([]);
  });
});

describe('cart store persistence', () => {
  it('U-F11 reading never writes; the cleaned value is saved at the next change', () => {
    const tampered = JSON.stringify({ v: 1, lines: [{ ...line(idA), price: '0.01' }, line('bad'), line(idB, 500)] });
    store(tampered);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    expect(readCart()).toEqual([line(idA)]);
    expect(setItem).not.toHaveBeenCalled();
    expect(raw()).toBe(tampered);
    setCartQuantity(idA, 2);
    // Ticket 24 (E3): every write is version 2 with a merge identity; this case expected `v: 1` before.
    expect(stored()).toEqual({ v: 2, mergeId: expect.any(String), lines: [line(idA, 2)] });
    expect(raw()).not.toContain('price"');
  });

  it('U-F12 a change is written to sessionStorage only and read back after a reload', () => {
    addToCart(idA, 2, shown());
    // Ticket 24 (E3): written as version 2; this case expected `v: 1` before.
    expect(stored()).toEqual({ v: 2, mergeId: expect.any(String), lines: [line(idA, 2)] });
    expect(localStorage.length).toBe(0);
    expect(document.cookie).toBe('');
    resetCartForTests();
    expect(readCart()).toEqual([line(idA, 2)]);
  });

  it('U-F13 keeps an in-memory cart when storage throws SecurityError on read and write', () => {
    const blocked = () => { throw new DOMException('Storage is blocked', 'SecurityError'); };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(blocked);
    expect(readCart()).toEqual([]);
    expect(addToCart(idA, 1, shown())).toBe('added');
    expect(readCart()).toEqual([line(idA)]);
    setCartQuantity(idA, 3);
    expect(readCart()[0].quantity).toBe(3);
    expect(() => clearCart()).not.toThrow();
    expect(readCart()).toEqual([]);
  });

  it('U-F13 keeps working when the sessionStorage property itself throws', () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true, get() { throw new DOMException('Storage is blocked', 'SecurityError'); },
    });
    try {
      expect(readCart()).toEqual([]);
      expect(addToCart(idA, 1, shown())).toBe('added');
      expect(readCart()).toHaveLength(1);
    } finally {
      if (descriptor) Object.defineProperty(window, 'sessionStorage', descriptor);
    }
  });

  it('U-F14 clearCart empties the cart and storage and notifies', () => {
    addToCart(idA, 1, shown());
    const listener = vi.fn();
    subscribeCart(listener);
    clearCart();
    expect(readCart()).toEqual([]);
    expect(raw()).toBeNull();
    expect(listener).toHaveBeenCalledOnce();
  });

  it('U-F16 the snapshot is the same object until a write', () => {
    const first = readCart();
    expect(readCart()).toBe(first);
    addToCart(idA, 1, shown());
    const second = readCart();
    expect(second).not.toBe(first);
    expect(readCart()).toBe(second);
  });
});

describe('acknowledgePrices', () => {
  const quoteFor = (lines: CartLine[], prices: Record<string, string>, names: Record<string, string> = {}) => {
    const catalog = Object.fromEntries(Object.entries(prices).map(([id, price]) =>
      [id, { name: names[id] ?? 'Cetrizol 10', saleUnit: 'Strip of 10 tablets', price }]));
    return projectCartQuote(cartQuoteBody(lines, catalog), lines)!;
  };

  it('saves the quoted price as seenPrice and refreshes name and Sale Unit only for a matching quote', () => {
    addToCart(idA, 1, shown());
    addToCart(idB, 2, shown('Napa', '12.00'));
    acknowledgePrices(quoteFor(readCart(), { [idA]: '36.00' }, { [idA]: 'Cetrizol 10 mg' }));
    expect(readCart()).toEqual([
      line(idA, 1, { seenPrice: '36.00', name: 'Cetrizol 10 mg' }),
      { productId: idB, quantity: 2, seenPrice: '12.00', name: 'Napa', saleUnit: 'Strip of 10 tablets' },
    ]);
    expect(stored()?.lines[0].seenPrice).toBe('36.00');
  });

  it('ignores a quote whose lines no longer match the cart', () => {
    addToCart(idA, 1, shown());
    const quote = quoteFor(readCart(), { [idA]: '36.00' });
    setCartQuantity(idA, 2);
    const before = readCart();
    acknowledgePrices(quote);
    expect(readCart()).toBe(before);
    expect(readCart()[0].seenPrice).toBe('27.00');
  });

  it('writes nothing when every price is already seen', () => {
    addToCart(idA, 1, shown());
    const before = readCart();
    const listener = vi.fn();
    subscribeCart(listener);
    acknowledgePrices(quoteFor(readCart(), { [idA]: '27.00' }));
    expect(readCart()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('Ticket 24 storage version 2 and merge identity', () => {
  const mergeA = '3f2b8c1d-6e4a-4b9f-8c2d-1a2b3c4d5e6f';

  it('T24 U-F1 reads a version 1 cart with no merge identity, without writing', () => {
    const value = JSON.stringify({ v: 1, lines: [line(idA, 2)] });
    store(value);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    expect(readCart()).toEqual([line(idA, 2)]);
    expect(readMergeId()).toBeNull();
    expect(setItem).not.toHaveBeenCalled();
    expect(raw()).toBe(value);
  });

  it('T24 U-F2 reads version 2 lines and merge identity; a malformed identity is absent and the lines stay', () => {
    store({ v: 2, mergeId: mergeA.toUpperCase(), lines: [line(idA)] });
    expect(readCart()).toEqual([line(idA)]);
    expect(readMergeId()).toBe(mergeA);
    for (const bad of ['abc', 5, null, undefined]) {
      store({ v: 2, mergeId: bad, lines: [line(idA)] });
      expect(readCart()).toEqual([line(idA)]);
      expect(readMergeId()).toBeNull();
    }
  });

  it('T24 U-F3 an unknown version or bad JSON is an empty cart with no identity', () => {
    for (const value of [JSON.stringify({ v: 3, mergeId: mergeA, lines: [line(idA)] }), '{"v":2,']) {
      store(value);
      expect(readCart()).toEqual([]);
      expect(readMergeId()).toBeNull();
    }
  });

  it('T24 U-F4 add, set quantity and remove write version 2 with a new identity; prices and no-ops keep it', () => {
    const ids: string[] = [];
    addToCart(idA, 1, shown());
    ids.push(stored()!.mergeId);
    addToCart(idB, 1, shown('Napa'));
    ids.push(stored()!.mergeId);
    setCartQuantity(idA, 4);
    ids.push(stored()!.mergeId);
    removeFromCart(idB);
    ids.push(stored()!.mergeId);
    expect(new Set(ids).size).toBe(4);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(stored()!.v).toBe(2);
    const kept = readMergeId();
    setCartQuantity(idA, 4);
    removeFromCart(idB);
    setCartQuantity(idB, 2);
    const quote = projectCartQuote(cartQuoteBody(readCart(), { [idA]: { name: 'Cetrizol 10', saleUnit: 'Strip of 10 tablets', price: '30.00' } }), readCart())!;
    acknowledgePrices(quote);
    expect(stored()).toEqual({ v: 2, mergeId: kept, lines: [line(idA, 4, { seenPrice: '30.00' })] });
  });

  it('T24 U-F5 ensureMergeId returns the stored id, or generates and saves one first; stable when storage is blocked', () => {
    store({ v: 2, mergeId: mergeA, lines: [line(idA)] });
    expect(ensureMergeId()).toBe(mergeA);
    store({ v: 1, lines: [line(idA)] });
    const generated = ensureMergeId();
    expect(generated).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(stored()).toEqual({ v: 2, mergeId: generated, lines: [line(idA)] });
    expect(ensureMergeId()).toBe(generated);
    resetCartForTests();
    expect(ensureMergeId()).toBe(generated);

    const blocked = () => { throw new DOMException('Storage is blocked', 'SecurityError'); };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
    resetCartForTests();
    const memory = ensureMergeId();
    expect(ensureMergeId()).toBe(memory);
    expect(memory).not.toBe(generated);
  });

  it('T24 clearCart forgets the merge identity', () => {
    addToCart(idA, 1, shown());
    clearCart();
    expect(readMergeId()).toBeNull();
  });
});

describe('cart store module and hydration', () => {
  it('U-F15 importing the module reads no storage', async () => {
    vi.resetModules();
    const getItem = vi.spyOn(Storage.prototype, 'getItem');
    await import('../src/cart/cartStore');
    expect(getItem).not.toHaveBeenCalled();
  });

  it('U-F15 the server snapshot is null, so the count renders 0 on the server and the stored count after hydration', async () => {
    Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true });
    store({ v: 1, lines: [line(idA), line(idB)] });
    function Count() {
      return createElement('output', null, String(useCartCount()));
    }
    const container = document.createElement('div');
    container.innerHTML = renderToString(createElement(Count));
    expect(container.textContent).toBe('0');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const recoverable = vi.fn();
    const root = await act(async () => hydrateRoot(container, createElement(Count), { onRecoverableError: recoverable }));
    expect(container.textContent).toBe('2');
    expect(recoverable).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    await act(async () => { removeFromCart(idA); });
    expect(container.textContent).toBe('1');
    await act(async () => root.unmount());
  });
});
