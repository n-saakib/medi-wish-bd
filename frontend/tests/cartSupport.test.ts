import { describe, expect, it } from 'vitest';
import { cartCopy, paddedJson, requestLines, storedLine } from './browser/cartSupport';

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
