/** The two supported languages; Bangla is the default (Ticket 65). */
export const locales = ['bn', 'en'] as const;
export type Locale = (typeof locales)[number];

/** The cookie that holds the visitor's choice; the language switch writes it and the request configuration reads it. */
export const localeCookie = 'NEXT_LOCALE';

/** One year, in seconds: the `Max-Age` of the cookie the switch writes. */
export const localeCookieMaxAgeSeconds = 31_536_000;

const defaultLocale: Locale = 'bn';

function isLocale(value: string | undefined): value is Locale {
  return value === 'bn' || value === 'en';
}

/**
 * The language of a request: the cookie when it is exactly `bn` or `en`, else the fallback when that is exactly `bn` or
 * `en` (the test pin `MEDI_WISH_DEFAULT_LOCALE`), else Bangla. `Accept-Language` is never read.
 */
export function resolveLocale(cookie?: string, fallback?: string): Locale {
  if (isLocale(cookie)) return cookie;
  return isLocale(fallback) ? fallback : defaultLocale;
}
