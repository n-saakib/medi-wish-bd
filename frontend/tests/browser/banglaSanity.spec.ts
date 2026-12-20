import type { Browser, BrowserContext, Page } from '@playwright/test';
import {
  addToCartBangla, cartHeading, cartLine, cartLink, expectBanglaPage, languageSwitch, openResultBangla, searchBangla,
  signInBangla,
} from './banglaJourneySupport';
import { createCategory, expect, token } from './catalogSupport';
import { seedCartProduct, test, watchHydration } from './cartSupport';
import { banglaCopy, bnDefaultSite, firstVisitContextOptions, localeCookieName, readHtmlLang } from './localeSupport';
import { word } from './searchSupport';

/**
 * Ticket 65 sanity (S-65-01, S-65-02): the first visit of an English browser without a cookie, on the production-default
 * site (the second `next start`, port 3118, `MEDI_WISH_DEFAULT_LOCALE` removed), is Bangla through the shortest shopping
 * journey, a failed sign-in and the language switch. Each case finishes in under 60 s. Bangla text comes from
 * `messages/bn.json` through `banglaCopy`, never from a literal; the language switch is found by role and its name.
 */
const sanity = { tag: ['@t65', '@t65-sanity', '@smoke', '@t65-bn-default'] };

test.describe.configure({ mode: 'serial' });

let site: Awaited<ReturnType<typeof bnDefaultSite>> | undefined;

test.beforeAll(async () => {
  test.setTimeout(120_000);
  site = await bnDefaultSite();
});

test.afterAll(async () => {
  test.setTimeout(30_000);
  const running = site;
  site = undefined;
  await running?.stop();
});

/** A first visit: an English browser, no cookie, pointed at the Bangla-default site. */
async function firstVisit(browser: Browser): Promise<{ context: BrowserContext; page: Page; hydration: ReturnType<typeof watchHydration> }> {
  const context = await browser.newContext({ ...firstVisitContextOptions, baseURL: site!.origin });
  const page = await context.newPage();
  return { context, page, hydration: watchHydration(page) };
}

test('S-65-01 first visit: home, search, Product, cart and a failed sign-in are Bangla', sanity,
  async ({ browser, actors }) => {
    test.setTimeout(60_000);
    const admin = await actors('admin');
    const category = await createCategory(admin, `Sanity ${token()}`);
    const name = `${word()} Napa`;
    await seedCartProduct(admin, category.id, name, '30.00');
    const { context, page, hydration } = await firstVisit(browser);
    try {
      expect((await context.cookies()).filter((cookie) => cookie.name === localeCookieName), 'no language cookie yet')
        .toEqual([]);
      await page.goto('/');
      await expectBanglaPage(page);
      await expect(page.getByRole('banner').getByRole('link', { name: banglaCopy('header', 'trackOrder'), exact: true }))
        .toBeVisible();

      await searchBangla(page, name);
      expect(await readHtmlLang(page), 'results page lang').toBe('bn');
      await openResultBangla(page, name);
      expect(await readHtmlLang(page), 'Product page lang').toBe('bn');

      await addToCartBangla(page);
      await cartLink(page).click();
      await expect(cartHeading(page)).toBeVisible();
      expect(await readHtmlLang(page), 'cart page lang').toBe('bn');
      await expect(cartLine(page, name)).toBeVisible();

      await signInBangla(page, `nobody-${token()}`, 'Wrong-Passw0rd!');
      await expect(page.getByText(banglaCopy('errors', 'authenticationFailed'), { exact: true })).toBeVisible();
      expect(await readHtmlLang(page), 'sign-in page lang').toBe('bn');
      hydration.expectNone();
    } finally {
      await context.close();
    }
  });

test('S-65-02 the switch toggles English and back on /cart without changing the address', sanity,
  async ({ browser }) => {
    test.setTimeout(60_000);
    const { context, page, hydration } = await firstVisit(browser);
    try {
      await page.goto('/cart');
      await expect(cartHeading(page)).toBeVisible();
      expect(await readHtmlLang(page)).toBe('bn');
      const address = page.url();

      const toEnglish = languageSwitch(page, 'bn');
      await expect(toEnglish, 'the switch shows English while the page is Bangla').toBeVisible();
      await toEnglish.click();
      await expect.poll(() => readHtmlLang(page), 'lang after the switch').toBe('en');
      expect(page.url()).toBe(address);

      await page.reload();
      expect(await readHtmlLang(page), 'English persists across a reload').toBe('en');
      const toBangla = languageSwitch(page, 'en');
      await expect(toBangla, 'the switch shows Bangla while the page is English').toBeVisible();
      await toBangla.click();
      await expect.poll(() => readHtmlLang(page), 'lang after switching back').toBe('bn');
      await expect(cartHeading(page)).toBeVisible();
      expect(page.url()).toBe(address);
      hydration.expectNone();
    } finally {
      await context.close();
    }
  });
