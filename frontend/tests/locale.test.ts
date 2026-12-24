import { describe, expect, it } from 'vitest';
import { localeCookie, locales, resolveLocale } from '../src/i18n/locale';

describe('U-F1 locale resolution (Ticket 65)', () => {
  it('names the supported locales and the cookie', () => {
    expect([...locales].sort()).toEqual(['bn', 'en']);
    expect(localeCookie).toBe('NEXT_LOCALE');
  });

  it.each([
    [undefined, undefined, 'bn'],
    ['en', undefined, 'en'],
    ['EN', undefined, 'bn'],
  ])('cookie %j with no fallback gives %s', (cookie, fallback, expected) => {
    expect(resolveLocale(cookie, fallback)).toBe(expected);
  });

  it.each([
    [undefined, 'en', 'en'],
    ['fr', 'en', 'en'],
    ['bn', 'en', 'bn'],
    ['en', 'bn', 'en'],
  ])('cookie %j with the fallback %j gives %s', (cookie, fallback, expected) => {
    expect(resolveLocale(cookie, fallback)).toBe(expected);
  });

  it('ignores the fallback "EN", which is not exactly en or bn, and gives bn', () => {
    expect(resolveLocale(undefined, 'EN')).toBe('bn');
    expect(resolveLocale('fr', 'EN')).toBe('bn');
  });
});
