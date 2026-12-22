import type { BrowserContext, Page } from '@playwright/test';
import { createCategory, expect, token } from './catalogSupport';
import { seedCartProduct, test } from './cartSupport';
import { recordDiagnostic } from './diagnostics';
import { bnDefaultSite, banglaContext, firstVisitContextOptions, localeCookieName, readHtmlLang } from './localeSupport';
import { frontendUrl } from './testApi';

/**
 * Ticket 65 T6 security specs: SEC-65-01 a hostile locale cookie against the production-default site, and SEC-65-03 the
 * language switch cannot redirect or leak. On the pinned 3115 site an invalid cookie would correctly fall back to English,
 * so SEC-65-01 runs against `bnDefaultSite` (port 3118, `MEDI_WISH_DEFAULT_LOCALE` removed), where the fallback is Bangla.
 * Hostile values are made up here; nothing is read from a page, and the values are never logged. The home page shows
 * names other specs left in the catalog (one ends in 63 `x`), so a value looked for in the HTML must be one no fixture can
 * hold: the free-form values carry a random `mark`, and finding the mark alone, however the value is escaped, is a failure.
 *
 * Written test-first on 2026-12-20. Before the feature the cookie is not read at all: the production-default site is
 * English, so every Bangla expectation fails; SEC-65-03 fails at the missing switch.
 */
const security = (...extra: string[]) => ({ tag: ['@t65', '@t65-T6', '@security', ...extra] });

/** Part of the free-form hostile values, new in every run, so the page can hold it only by reflecting the cookie. */
const mark = `hostile${token()}`;

/**
 * The hostile cookie values of the plan, with what each must give (`en` only for an exact `en`) and the text that would
 * prove the cookie was reflected. The others (`xx`, `EN`, `en`) are too short to tell a reflection from page content.
 */
const hostile: { name: string; value: string; expected: 'bn' | 'en' | 'either'; reflected?: string }[] = [
  { name: 'empty', value: '', expected: 'bn' },
  { name: 'unknown short', value: 'xx', expected: 'bn' },
  { name: 'unknown', value: mark, expected: 'bn', reflected: mark },
  { name: 'upper case', value: 'EN', expected: 'bn' },
  { name: 'region tag', value: 'bn-BD', expected: 'bn', reflected: 'bn-BD' },
  { name: 'markup', value: `"><script>${mark}`, expected: 'bn', reflected: mark },
  { name: 'oversized', value: mark + 'x'.repeat(4_000 - mark.length), expected: 'bn', reflected: mark },
  { name: 'encoded NUL', value: 'en%00', expected: 'bn', reflected: 'en%00' },
  { name: 'exact en', value: 'en', expected: 'en' },
  // The duplicate follows Next's first-cookie rule, as characterized: either valid language, never an error.
  { name: 'duplicate', value: 'en; NEXT_LOCALE=bn', expected: 'either' },
];

/** Fails unless `holds`, first naming the case and check (constants of this file, never a value) in the CI diagnostics. */
function check(name: string, rule: 'lang' | 'reflected' | 'console', holds: boolean, message: string): void {
  if (!holds) recordDiagnostic('Hostile locale cookie', { case: name.replaceAll(' ', '-'), rule });
  expect(holds, `${name}: ${message}`).toBe(true);
}

/** The page is in the expected language and its HTML does not hold the cookie value. */
function checkPage({ name, expected, reflected }: (typeof hostile)[number], lang: string | null | undefined, html: string): void {
  check(name, 'lang', expected === 'either' ? lang === 'bn' || lang === 'en' : lang === expected, `lang ${lang} is ${expected}`);
  if (reflected) check(name, 'reflected', !html.includes(reflected), 'the cookie value is not in the HTML');
}

/** A status that is not a server error: the page, or the server's own refusal of an oversized header. */
function expectNoServerError(status: number, what: string): void {
  expect(status, `${what}: never a server error`).toBeLessThan(500);
}

test.describe('SEC-65-01 hostile locale cookie', () => {
  let site: Awaited<ReturnType<typeof bnDefaultSite>>;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    site = await bnDefaultSite();
  });

  test.afterAll(async () => {
    test.setTimeout(60_000);
    await site?.stop();
  });

  test('SEC-65-01 a request with a hostile NEXT_LOCALE cookie is answered, falls back to Bangla and is never reflected',
    security('@t65-bn-default'), async ({ playwright }) => {
      test.setTimeout(120_000);
      const http = await playwright.request.newContext({ baseURL: site.origin });
      try {
        for (const cookie of hostile) {
          const { name, value } = cookie;
          const response = await http.get('/', { headers: { Cookie: `${localeCookieName}=${value}` }, failOnStatusCode: false });
          const status = response.status();
          if (name === 'oversized' && status >= 400 && status < 500) continue; // the server's own header-size refusal
          expect(status, `${name}: answered`).toBe(200);
          const html = await response.text();
          checkPage(cookie, /<html[^>]*\blang="([^"]*)"/.exec(html)?.[1], html);
        }
        // The same checks with no cookie and an English `Accept-Language`: Bangla is the product default.
        const first = await http.get('/', { headers: { 'Accept-Language': 'en-US,en' } });
        expect(/<html[^>]*\blang="bn"/.test(await first.text()), 'the production default is Bangla').toBe(true);
      } finally {
        await http.dispose();
      }
    });

  test('SEC-65-01 a page load with each hostile cookie value shows the same language, no reflection and no console error',
    security('@t65-bn-default'), async ({ browser }) => {
      test.setTimeout(240_000);
      for (const cookie of hostile) {
        const { name, value } = cookie;
        const context = await browser.newContext({ ...firstVisitContextOptions, baseURL: site.origin });
        try {
          const page = await context.newPage();
          const errors: string[] = [];
          page.on('console', (message) => { if (message.type() === 'error') errors.push(name); });
          page.on('pageerror', () => errors.push(name));
          try {
            await context.addCookies([{ name: localeCookieName, value, domain: '127.0.0.1', path: '/' }]);
          } catch {
            // A value the cookie jar refuses is sent as the raw header instead (still a hostile request).
            await page.setExtraHTTPHeaders({ Cookie: `${localeCookieName}=${value}` });
          }
          const response = await page.goto('/', { waitUntil: 'load' });
          expectNoServerError(response?.status() ?? 0, name);
          if (name === 'oversized' && (response?.status() ?? 0) >= 400) continue;
          checkPage(cookie, await readHtmlLang(page), await page.content());
          check(name, 'console', errors.length === 0, 'no console error');
        } finally {
          await context.close();
        }
      }
    });
});

// ───────────────────────────────────────────── SEC-65-03 ─────────────────────────────────────────────

/** The one switch button of the header: it shows the other language in a `<span lang>`. */
const switchIn = (page: Page) => page.locator('header button:has(span[lang])');

async function cookieNames(context: BrowserContext): Promise<string[]> {
  return (await context.cookies()).map(({ name }) => name).sort();
}

test.describe('SEC-65-03 the switch cannot redirect or leak', () => {
  test('SEC-65-03 the switch writes only NEXT_LOCALE, keeps the URL, and sends nothing to another host whatever the query holds',
    security(), async ({ browser, actors }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Switch probe ${token()}`);
      const product = await seedCartProduct(admin, category.id, `Switch probe ${token()}`, '15.00');
      const siteHost = new URL(frontendUrl).host;
      // Return-path shaped values in the query: the switch must neither follow nor echo them.
      const targets = [
        `/products/${product.id}`,
        `/products/${product.id}?next=//evil.test`,
        `/products/${product.id}?returnTo=https://evil.test`,
        `/products/${product.id}?redirect=${encodeURIComponent('/\\evil.test')}`,
      ];
      const context = await banglaContext(browser, { baseURL: frontendUrl });
      try {
        const page = await context.newPage();
        const hosts = new Set<string>();
        page.on('request', (request) => hosts.add(new URL(request.url()).host));
        for (const target of targets) {
          await page.goto(target);
          const button = switchIn(page);
          await expect(button, 'exactly one switch in the header').toHaveCount(1);
          const before = { url: page.url(), cookies: await cookieNames(context) };
          hosts.clear();
          await button.click();
          await expect(page.locator('html')).toHaveAttribute('lang', 'en');
          await page.waitForLoadState('networkidle');
          expect(page.url(), 'the URL is unchanged').toBe(before.url);
          expect(new URL(page.url()).host, 'still on the site').toBe(siteHost);
          expect(page.url(), 'the locale is never in the URL').not.toMatch(/locale|lang=|NEXT_LOCALE/i);
          expect([...hosts].filter((host) => host.includes('evil.test')), 'nothing is requested from the hostile host').toEqual([]);
          // The API's own `XSRF-TOKEN` (set on 127.0.0.1 by the session restore whichever port answers) is not the switch's.
          const added = (await cookieNames(context)).filter((name) => !before.cookies.includes(name) && name !== 'XSRF-TOKEN');
          expect(added, 'no cookie but NEXT_LOCALE is written').toEqual([]);
          const locale = (await context.cookies()).find(({ name }) => name === localeCookieName);
          expect(locale?.value, 'the cookie holds the chosen language').toBe('en');
          await expect(page.locator('html')).toHaveAttribute('lang', 'en');
          // Back to Bangla for the next target.
          await switchIn(page).click();
          await expect(page.locator('html')).toHaveAttribute('lang', 'bn');
        }
      } finally {
        await context.close();
      }
    });
});
