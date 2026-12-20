import { describe, expect, it } from 'vitest';
import {
  banglaCopy, catalogCopy, comparableNumber, digitClassNames, digitClasses, expectDigitSet, expectedDigitSet, flattenCatalog,
  latinDigits, localeCookie, localeCookieMaxAgeSeconds,
} from './browser/localeSupport';

describe('U-F7 Bangla test helpers (Ticket 65)', () => {
  it('maps Bengali digits to Latin and keeps the rest', () => {
    expect(latinDigits('৳১,০৪,০০০.০০')).toBe('৳1,04,000.00');
    expect(latinDigits('Napa 500 নাপা')).toBe('Napa 500 নাপা');
  });

  it('expectDigitSet accepts a pure set and fails on mixed or wrong text', () => {
    expect(() => expectDigitSet('৳১,০৪,০০০.০০', 'beng')).not.toThrow();
    expect(() => expectDigitSet('MW-7K3Q-92XD', 'latn')).not.toThrow();
    expect(() => expectDigitSet('১২ and 34', 'beng')).toThrow(/mixed/i);
    expect(() => expectDigitSet('১২ and 34', 'latn')).toThrow(/mixed/i);
    expect(() => expectDigitSet('১২', 'latn')).toThrow();
    expect(() => expectDigitSet('12', 'beng')).toThrow();
    expect(() => expectDigitSet('no digits', 'latn')).toThrow();
  });

  it('digitClasses has exactly the number classes of the plan', () => {
    expect(Object.keys(digitClasses).sort()).toEqual([
      'api', 'count', 'csv', 'date', 'formatExample', 'inputValue', 'limit', 'mobile', 'password', 'percent', 'price',
      'quantity', 'time', 'trackingNumber',
    ]);
    expect([...digitClassNames].sort()).toEqual(Object.keys(digitClasses).sort());
  });

  it('shows Bengali digits for display classes and Latin for copied, dialled, typed and machine classes in bn', () => {
    for (const name of ['price', 'date', 'time', 'quantity', 'count', 'percent', 'limit'] as const) {
      expect(expectedDigitSet(name, 'bn')).toBe('beng');
    }
    for (const name of ['formatExample', 'trackingNumber', 'password', 'mobile', 'inputValue', 'csv', 'api'] as const) {
      expect(expectedDigitSet(name, 'bn')).toBe('latn');
    }
  });

  it('shows Latin digits for every class in en', () => {
    for (const name of digitClassNames) expect(expectedDigitSet(name, 'en')).toBe('latn');
  });

  it('builds the exact NEXT_LOCALE cookie the switch writes', () => {
    const now = Date.UTC(2026, 11, 20);
    expect(localeCookie('bn', now)).toEqual({
      name: 'NEXT_LOCALE', value: 'bn', domain: '127.0.0.1', path: '/', sameSite: 'Lax',
      expires: Math.floor(now / 1000) + 31_536_000,
    });
    expect(localeCookieMaxAgeSeconds).toBe(31_536_000);
    expect(localeCookie('en', now).value).toBe('en');
  });

  it('normalises displayed numbers for comparison with the API', () => {
    expect(comparableNumber('৳১,০৪,০০০.৫০')).toBe('104000.50');
    expect(comparableNumber('−৳১৬.০০')).toBe('-16.00');
  });

  it('reads catalogs from the committed messages, failing on a missing key', () => {
    expect(catalogCopy('en', 'header', 'brand')).toBe('Medi Wish');
    expect(flattenCatalog('en').get('header.brand')).toBe('Medi Wish');
    expect(() => catalogCopy('en', 'header', 'noSuchKey')).toThrow(/No en message/);
    // `bn.json` arrives with T2 (the scaffold) and T3 (the translation).
    expect(banglaCopy('header', 'brand')).toBeTruthy();
  });
});
