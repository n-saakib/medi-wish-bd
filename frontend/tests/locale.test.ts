import { describe, expect, it } from 'vitest';
import { localeCookie, locales, resolveLocale } from '../src/i18n/locale';

describe('U-F1 locale resolution (Ticket 65)', () => {
  it('names the supported locales and the cookie', () => {
    expect([...locales].sort()).toEqual(['bn', 'en']);
    expect(localeCookie).toBe('NEXT_LOCALE');
  });

  it.each([
    [undefined, undefined, 'bn'],
    ['', undefined, 'bn'],
    ['bn', undefined, 'bn'],
    ['en', undefined, 'en'],
    ['EN', undefined, 'bn'],
    [' en', undefined, 'bn'],
    ['bn-BD', undefined, 'bn'],
    ['fr', undefined, 'bn'],
    ['en;', undefined, 'bn'],
    ['%65n', undefined, 'bn'],
    ['<script>', undefined, 'bn'],
    ['x'.repeat(4096), undefined, 'bn'],
  ])('cookie %j with no fallback gives %s', (cookie, fallback, expected) => {
    expect(resolveLocale(cookie, fallback)).toBe(expected);
  });

  it.each([
    [undefined, 'en', 'en'],
    ['', 'en', 'en'],
    ['fr', 'en', 'en'],
    ['EN', 'en', 'en'],
    ['x'.repeat(4096), 'en', 'en'],
    ['bn', 'en', 'bn'],
    ['en', 'bn', 'en'],
    [undefined, 'bn', 'bn'],
    ['fr', 'bn', 'bn'],
  ])('cookie %j with the fallback %j gives %s', (cookie, fallback, expected) => {
    expect(resolveLocale(cookie, fallback)).toBe(expected);
  });

  it.each(['EN', 'fr', '', ' en', 'bn-BD'])('ignores the fallback %j, which is not exactly en or bn, and gives bn', (fallback) => {
    expect(resolveLocale(undefined, fallback)).toBe('bn');
    expect(resolveLocale('fr', fallback)).toBe('bn');
  });

  it('never throws', () => {
    for (const cookie of [undefined, '', '\u0000', '😀', 'x'.repeat(100_000)]) {
      for (const fallback of [undefined, '', 'en', 'bn', 'zz', '\u0000']) {
        expect(() => resolveLocale(cookie, fallback)).not.toThrow();
      }
    }
  });
});
