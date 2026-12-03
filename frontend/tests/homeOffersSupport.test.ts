import { describe, expect, it } from 'vitest';
import { inOffersOrder, savingCompare } from './browser/homeOffersSupport';
import type { PublicCard, PublicPriceView } from './browser/storefrontSupport';

function priced(sellingPrice: string, saving: string): PublicPriceView {
  const price = ((Number(sellingPrice.replace('.', '')) - Number(saving.replace('.', ''))) / 100).toFixed(2);
  return { sellingPrice, mrp: null, price, saving, discount: { targetType: 'PRODUCT', kind: 'FLAT', value: saving } };
}

function card(name: string, sellingPrice: string, saving: string): PublicCard {
  return { id: '00000000-0000-4000-8000-000000000018', name, genericName: null, saleUnit: '1 piece', image: null,
    price: priced(sellingPrice, saving) };
}

describe('savingCompare', () => {
  it('puts the bigger share of the selling price first, whatever the amounts', () => {
    expect(savingCompare(priced('30.00', '10.00'), priced('100.00', '33.00'))).toBeLessThan(0);
    expect(savingCompare(priced('100.00', '33.00'), priced('30.00', '10.00'))).toBeGreaterThan(0);
  });

  it('compares exactly: 3.30 of 9.99 beats 33 of 100 and loses to 10 of 30', () => {
    expect(savingCompare(priced('9.99', '3.30'), priced('100.00', '33.00'))).toBeLessThan(0);
    expect(savingCompare(priced('30.00', '10.00'), priced('9.99', '3.30'))).toBeLessThan(0);
  });

  it('reports an equal share as 0', () => {
    expect(savingCompare(priced('80.00', '20.00'), priced('120.00', '30.00'))).toBe(0);
  });
});

describe('inOffersOrder', () => {
  it('accepts share order, then case-insensitive name order, and equal names', () => {
    expect(inOffersOrder([])).toBe(true);
    expect(inOffersOrder([card('zz', '30.00', '10.00'), card('aa', '100.00', '33.00'), card('ab', '80.00', '20.00'),
      card('Ac', '120.00', '30.00'), card('Ac', '40.00', '10.00')])).toBe(true);
  });

  it('rejects name order over share, byte order and a reversed tie', () => {
    expect(inOffersOrder([card('aa', '100.00', '33.00'), card('zz', '30.00', '10.00')])).toBe(false);
    expect(inOffersOrder([card('Ac', '120.00', '30.00'), card('ab', '80.00', '20.00')])).toBe(false);
    expect(inOffersOrder([card('b', '80.00', '20.00'), card('a', '80.00', '20.00')])).toBe(false);
  });
});
