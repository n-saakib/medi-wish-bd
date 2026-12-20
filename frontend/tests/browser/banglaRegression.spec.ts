import type { APIRequest, Browser, BrowserContext, Page } from '@playwright/test';
import { createCategory, expect, getProduct, staffContext, token, updateProduct } from './catalogSupport';
import { downloadFrom, createF3, exportFileName, parseCsv, parseXlsx } from './catalogExportSupport';
import { seedCartProduct, test, waitForHydration } from './cartSupport';
import {
  banglaContext, bengaliDigits, bnDefaultSite, catalogCopy, firstVisitContextOptions, localeCookie, readHtmlLang,
  type Locale,
} from './localeSupport';
import { parseReportCsv, reportCsvHeader } from './reportsSupport';
import { startStorefront } from './storefrontServer';
import { apiUrl, cachedSitePort, frontendUrl, outageSitePort } from './testApi';

/**
 * Ticket 65 T6 regression specs (R-65-02 pin guard, R-65-03 no locale leak through caches, R-65-04 export files unchanged
 * from a Bangla page), against the real jar, PostgreSQL and the built Next servers. The pin guard fails fast when the
 * English test pins (Playwright `webServer` env, `startStorefront` default, the test API's default locale) are lost:
 * every existing English assertion in the suite would otherwise fail one by one. Bangla copy is read from the catalogs
 * (`catalogCopy`), never written here; synthetic data only.
 *
 * Written test-first on 2026-12-20. Before the feature the opt-in group fails (no cookie is read, the site and the API
 * answer English) and R-65-03 fails at its first Bangla page; R-65-04's English downloads pass but its Bangla page does
 * not exist yet.
 */
const regression = (...extra: string[]) => ({ tag: ['@t65', '@t65-T6', '@regression', ...extra] });

const bengaliLetters = /[\u0980-\u09FF]/;

/** `lang` of `path` on `origin` in a fresh context (no cookie unless `options` give one). */
async function langOf(browser: Browser, origin: string, path: string, options = {}): Promise<string | null> {
  const context = await browser.newContext({ baseURL: origin, ...options });
  try {
    const page = await context.newPage();
    await page.goto(path);
    return await readHtmlLang(page);
  } finally {
    await context.close();
  }
}

/** The `message` of a refused API request with no body (a `400`), with an optional `Accept-Language`. */
async function apiMessage(playwright: { request: APIRequest }, acceptLanguage?: string): Promise<string> {
  const http = await playwright.request.newContext({
    baseURL: apiUrl, extraHTTPHeaders: acceptLanguage === undefined ? {} : { 'Accept-Language': acceptLanguage },
  });
  try {
    const response = await http.post('/api/auth/register', { data: {} });
    expect(response.status(), 'an empty registration is refused').toBe(400);
    const message = ((await response.json()) as { message?: string }).message;
    expect(typeof message === 'string' && message !== '', 'the refusal carries a message').toBe(true);
    return message as string;
  } finally {
    await http.dispose();
  }
}

// ───────────────────────────────────────────── R-65-02 ─────────────────────────────────────────────

test.describe('R-65-02 pin guard', () => {
  test('R-65-02 without opt-in the page, a manual context, the second sites and the API answer English',
    regression(), async ({ page, browser, playwright }) => {
      test.setTimeout(240_000);
      await page.goto('/');
      expect(await readHtmlLang(page), 'the `page` fixture is English (the `use` options pin)').toBe('en');
      expect(await langOf(browser, frontendUrl, '/'), 'a manual context is English (the server pin reaches contexts the `use` options do not)')
        .toBe('en');

      // The default start of a second site is English: the cached second site and the outage site (every outage spec
      // starts its site through `startStorefront`, so one default start covers the pin they share).
      const cached = await startStorefront(cachedSitePort, apiUrl);
      try {
        expect(await langOf(browser, cached.origin, '/'), 'the cached second site is English').toBe('en');
      } finally {
        await cached.stop();
      }
      const outage = await startStorefront(outageSitePort, 'http://127.0.0.1:9');
      try {
        expect(await langOf(browser, outage.origin, '/categories'), 'the outage site is English').toBe('en');
      } finally {
        await outage.stop();
      }

      const message = await apiMessage(playwright);
      expect(bengaliLetters.test(message), 'the API message with no header is English').toBe(false);
    });

  test('R-65-02 with opt-in the pinned site, the production-default site and the API answer Bangla',
    regression('@t65-bn-default'), async ({ browser, playwright }) => {
      test.setTimeout(240_000);
      const context = await banglaContext(browser, { baseURL: frontendUrl });
      try {
        const page = await context.newPage();
        await page.goto('/');
        expect(await readHtmlLang(page), 'banglaContext() opts in on the pinned site').toBe('bn');
      } finally {
        await context.close();
      }

      const site = await bnDefaultSite();
      try {
        expect(await langOf(browser, site.origin, '/', firstVisitContextOptions),
          'a first visit with no cookie and an English browser is Bangla on the production-default site').toBe('bn');
      } finally {
        await site.stop();
      }

      const english = await apiMessage(playwright);
      const bangla = await apiMessage(playwright, 'bn');
      expect(bengaliLetters.test(bangla), 'Accept-Language: bn gives a Bangla message').toBe(true);
      expect(bangla).not.toBe(english);
    });
});

// ───────────────────────────────────────────── R-65-03 ─────────────────────────────────────────────

/** Two contexts on `origin`, one per language, each opted in with its own cookie. */
async function pair(browser: Browser, origin: string): Promise<{ bn: BrowserContext; en: BrowserContext }> {
  return { bn: await banglaContext(browser, { baseURL: origin }, 'bn'), en: await banglaContext(browser, { baseURL: origin }, 'en') };
}

/** The `Cache-Control` of the document a page load answered: never shared-cacheable for a cookie-dependent page. */
function expectNotShared(cacheControl: string | undefined, what: string): void {
  expect(/\b(public|s-maxage)\b/i.test(cacheControl ?? ''), `${what}: ${cacheControl ?? 'no Cache-Control'}`).toBe(false);
}

test.describe('R-65-03 no locale leak through caches', () => {
  test('R-65-03 each context sees its own language on the pinned and the cached second site, before and after a staff edit',
    regression('@cross-20-65'), async ({ browser, actors }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Leak probe ${token()}`);
      const product = await seedCartProduct(admin, category.id, `Leak probe ${token()}`, '45.00');
      const paths = ['/', `/categories/${category.id}`, `/products/${product.id}`];

      const probe = async (origin: string, label: string) => {
        const { bn, en } = await pair(browser, origin);
        try {
          const a = await bn.newPage();
          const b = await en.newPage();
          for (const path of paths) {
            const first = await a.goto(path);
            const second = await b.goto(path);
            expect(await readHtmlLang(a), `${label} ${path}: A is Bangla`).toBe('bn');
            expect(await readHtmlLang(b), `${label} ${path}: B is English`).toBe('en');
            expectNotShared(first?.headers()['cache-control'], `${label} ${path} (A)`);
            expectNotShared(second?.headers()['cache-control'], `${label} ${path} (B)`);
          }
          await a.goto(paths[0]);
          expect(await readHtmlLang(a), `${label}: A reloads in Bangla after B was served`).toBe('bn');
          expect(await readHtmlLang(b), `${label}: B stays English`).toBe('en');
          // The existing `no-store` headers on private areas are unchanged.
          for (const path of ['/staff', '/admin/users', '/track']) {
            const response = await bn.request.get(path);
            expect(response.headers()['cache-control'], `${label} ${path} keeps no-store`).toMatch(/no-store/);
          }
          return { a, b };
        } catch (error) {
          await bn.close();
          await en.close();
          throw error;
        }
      };

      const renamed = `Leak probe renamed ${token()}`;
      const sees = async (page: Page, name: string, label: string) => {
        await expect(async () => {
          await page.goto(`/products/${product.id}`);
          await expect(page.getByRole('heading', { level: 1 })).toContainText(name);
        }, label).toPass({ timeout: 30_000 });
      };

      let renamedOnce = false;
      for (const [origin, label] of [[frontendUrl, 'pinned site'], [`http://127.0.0.1:${cachedSitePort}`, 'cached second site']] as const) {
        const second = label === 'cached second site' ? await startStorefront(cachedSitePort, apiUrl) : null;
        try {
          const { a, b } = await probe(origin, label);
          try {
            // Staff edit the Product; both languages see the fresh value (the first run edits, the second reads it).
            if (!renamedOnce) {
              await updateProduct(admin, await getProduct(admin, product.id), { name: renamed });
              renamedOnce = true;
            }
            await sees(a, renamed, `${label}: A sees the edit`);
            await sees(b, renamed, `${label}: B sees the edit`);
            expect(await readHtmlLang(a)).toBe('bn');
            expect(await readHtmlLang(b)).toBe('en');
          } finally {
            await a.context().close();
            await b.context().close();
          }
        } finally {
          await second?.stop();
        }
      }
    });
});

// ───────────────────────────────────────────── R-65-04 ─────────────────────────────────────────────

type Downloaded = { fileName: string; bytes: Buffer };

/** The catalog export of the Products page in `locale`, in `format`, through the real dialog. */
async function catalogExport(page: Page, locale: Locale, format: 'csv' | 'xlsx'): Promise<Downloaded> {
  await page.goto('/staff/products');
  expect(await readHtmlLang(page), 'the Products page is in the language under test').toBe(locale);
  const open = page.getByRole('button', { name: catalogCopy(locale, 'catalog', 'export'), exact: true });
  await waitForHydration(open);
  await open.click();
  const dialog = page.getByRole('dialog');
  await dialog.locator(`input[name="export-format"][value="${format}"]`).check();
  return downloadFrom(page, () => dialog.getByRole('button', { name: catalogCopy(locale, 'catalog', 'exportDownload'), exact: true }).click());
}

/** The report CSV of the Reports page in `locale` (the range the page shows). */
async function reportExport(page: Page, locale: Locale): Promise<Downloaded> {
  await page.goto('/staff/reports');
  expect(await readHtmlLang(page), 'the Reports page is in the language under test').toBe(locale);
  const button = page.getByRole('button', { name: catalogCopy(locale, 'staffReports', 'download'), exact: true });
  await waitForHydration(button);
  await expect(button).toBeEnabled();
  return downloadFrom(page, () => button.click());
}

test.describe('R-65-04 export files from a Bangla page', () => {
  test('R-65-04 the catalog CSV and XLSX and the report CSV from the Bangla page equal the English ones: names, headers and Latin figures',
    regression('@cross-22-65', '@cross-51-65'), async ({ browser, actors }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      await createF3(admin);
      const staff = await staffContext(browser, 'admin');
      try {
        const inLocale = async (locale: Locale) => {
          await staff.context.addCookies([localeCookie(locale)]);
          return {
            csv: await catalogExport(staff.page, locale, 'csv'),
            xlsx: await catalogExport(staff.page, locale, 'xlsx'),
            report: await reportExport(staff.page, locale),
          };
        };
        const bangla = await inLocale('bn');
        const english = await inLocale('en');

        expect(bangla.csv.fileName, 'the catalog CSV name').toBe(english.csv.fileName);
        expect(bangla.csv.fileName).toMatch(exportFileName);
        expect(bangla.xlsx.fileName, 'the catalog XLSX name').toBe(english.xlsx.fileName);
        expect(bangla.xlsx.fileName).toMatch(exportFileName);
        expect(bangla.report.fileName, 'the report CSV name').toBe(english.report.fileName);

        const csv = (file: Downloaded) => parseCsv(file.bytes);
        expect(csv(bangla.csv)[0], 'catalog CSV headers are the English column names').toEqual(csv(english.csv)[0]);
        expect(bangla.csv.bytes.equals(english.csv.bytes), 'the catalog CSV is byte-equal').toBe(true);
        const xlsx = { bn: parseXlsx(bangla.xlsx.bytes), en: parseXlsx(english.xlsx.bytes) };
        expect(xlsx.bn.sheetName).toBe(xlsx.en.sheetName);
        expect(xlsx.bn.rows[0], 'catalog XLSX headers are the English column names').toEqual(xlsx.en.rows[0]);
        expect(xlsx.bn.rows, 'the catalog XLSX holds the same cells').toEqual(xlsx.en.rows);

        const reports = { bn: parseReportCsv(bangla.report.bytes), en: parseReportCsv(english.report.bytes) };
        const figures = (row: typeof reports.bn) => ({ ...row, generatedAt: undefined, dataAsOf: undefined });
        expect(Object.keys(reports.bn), 'report CSV headers are the English column names').toEqual([...reportCsvHeader]);
        expect(figures(reports.bn), 'the report figures are equal').toEqual(figures(reports.en));

        const digits = new RegExp(`[${bengaliDigits}]`);
        for (const [what, text] of [
          ['catalog CSV', bangla.csv.bytes.toString('utf8')], ['catalog XLSX', xlsx.bn.rows.flat().join('\n')],
          ['report CSV', bangla.report.bytes.toString('utf8')],
        ] as const) {
          expect(digits.test(text), `${what} holds Latin digits only`).toBe(false);
        }
      } finally {
        await staff.context.close();
      }
    });
});
