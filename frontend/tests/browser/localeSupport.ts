import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Browser, BrowserContext, BrowserContextOptions, Page } from '@playwright/test';

/*
 * Ticket 65 test support: the opt-in routes to Bangla, the digit-class map and the catalog readers shared by the Bangla
 * specs (Playwright) and `tests/localeSupport.test.ts` (Vitest). Nothing here imports a runner at load time, so Vitest
 * can import it; the Playwright-only helpers load `storefrontServer` and `testApi` lazily.
 */

export type Locale = 'bn' | 'en';
export const localeCookieName = 'NEXT_LOCALE';

/** One year, in seconds: the `Max-Age` the switch writes (`Path=/`, `SameSite=Lax`). */
export const localeCookieMaxAgeSeconds = 31_536_000;

/** The cookie the language switch writes, in Playwright's cookie shape (cookies are scoped by host, not port). */
export function localeCookie(locale: Locale, now = Date.now()) {
  return {
    name: localeCookieName,
    value: locale,
    domain: '127.0.0.1',
    path: '/',
    sameSite: 'Lax' as const,
    expires: Math.floor(now / 1000) + localeCookieMaxAgeSeconds,
  };
}

/**
 * A browser context that opts in to a language with an explicit `NEXT_LOCALE` cookie (Bangla by default). Works for a
 * manual `browser.newContext()`, which Playwright's `use` options do not reach. The English pin makes a context
 * without this cookie English.
 */
export async function banglaContext(
  browser: Browser, options: BrowserContextOptions = {}, locale: Locale = 'bn',
): Promise<BrowserContext> {
  const context = await browser.newContext(options);
  await context.addCookies([localeCookie(locale)]);
  return context;
}

/**
 * The production default: a second `next start` on the cached-site port with `MEDI_WISH_DEFAULT_LOCALE` removed, so a
 * first visit without a cookie is Bangla. `stop` ends it; each spec stops its own site in `afterAll`. Use it with a
 * context of `locale: 'en-US'` and an `Accept-Language: en-US,en` header and no cookie.
 */
export async function bnDefaultSite(): Promise<{ origin: string; port: number; stop: () => Promise<void> }> {
  const { apiUrl, cachedSitePort, cachedSiteUrl } = await import('./testApi');
  const { startStorefront } = await import('./storefrontServer');
  const site = await startStorefront(cachedSitePort, apiUrl, { MEDI_WISH_DEFAULT_LOCALE: undefined });
  return { origin: cachedSiteUrl, port: cachedSitePort, stop: site.stop };
}

/** A context for the first visit of a guest: an English browser, no cookie. */
export const firstVisitContextOptions: BrowserContextOptions = {
  locale: 'en-US',
  extraHTTPHeaders: { 'Accept-Language': 'en-US,en' },
};

export async function readHtmlLang(page: Page): Promise<string | null> {
  return page.locator('html').getAttribute('lang');
}

/* ------------------------------------------------------------------ digits (plan 2.1, 4.3) */

export const bengaliDigits = '০১২৩৪৫৬৭৮৯';

/** Maps Bengali digits U+09E6..U+09EF to 0..9 and changes nothing else (the same map as `src/lib/digits.ts`). */
export function latinDigits(text: string): string {
  return text.replace(/[\u09E6-\u09EF]/g, (digit) => String(digit.charCodeAt(0) - 0x09e6));
}

export type DigitSet = 'beng' | 'latn';

/** The number classes of the plan (section 2.1). */
export const digitClassNames = [
  'price', 'date', 'time', 'quantity', 'count', 'percent', 'limit',
  'formatExample', 'trackingNumber', 'password', 'mobile', 'inputValue', 'csv', 'api',
] as const;
export type DigitClass = (typeof digitClassNames)[number];

/** The digit set each class shows in `bn`; in `en` every class is Latin. */
export const digitClasses: Record<DigitClass, DigitSet> = {
  price: 'beng',
  date: 'beng',
  time: 'beng',
  quantity: 'beng',
  count: 'beng',
  percent: 'beng',
  limit: 'beng',
  formatExample: 'latn',
  trackingNumber: 'latn',
  password: 'latn',
  mobile: 'latn',
  inputValue: 'latn',
  csv: 'latn',
  api: 'latn',
};

export function expectedDigitSet(digitClass: DigitClass, locale: Locale): DigitSet {
  return locale === 'en' ? 'latn' : digitClasses[digitClass];
}

/**
 * Throws unless `text` shows digits of exactly one set: every digit is in `set`, and there is at least one (a text with
 * no digit cannot prove a digit class). Digits are never mixed within one display value.
 */
export function expectDigitSet(text: string, set: DigitSet): void {
  const latin = /[0-9]/.test(text);
  const bengali = /[\u09E6-\u09EF]/.test(text);
  if (latin && bengali) throw new Error(`Digits are mixed in ${JSON.stringify(text)}`);
  if (set === 'beng' && !bengali) throw new Error(`Expected Bengali digits in ${JSON.stringify(text)}`);
  if (set === 'latn' && !latin) throw new Error(`Expected Latin digits in ${JSON.stringify(text)}`);
  if (set === 'beng' && latin) throw new Error(`Latin digits in ${JSON.stringify(text)}`);
  if (set === 'latn' && bengali) throw new Error(`Bengali digits in ${JSON.stringify(text)}`);
}

/** A displayed number normalised for comparison with the API: Latin digits, grouping separators removed. */
export function comparableNumber(text: string): string {
  return latinDigits(text).replace(/[^0-9.\u2212-]/g, '').replace('\u2212', '-');
}

/* ------------------------------------------------------------------ catalogs */

type Catalog = { [key: string]: string | Catalog };

function readCatalog(locale: Locale): Catalog {
  const file = path.join(import.meta.dirname, '../../messages', `${locale}.json`);
  return JSON.parse(readFileSync(file, 'utf8')) as Catalog;
}

/** One catalog value by namespace and key (the key may be dotted for nested groups). Throws on a missing key. */
export function catalogCopy(locale: Locale, namespace: string, key: string): string {
  let node: string | Catalog | undefined = readCatalog(locale);
  for (const part of [namespace, ...key.split('.')]) {
    node = typeof node === 'object' ? node[part] : undefined;
  }
  if (typeof node !== 'string') throw new Error(`No ${locale} message ${namespace}.${key}`);
  return node;
}

/** Bangla copy for assertions: the specs never write Bangla literals, they read `bn.json`. */
export function banglaCopy(namespace: string, key: string): string {
  return catalogCopy('bn', namespace, key);
}

/** Every leaf of a catalog as `namespace.key.path → value`. */
export function flattenCatalog(locale: Locale): Map<string, string> {
  const leaves = new Map<string, string>();
  const walk = (node: Catalog, prefix: string) => {
    for (const [key, value] of Object.entries(node)) {
      const full = prefix ? `${prefix}.${key}` : key;
      if (typeof value === 'string') leaves.set(full, value);
      else walk(value, full);
    }
  };
  walk(readCatalog(locale), '');
  return leaves;
}
