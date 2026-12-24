import type { APIRequestContext, Browser, BrowserContext, Page, Request, Response } from '@playwright/test';
import { AddressApi, syntheticAddress } from './addressSupport';
import { ApiSession, apiStaff } from './apiSession';
import {
  addToCartBangla, amountAfterLabel, cartHeading, cartLine, cartLink, capturedFor, expectBanglaPage, hasBengali,
  languageSwitch, lookUpGuestOrder, notificationTemplate, openResultBangla, searchBangla, shownAmounts, signInBangla,
  signInBanglaAndLand,
} from './banglaJourneySupport';
import { bengaliOf, freshMobile } from './bengaliDigitsSupport';
import { cartApi, seedCartProduct, test, waitForHydration, watchHydration, writeStoredCart, type StoredCart } from './cartSupport';
import {
  createCategory, createProduct, expect, getProduct, medicineDraft, staffContext, token, updateProduct,
} from './catalogSupport';
import {
  checkoutTotal, expectPlacementResponse, isPlacementRequest, orderIdOf, placeAccountOrderThroughApi,
  placementResponseWhere, storedOrders, syntheticRecipient, trackingNumberPattern,
} from './checkoutSupport';
import { recordDiagnostic } from './diagnostics';
import { discountApi, discountDraft, getDiscountProduct } from './discountSupport';
import { deliveryPerson } from './dispatchSupport';
import {
  banglaContext, banglaCopy, bnDefaultSite, catalogCopy, expectDigitSet, firstVisitContextOptions, latinDigits,
  localeCookie, localeCookieMaxAgeSeconds, localeCookieName, readHtmlLang, type Locale,
} from './localeSupport';
import { plainOrder } from './manualReviewSupport';
import { syntheticDigits, storedProfile } from './profileSupport';
import {
  accountSender, approvedRefund, isRefundRecordRequest, recordedRows, refundableOrder, seedRecordProducts,
} from './refundSupport';
import { word } from './searchSupport';
import { startStorefront } from './storefrontServer';
import { registerThroughApi, syntheticCustomer } from './support';
import { apiUrl, cachedSitePort, frontendUrl } from './testApi';

/**
 * Ticket 65: the Bangla default, the language switch, the Bangla journeys, Bengali digits in typed fields, the hostile
 * locale cookie and caches per language, against the real jar, PostgreSQL and the built Next servers. Bangla text comes
 * from `messages/bn.json` (`banglaCopy`), never from a literal; English from `messages/en.json`. The first block runs on
 * the production-default site (a second `next start` on port 3118 with `MEDI_WISH_DEFAULT_LOCALE` removed), so a visit
 * with no cookie is Bangla there; the other cases use the pinned English site and opt in with the `NEXT_LOCALE` cookie.
 * Synthetic data only; no value is written to a title or message.
 */
const t65 = (...extra: string[]) => ({ tag: ['@t65', ...extra] });

type HydrationWatch = ReturnType<typeof watchHydration>;
type Opened = { context: BrowserContext; page: Page; hydration: HydrationWatch };

/** A Bangla page of a fresh context on the pinned site (the cookie opts in). */
async function bnPage(browser: Browser): Promise<Opened> {
  const context = await banglaContext(browser, { baseURL: frontendUrl });
  const page = await context.newPage();
  return { context, page, hydration: watchHydration(page) };
}

/** Runs `body` on a Bangla page of the pinned site and closes its context afterwards. */
async function inBangla<T>(browser: Browser, body: (page: Page) => Promise<T>): Promise<T> {
  const { context, page } = await bnPage(browser);
  try {
    return await body(page);
  } finally {
    await context.close();
  }
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The one switch button of the header: it shows the other language in a `<span lang>`. */
const headerSwitch = (page: Page) => page.locator('header button:has(span[lang])');

async function languageCookie(context: BrowserContext) {
  return (await context.cookies()).find((cookie) => cookie.name === localeCookieName);
}

async function cookieNames(context: BrowserContext): Promise<string[]> {
  return (await context.cookies()).map(({ name }) => name).sort();
}

async function expectLanguageCookie(context: BrowserContext, locale: Locale): Promise<void> {
  await expect.poll(async () => (await languageCookie(context))?.value, `the ${localeCookieName} cookie`).toBe(locale);
  const cookie = (await languageCookie(context))!;
  expect(cookie.path, 'Path').toBe('/');
  expect(cookie.sameSite, 'SameSite').toBe('Lax');
  expect(cookie.httpOnly, 'not HttpOnly: the switch writes it from the browser').toBe(false);
  expect(cookie.secure, 'not Secure over http').toBe(false);
  const lifetime = cookie.expires - Date.now() / 1000;
  expect(Math.abs(lifetime - localeCookieMaxAgeSeconds), 'Max-Age of one year (±5 min)').toBeLessThan(300);
}

/** The switch is pressed (with `key`, or clicked), focus stays on it, the page declares `to` and the cookie says `to`. */
async function pressSwitch(page: Page, context: BrowserContext, from: Locale, to: Locale, key?: 'Enter' | 'Space'):
  Promise<void> {
  const button = languageSwitch(page, from);
  await expect(button, `the switch shows the ${to === 'en' ? 'English' : 'Bangla'} name`).toBeVisible();
  if (key) {
    await waitForHydration(button);
    await button.focus();
    await page.keyboard.press(key);
  } else {
    await button.click();
  }
  await expect.poll(() => readHtmlLang(page), `lang after switching to ${to}`).toBe(to);
  await expectLanguageCookie(context, to);
  await expect(languageSwitch(page, to), 'the switch now names the other language').toBeVisible();
  await expect(languageSwitch(page, to), 'focus stays on the switch').toBeFocused();
}

/* ------------------------------------------------------------------ the hostile locale cookie */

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
function checkPage({ name, expected, reflected }: (typeof hostile)[number], lang: string | null | undefined, html: string):
  void {
  check(name, 'lang', expected === 'either' ? lang === 'bn' || lang === 'en' : lang === expected, `lang ${lang} is ${expected}`);
  if (reflected) check(name, 'reflected', !html.includes(reflected), 'the cookie value is not in the HTML');
}

const htmlLang = (html: string) => /<html[^>]*\blang="([^"]*)"/.exec(html)?.[1];

/* ------------------------------------------------------------------ the production-default site */

test.describe('the production-default site', () => {
  let site: Awaited<ReturnType<typeof bnDefaultSite>> | undefined;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    site = await bnDefaultSite();
  });

  test.afterAll(async () => {
    test.setTimeout(60_000);
    const running = site;
    site = undefined;
    await running?.stop();
  });

  /** A first visit: an English browser, no cookie, pointed at the Bangla-default site. */
  async function firstVisit(browser: Browser): Promise<Opened> {
    const context = await browser.newContext({ ...firstVisitContextOptions, baseURL: site!.origin });
    const page = await context.newPage();
    return { context, page, hydration: watchHydration(page) };
  }

  test('E2E-65-01 S-65-01 a first visit with no cookie is Bangla from home to cart, a failed sign-in, and a Customer sign-in',
    t65('@t65-T5', '@t65-bn-default', '@t65-sanity', '@smoke', '@regression'), async ({ browser, actors }) => {
      const admin = await actors('admin');
      const customer = await actors('customer');
      const category = await createCategory(admin, `Sanity ${token()}`);
      const name = `${word()} Napa`;
      await seedCartProduct(admin, category.id, name, '30.00');
      const { context, page, hydration } = await firstVisit(browser);
      try {
        await test.step('with no cookie the home page is Bangla', async () => {
          expect(await languageCookie(context), 'no language cookie yet').toBeUndefined();
          await page.goto('/');
          await expectBanglaPage(page);
          await expect(page.getByRole('banner').getByRole('link', { name: banglaCopy('header', 'trackOrder'), exact: true }))
            .toBeVisible();
        });

        await test.step('search, the Product page and the cart are Bangla', async () => {
          await searchBangla(page, name);
          expect(await readHtmlLang(page), 'results page lang').toBe('bn');
          await openResultBangla(page, name);
          expect(await readHtmlLang(page), 'Product page lang').toBe('bn');
          await addToCartBangla(page);
          await cartLink(page).click();
          await expect(cartHeading(page)).toBeVisible();
          expect(await readHtmlLang(page), 'cart page lang').toBe('bn');
          await expect(cartLine(page, name)).toBeVisible();
        });

        await test.step('the track page is Bangla', async () => {
          await page.goto('/track');
          await expectBanglaPage(page);
        });

        await test.step('a failed sign-in answers in Bangla on the Bangla form', async () => {
          await signInBangla(page, `nobody-${token()}`, 'Wrong-Passw0rd!');
          await expect(page.getByText(banglaCopy('errors', 'authenticationFailed'), { exact: true })).toBeVisible();
          await expectBanglaPage(page);
          await expect(page.getByLabel(banglaCopy('signIn', 'identifier'), { exact: true })).toBeVisible();
          await expect(page.getByRole('button', { name: banglaCopy('signIn', 'submit'), exact: true })).toBeVisible();
          await expect(languageSwitch(page, 'bn')).toBeVisible();
        });

        await test.step('a Customer signs in through the Bangla form and opens /account in Bangla', async () => {
          const signOut = page.getByRole('button', { name: banglaCopy('header', 'signOut'), exact: true });
          await signInBangla(page, customer.user.username, customer.user.password);
          await expect(page, 'signed in and landed').toHaveURL('/account');
          await expectBanglaPage(page);
          await expect(signOut).toBeVisible();
          await expect(languageSwitch(page, 'bn')).toBeVisible();
          await page.goto('/account');
          await expectBanglaPage(page);
          await expect(page, '/account has its Bangla title').toHaveTitle(
            new RegExp(`^${escaped(banglaCopy('account', 'title'))} · ${escaped(banglaCopy('metadata', 'title'))}$`));
          await expect(signOut).toBeVisible();
        });
        hydration.expectNone();
      } finally {
        await context.close();
      }
    });

  test('E2E-65-03 SEC-65-03 S-65-02 a guest switches with Enter and Space; focus, address, cookie, reload and form language hold, and a hostile query is ignored',
    t65('@t65-T5', '@t65-bn-default', '@t65-sanity', '@smoke', '@a11y', '@security'), async ({ browser, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Switch probe ${token()}`);
      const product = await seedCartProduct(admin, category.id, `Switch probe ${token()}`, '15.00');
      const { context, page, hydration } = await firstVisit(browser);
      const identifier = (locale: Locale) =>
        page.getByLabel(catalogCopy(locale, 'signIn', 'identifier'), { exact: true });
      const submit = (locale: Locale) =>
        page.getByRole('button', { name: catalogCopy(locale, 'signIn', 'submit'), exact: true });
      try {
        await test.step('Enter on /track switches to English; the cookie, address and focus hold and survive a reload', async () => {
          await page.goto('/track');
          await expectBanglaPage(page);
          expect(await languageCookie(context), 'no cookie before a choice').toBeUndefined();
          const address = page.url();
          await pressSwitch(page, context, 'bn', 'en', 'Enter');
          expect(page.url(), 'the address does not change').toBe(address);
          await expect(page.getByRole('main').getByRole('heading', { level: 1,
            name: catalogCopy('en', 'tracking', 'title'), exact: true })).toBeVisible();
          await expect(page, 'the title follows the language: the page title, then the brand').toHaveTitle(
            new RegExp(`^(.+ · )?${escaped(catalogCopy('en', 'metadata', 'title'))}$`));
          await page.reload();
          expect(await readHtmlLang(page), 'English survives a reload').toBe('en');
        });

        await test.step('on /sign-in Space and a click change the form language both ways', async () => {
          await page.goto('/sign-in');
          expect(await readHtmlLang(page), 'English survives navigation').toBe('en');
          await expect(identifier('en')).toBeVisible();
          await expect(submit('en')).toBeVisible();
          await pressSwitch(page, context, 'en', 'bn', 'Space');
          await expect(identifier('bn')).toBeVisible();
          await expect(submit('bn')).toBeVisible();
          await page.reload();
          expect(await readHtmlLang(page), 'Bangla survives a reload').toBe('bn');
          await pressSwitch(page, context, 'bn', 'en');
          await expect(identifier('en')).toBeVisible();
          await expect(submit('en')).toBeVisible();
          await pressSwitch(page, context, 'en', 'bn');
          await expect(submit('bn')).toBeVisible();
        });

        await test.step('on /cart the switch toggles both ways without changing the address', async () => {
          await page.goto('/cart');
          await expect(cartHeading(page)).toBeVisible();
          expect(await readHtmlLang(page)).toBe('bn');
          const address = page.url();
          await pressSwitch(page, context, 'bn', 'en');
          expect(page.url()).toBe(address);
          await page.reload();
          expect(await readHtmlLang(page), 'English persists across a reload').toBe('en');
          await pressSwitch(page, context, 'en', 'bn');
          await expect(cartHeading(page)).toBeVisible();
          expect(page.url()).toBe(address);
        });

        await test.step('a hostile query is neither followed nor echoed, and only NEXT_LOCALE is written', async () => {
          const siteHost = new URL(site!.origin).host;
          const hosts = new Set<string>();
          page.on('request', (request) => hosts.add(new URL(request.url()).host));
          // Return-path shaped values in the query: the switch must neither follow nor echo them.
          await page.goto(`/products/${product.id}?next=//evil.test&returnTo=https://evil.test`
            + `&redirect=${encodeURIComponent('/\\evil.test')}`);
          const button = headerSwitch(page);
          await expect(button, 'exactly one switch in the header').toHaveCount(1);
          const before = { url: page.url(), cookies: await cookieNames(context) };
          hosts.clear();
          await button.click();
          await expect(page.locator('html')).toHaveAttribute('lang', 'en');
          await page.waitForLoadState('networkidle');
          expect(page.url(), 'the URL is unchanged').toBe(before.url);
          expect(new URL(page.url()).host, 'still on the site').toBe(siteHost);
          expect(page.url(), 'the locale is never in the URL').not.toMatch(/locale|lang=|NEXT_LOCALE/i);
          expect([...hosts], 'the refresh of the switch is seen').toContain(siteHost);
          expect([...hosts].filter((host) => host.includes('evil.test')), 'nothing is requested from the hostile host').toEqual([]);
          // The API's own `XSRF-TOKEN` (set on 127.0.0.1 by the session restore whichever port answers) is not the switch's.
          const added = (await cookieNames(context)).filter((name) => !before.cookies.includes(name) && name !== 'XSRF-TOKEN');
          expect(added, 'no cookie but NEXT_LOCALE is written').toEqual([]);
          expect((await languageCookie(context))?.value, 'the cookie holds the chosen language').toBe('en');
        });
        hydration.expectNone();
      } finally {
        await context.close();
      }
    });

  test('E2E-65-03 a Moderator switches on /staff/orders and stays signed in; a Customer\'s choice on /sign-in survives signing in and out, and a switch reaches a second tab on its next load',
    t65('@t65-T5', '@t65-bn-default', '@a11y'), async ({ browser, actors }) => {
      const moderator = await actors('moderator');
      const customer = await actors('customer');

      await test.step('a Moderator switches on /staff/orders and stays signed in', async () => {
        const { context, page, hydration } = await firstVisit(browser);
        const heading = (locale: Locale) =>
          page.getByRole('heading', { level: 1, name: catalogCopy(locale, 'staffOrders', 'title'), exact: true });
        try {
          await signInBangla(page, moderator.user.username, moderator.user.password);
          await expect(page).toHaveURL('/staff');
          await page.goto('/staff/orders');
          await expect(heading('bn')).toBeVisible();
          await pressSwitch(page, context, 'bn', 'en');
          await expect(heading('en')).toBeVisible();
          await expect(page, 'still on the staff page, not sent to sign-in').toHaveURL('/staff/orders');
          await page.reload();
          expect(await readHtmlLang(page)).toBe('en');
          await expect(heading('en')).toBeVisible();
          await pressSwitch(page, context, 'en', 'bn');
          await expect(heading('bn')).toBeVisible();
          hydration.expectNone();
        } finally {
          await context.close();
        }
      });

      await test.step('a Customer\'s choice survives signing in, a second tab and signing out', async () => {
        const { context, page, hydration } = await firstVisit(browser);
        try {
          await page.goto('/sign-in');
          await pressSwitch(page, context, 'bn', 'en');
          await page.getByLabel(catalogCopy('en', 'signIn', 'identifier'), { exact: true }).fill(customer.user.username);
          await page.getByLabel(catalogCopy('en', 'signIn', 'password'), { exact: true }).fill(customer.user.password);
          await page.getByRole('button', { name: catalogCopy('en', 'signIn', 'submit'), exact: true }).click();
          await page.waitForURL((url) => url.pathname !== '/sign-in');
          expect(await readHtmlLang(page), 'English survives signing in').toBe('en');
          const signOut = page.getByRole('button', { name: catalogCopy('en', 'header', 'signOut'), exact: true });
          await expect(signOut, 'signed in, in English').toBeVisible();

          const second = await context.newPage();
          await second.goto('/');
          expect(await readHtmlLang(second), 'a second tab opens in English').toBe('en');

          await signOut.click();
          await expect(signOut).toHaveCount(0);
          expect(await readHtmlLang(page), 'English survives signing out').toBe('en');
          await second.reload();
          expect(await readHtmlLang(second), 'the second tab is still English after the sign-out').toBe('en');

          await pressSwitch(page, context, 'en', 'bn');
          await second.reload();
          expect(await readHtmlLang(second), 'a switch in one tab reaches the other on its next load').toBe('bn');
          await second.close();
          hydration.expectNone();
        } finally {
          await context.close();
        }
      });
    });

  test('SEC-65-01 each hostile NEXT_LOCALE value is answered 200 (the oversized one may be refused with a 4xx) in a valid language, is not in the server HTML, and logs no error',
    t65('@chrome-only', '@t65-T6', '@t65-bn-default', '@security'), async ({ browser, playwright }) => {
      test.setTimeout(240_000);
      const http = await playwright.request.newContext({ baseURL: site!.origin });
      try {
        for (const cookie of hostile) {
          const { name, value } = cookie;

          await test.step(`${name}: the raw request`, async () => {
            const response = await http.get('/', { headers: { Cookie: `${localeCookieName}=${value}` }, failOnStatusCode: false });
            const status = response.status();
            if (name === 'oversized' && status >= 400 && status < 500) return; // the server's own header-size refusal
            expect(status, `${name}: answered`).toBe(200);
            const html = await response.text();
            checkPage(cookie, htmlLang(html), html);
          });

          await test.step(`${name}: the page load`, async () => {
            const context = await browser.newContext({ ...firstVisitContextOptions, baseURL: site!.origin });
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
              const status = response?.status() ?? 0;
              expect(status, `${name}: never a server error`).toBeLessThan(500);
              if (name === 'oversized' && status >= 400) return;
              expect(status, `${name}: answered`).toBe(200);
              checkPage(cookie, await readHtmlLang(page), await page.content());
              check(name, 'console', errors.length === 0, 'no console error');
            } finally {
              await context.close();
            }
          });
        }
        // With no cookie and an English `Accept-Language`, Bangla is the product default.
        const first = await http.get('/', { headers: { 'Accept-Language': 'en-US,en' } });
        expect(htmlLang(await first.text()), 'the production default is Bangla').toBe('bn');
      } finally {
        await http.dispose();
      }
    });
});

/* ------------------------------------------------------------------ Bangla journeys on the pinned site */

/** The stored status of the Order, read from the database. */
function statusOf(trackingNumber: string): string {
  return storedOrders({ trackingNumbers: [trackingNumber] })[0]?.status ?? 'MISSING';
}

const fieldIds = { name: '#checkout-recipientName', mobile: '#checkout-mobile', address: '#checkout-addressLine', city: '#checkout-city' };

/** Waits for the checkout Summary to show `total` after its Bangla Total label, with Bengali digits. */
async function expectCheckoutTotal(page: Page, total: string): Promise<void> {
  await expect(page.getByRole('main').getByRole('heading', { level: 1, name: banglaCopy('checkout', 'title'), exact: true }))
    .toBeVisible();
  await expect.poll(async () => amountAfterLabel(await page.getByRole('main').locator('.totals').first().innerText(),
    banglaCopy('checkout', 'total')), { message: 'the Summary Total after the Total label', timeout: 15_000 }).toBe(total);
}

test('E2E-65-04 the guest Cash on Delivery journey in Bangla, with a rejected mobile, Bengali amounts, tracking and English notifications',
  t65('@t65-T5', '@regression'), async ({ browser, actors, api }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Journey ${token()}`);
    const product = await seedCartProduct(admin, category.id, `${word()} Napa`, '135.00');
    const lines = [{ productId: product.id, quantity: 2 }];
    const quote = await cartApi(api).quote(lines);
    const total = checkoutTotal(quote.summary.items);
    const recipient = syntheticRecipient();
    const { context, page, hydration } = await bnPage(browser);
    let placements = 0;
    page.on('request', (request: Request) => { if (isPlacementRequest(request)) placements += 1; });
    try {
      await test.step('from home to the cart, with the quote in Bengali digits', async () => {
        await page.goto('/');
        await expectBanglaPage(page);
        await searchBangla(page, product.name);
        await openResultBangla(page, product.name);
        await addToCartBangla(page, 2);
        await cartLink(page).click();
        await expect(cartHeading(page)).toBeVisible();
        await expect(cartLine(page, product.name)).toBeVisible();
        // The Summary is busy until the quote answers.
        await expect(page.getByRole('main').locator('.totals')).not.toHaveAttribute('aria-busy', 'true');
        const cartAmounts = shownAmounts(await page.getByRole('main').locator('.totals').innerText());
        expect(cartAmounts.map((amount) => amount.value), 'the cart Summary shows the API quote').toContain(quote.summary.items);
        for (const amount of cartAmounts) expectDigitSet(amount.raw, 'beng');
      });

      const place = page.getByRole('main').getByRole('button', { name: banglaCopy('checkout', 'placeOrder'), exact: true });
      await test.step('an invalid mobile is explained in Bangla and sends nothing', async () => {
        await page.getByRole('main').getByRole('link', { name: banglaCopy('cart', 'checkout'), exact: true }).click();
        await expect(page).toHaveURL('/checkout');
        await expectCheckoutTotal(page, total);
        await page.locator(fieldIds.name).fill(recipient.recipientName);
        await page.locator(fieldIds.mobile).fill('12345');
        await page.locator(fieldIds.address).fill(recipient.addressLine);
        await page.locator(fieldIds.city).fill(recipient.city);
        await place.click();
        await expect(page.getByRole('main').getByText(banglaCopy('addresses', 'fieldInvalid')).first(),
          'the invalid mobile is explained in Bangla').toBeVisible();
        expect(placements, 'an invalid mobile sends no placement').toBe(0);
      });

      const { trackingNumber, password } = await test.step('the Order is placed, with Latin codes and Bengali amounts', async () => {
        await page.locator(fieldIds.mobile).fill(recipient.mobile);
        const answered = placementResponseWhere(page);
        await place.click();
        const answer = await expectPlacementResponse(await answered, { status: 201, guest: true });
        const placed = { trackingNumber: answer.order.trackingNumber, password: answer.guestPassword! };
        expect(answer.order.summary.total, 'the placement total equals the quote and fee').toBe(total);

        const main = page.getByRole('main');
        await expect(main.getByRole('heading', { name: banglaCopy('checkout', 'placed'), exact: true })).toBeVisible();
        const code = main.locator('code');
        await expect(code.filter({ hasText: placed.trackingNumber }), 'a Latin Tracking Number').toBeVisible();
        await expect(code.filter({ hasText: placed.password }), 'a Latin password').toBeVisible();
        expect(placed.trackingNumber).toMatch(trackingNumberPattern);
        expect(placed.trackingNumber).not.toMatch(/[\u09E6-\u09EF]/);
        const placedAmounts = shownAmounts(await main.innerText());
        expect(placedAmounts.map((amount) => amount.value), 'the Order placed page shows the total').toContain(total);
        for (const amount of placedAmounts) expectDigitSet(amount.raw, 'beng');

        const stored = storedOrders({ trackingNumbers: [placed.trackingNumber] });
        expect(stored, 'exactly one Order exists').toHaveLength(1);
        expect(stored[0].paymentMethod).toBe('COD');
        expect(stored[0].status).toBe('PLACED');
        expect(stored[0].itemsTotal).toBe(quote.summary.items);
        return placed;
      });

      await test.step('tracking shows the same total, and the notifications stay English', async () => {
        await lookUpGuestOrder(page, trackingNumber, password);
        await expect(page).toHaveURL('/track/order');
        await expect.poll(async () => shownAmounts(await page.getByRole('main').innerText()).map((amount) => amount.value),
          '/track/order shows the same total').toContain(total);
        for (const amount of shownAmounts(await page.getByRole('main').innerText())) expectDigitSet(amount.raw, 'beng');
        await expect(page.getByRole('main').getByText(banglaCopy('orders', 'status.PLACED'), { exact: true }).first())
          .toBeVisible();

        const messages = await capturedFor(trackingNumber);
        const sms = notificationTemplate('notification.ORDER_PLACED.sms');
        for (const message of messages) expect(hasBengali(message.text), `${message.channel} stays English`).toBe(false);
        expect(messages.some((message) => message.channel === 'SMS' && sms.test(message.text)),
          'the placed SMS is the English template').toBe(true);
      });
      hydration.expectNone();
    } finally {
      await context.close();
    }
  });

test('E2E-65-06 a Moderator and a DeliveryPerson take an Order to Delivered through Bangla dialogs',
  t65('@chrome-only', '@t65-T5', '@regression'), async ({ browser, actors, api }) => {
    test.setTimeout(150_000);
    const admin = await actors('admin');
    const customer = await actors('customer');
    const category = await createCategory(admin, `Journey ${token()}`);
    const product = await seedCartProduct(admin, category.id, `${word()} Napa`, '135.00');
    const placed = await placeAccountOrderThroughApi(api, customer.user, [{ productId: product.id, quantity: 1 }],
      syntheticRecipient());
    const trackingNumber = placed.order.trackingNumber;
    const orderId = orderIdOf(trackingNumber);
    const moderator = await apiStaff(api, 'MODERATOR');
    const delivery = await deliveryPerson(api);

    const staff = await bnPage(browser);
    try {
      await test.step('the Moderator confirms and marks the Order ready', async () => {
        await signInBanglaAndLand(staff.page, moderator.user.username, moderator.user.password);
        await expect(staff.page).toHaveURL('/staff');
        await staff.page.goto(`/staff/orders/${orderId}`);
        await expect(staff.page.getByText(trackingNumber).first()).toBeVisible();

        const confirm = banglaCopy('staffOrders', 'confirm');
        await staff.page.getByRole('main').getByRole('button', { name: confirm, exact: true }).click();
        const confirmDialog = staff.page.getByRole('dialog');
        await expect(confirmDialog.getByRole('heading', { name: banglaCopy('staffOrders', 'dialogTitle'), exact: true }))
          .toBeVisible();
        await confirmDialog.getByRole('button', { name: confirm, exact: true }).click();
        await expect.poll(() => statusOf(trackingNumber), { message: 'the Order is confirmed', timeout: 20_000 })
          .toBe('CONFIRMED');
        await expect(staff.page.getByText(banglaCopy('staffOrders', 'status.CONFIRMED'), { exact: true }).first())
          .toBeVisible();

        await staff.page.getByRole('main').getByRole('button', { name: banglaCopy('dispatch', 'markReady'), exact: true })
          .click();
        const readyDialog = staff.page.getByRole('dialog');
        await expect(readyDialog.getByRole('heading', { name: banglaCopy('dispatch', 'readyTitle'), exact: true }))
          .toBeVisible();
        const select = readyDialog.getByLabel(banglaCopy('dispatch', 'deliveryPerson'), { exact: true });
        const option = select.locator('option').filter({ hasText: delivery.user.username });
        await expect(option).toHaveCount(1);
        await select.selectOption((await option.getAttribute('value'))!);
        await readyDialog.getByRole('button', { name: banglaCopy('dispatch', 'confirmReady'), exact: true }).click();
        await expect.poll(() => statusOf(trackingNumber), { message: 'the Order is ready', timeout: 20_000 })
          .toBe('READY_FOR_DELIVERY');
      });
    } finally {
      await staff.context.close();
    }

    const courier = await bnPage(browser);
    try {
      await test.step('the DeliveryPerson picks up and delivers', async () => {
        await signInBanglaAndLand(courier.page, delivery.user.username, delivery.user.password);
        await courier.page.goto('/delivery');
        const main = courier.page.getByRole('main');
        await expect(main.getByRole('heading', { level: 1, name: banglaCopy('delivery', 'title'), exact: true })).toBeVisible();
        await main.getByRole('button', { name: banglaCopy('delivery', 'tabs.READY_FOR_DELIVERY'), exact: true }).click();
        const card = main.getByRole('article').filter({ hasText: trackingNumber });
        await expect(card).toBeVisible();
        const cash = shownAmounts(await card.innerText());
        expect(cash.length, 'the card shows the cash to collect').toBeGreaterThan(0);
        for (const amount of cash) expectDigitSet(amount.raw, 'beng');

        const pickedUp = banglaCopy('delivery', 'pickedUp');
        await card.getByRole('button', { name: pickedUp, exact: true }).click();
        const pickupDialog = courier.page.getByRole('dialog');
        await expect(pickupDialog.getByRole('heading', { name: banglaCopy('delivery', 'dialogTitle'), exact: true }))
          .toBeVisible();
        await pickupDialog.getByRole('button', { name: pickedUp, exact: true }).click();
        await expect.poll(() => statusOf(trackingNumber), { message: 'the Order is out for delivery', timeout: 20_000 })
          .toBe('OUT_FOR_DELIVERY');

        await main.getByRole('button', { name: banglaCopy('delivery', 'tabs.OUT_FOR_DELIVERY'), exact: true }).click();
        const outCard = main.getByRole('article').filter({ hasText: trackingNumber });
        await expect(outCard).toBeVisible();
        await outCard.getByRole('button', { name: banglaCopy('delivery', 'deliveredButton'), exact: true }).click();
        const deliveredDialog = courier.page.getByRole('dialog');
        await expect(deliveredDialog.getByRole('heading', { name: banglaCopy('delivery', 'deliveredTitle'), exact: true }))
          .toBeVisible();
        await deliveredDialog.getByRole('button', { name: banglaCopy('delivery', 'confirmDelivered'), exact: true }).click();
        await expect.poll(() => statusOf(trackingNumber), { message: 'the Order is delivered', timeout: 20_000 })
          .toBe('DELIVERED');
        courier.hydration.expectNone();
      });
    } finally {
      await courier.context.close();
    }
    staff.hydration.expectNone();

    const messages = await capturedFor(trackingNumber);
    for (const message of messages) expect(hasBengali(`${message.subject ?? ''}${message.text}`), `${message.channel} stays English`)
      .toBe(false);
  });

/* ------------------------------------------------------------------ Bengali digits in typed fields */

type Match = (request: Request) => boolean;
type Sent = { status: number; body: Record<string, unknown> | null; response: Response };

/** `method` on the API origin with a path that satisfies `path`. */
const apiRoute = (method: string, path: (pathname: string) => boolean): Match => (request) => {
  const url = new URL(request.url());
  return request.method() === method && url.origin === apiUrl && path(url.pathname);
};

function jsonOf(text: string | null): Record<string, unknown> | null {
  return text === null ? null : JSON.parse(text) as Record<string, unknown>;
}

/** Runs `send`, which must send one request `match` selects, and returns its status, JSON body and response. */
async function sentBy(page: Page, match: Match, send: () => Promise<void>): Promise<Sent> {
  const calls: Request[] = [];
  const watch = (request: Request) => { if (match(request)) calls.push(request); };
  page.on('request', watch);
  try {
    const answered = page.waitForResponse((response) => match(response.request()));
    await send();
    const response = await answered;
    expect(calls, 'one press sends one request').toHaveLength(1);
    return { status: response.status(), body: jsonOf(response.request().postData()), response };
  } finally {
    page.off('request', watch);
  }
}

/** Opens the Bangla sign-in form, fills it by id and presses its button. */
async function fillSignIn(page: Page, identifier: string, password: string): Promise<() => Promise<void>> {
  await page.goto('/sign-in');
  const submit = page.getByRole('button', { name: banglaCopy('signIn', 'submit'), exact: true });
  await waitForHydration(submit);
  await page.locator('#sign-in-identifier').fill(identifier);
  await page.locator('#sign-in-password').fill(password);
  return () => submit.click();
}

const loginRoute = apiRoute('POST', (pathname) => pathname === '/api/auth/login');
const profileRoute = apiRoute('PUT', (pathname) => pathname === '/api/user/me/profile');

test('E2E-65-08 Bengali digits in the address, profile and checkout mobiles are shown, sent and stored as Latin',
  t65('@chrome-only', '@t65-T6'), async ({ browser, actors, api: http }) => {
    test.setTimeout(300_000);
    const admin = await actors('admin');
    const category = await createCategory(admin);
    const product = await seedCartProduct(admin, category.id, `Napa 500 ${Date.now()}`, '25.00');
    const line = { productId: product.id, quantity: 1, seenPrice: '25.00', name: product.name, saleUnit: product.saleUnit };

    await test.step('checkout places the same Order for the Latin and the Bengali mobile', async () => {
      const recipient = syntheticRecipient({ mobile: freshMobile() });
      const [latin, bengali] = await inBangla(browser, async (page) => {
        const place = async (mobile: string) => {
          await page.goto('/');
          await writeStoredCart(page, { v: 1, lines: [line] } satisfies StoredCart);
          await page.goto('/checkout');
          const submit = page.getByRole('button', { name: banglaCopy('checkout', 'placeOrder'), exact: true });
          await waitForHydration(submit);
          await page.locator(fieldIds.name).fill(recipient.recipientName);
          await page.locator(fieldIds.mobile).fill(mobile);
          await page.locator(fieldIds.address).fill(recipient.addressLine);
          await page.locator(fieldIds.city).fill(recipient.city);
          const shown = await page.locator(fieldIds.mobile).inputValue();
          const sent = await sentBy(page, isPlacementRequest, () => submit.click());
          const answer = await expectPlacementResponse(sent.response, { status: 201, guest: true });
          return { shown, body: sent.body, trackingNumber: answer.order.trackingNumber };
        };
        return [await place(recipient.mobile), await place(bengaliOf(recipient.mobile))];
      });
      expect(latin.shown).toBe(recipient.mobile);
      expect(bengali.shown, 'the field shows Latin digits after typing').toBe(recipient.mobile);
      expect({ ...bengali.body, placementId: undefined }, 'the same request body but for the placement id')
        .toEqual({ ...latin.body, placementId: undefined });
      expect((bengali.body?.address as { mobile: string }).mobile).toBe(recipient.mobile);
      const stored = storedOrders({ trackingNumbers: [latin.trackingNumber, bengali.trackingNumber] });
      expect(stored.map(({ mobile }) => mobile), 'both Orders are stored with the Latin mobile')
        .toEqual([recipient.mobile, recipient.mobile]);
    });

    const book = await AddressApi.register(http);
    const customer = book.user;
    await inBangla(browser, async (page) => {
      await (await fillSignIn(page, customer.username, customer.password))();
      await expect(page).toHaveURL('/account');

      await test.step('the address dialog sends and stores the Latin mobile', async () => {
        const addressRoute = apiRoute('POST', (pathname) => pathname === '/api/user/me/addresses');
        const addAddress = async (mobile: string) => {
          await page.goto('/account/addresses');
          const add = page.getByRole('button', { name: banglaCopy('addresses', 'add') });
          await waitForHydration(add.first());
          await add.first().click();
          const draft = syntheticAddress();
          await page.locator('#address-label').fill(draft.label ?? '');
          await page.locator('#address-recipientName').fill(draft.recipientName);
          await page.locator('#address-mobile').fill(mobile);
          await page.locator('#address-addressLine').fill(draft.addressLine);
          await page.locator('#address-city').fill(draft.city);
          const shown = await page.locator('#address-mobile').inputValue();
          const sent = await sentBy(page, addressRoute, () => page.getByRole('dialog')
            .getByRole('button', { name: banglaCopy('addresses', 'save'), exact: true }).click());
          return { shown, sent };
        };
        const latinMobile = freshMobile();
        const bengaliMobile = freshMobile();
        const latin = await addAddress(latinMobile);
        const bengali = await addAddress(bengaliOf(bengaliMobile));
        expect(latin.sent.status).toBe(201);
        expect(bengali.sent.status, 'the Bengali form is accepted too').toBe(201);
        expect(bengali.shown, 'the field shows Latin digits after typing').toBe(bengaliMobile);
        expect(bengali.sent.body?.mobile).toBe(bengaliMobile);
        expect(Object.keys(bengali.sent.body ?? {}).sort()).toEqual(Object.keys(latin.sent.body ?? {}).sort());
        const stored = (await book.book()).items.map(({ mobile }) => mobile).sort();
        expect(stored, 'both addresses are stored with Latin mobiles').toEqual([latinMobile, bengaliMobile].sort());
      });

      await test.step('the profile form sends and stores the Latin mobile', async () => {
        // A mobile change asks for the current password.
        const changeMobile = async (mobile: string) => {
          await page.goto('/account/profile');
          const save = page.getByRole('button', { name: banglaCopy('profile', 'saveChanges'), exact: true });
          await waitForHydration(save);
          await expect(page.locator('#profile-mobile')).toBeEnabled();
          await page.locator('#profile-mobile').fill(mobile);
          await page.locator('#profile-current-password').fill(customer.password);
          const shown = await page.locator('#profile-mobile').inputValue();
          return { shown, sent: await sentBy(page, profileRoute, () => save.click()) };
        };
        const latin = await changeMobile(freshMobile());
        expect(latin.sent.status).toBe(200);
        const next = freshMobile();
        const bengali = await changeMobile(bengaliOf(next));
        expect(bengali.sent.status, 'the Bengali form is accepted too').toBe(200);
        expect(bengali.shown, 'the field shows Latin digits after typing').toBe(next);
        expect(bengali.sent.body?.mobile).toBe(next);
        expect(storedProfile(customer.username).mobile, 'the stored mobile is Latin').toBe(next);
      });
    });
  });

test('E2E-65-08 Bengali digits in the Product price, Discount value and refund amount are shown, sent and stored as Latin',
  t65('@chrome-only', '@t65-T6'), async ({ browser, actors, api: http }) => {
    test.setTimeout(300_000);
    const admin = await actors('admin');
    const category = await createCategory(admin);

    const editor = await staffContext(browser, 'admin');
    try {
      await editor.context.addCookies([localeCookie('bn')]);
      const page = editor.page;

      await test.step('the Product price', async () => {
        const price = '1040.50';
        const draftOf = (name: string) => createProduct(admin, medicineDraft(category.id, { name }));
        const control = await draftOf(`Napa 500 ${Date.now()}`);
        const typed = await draftOf(`Napa 500 ${Date.now() + 1}`);
        const pricingRoute = apiRoute('PUT', (pathname) => /^\/api\/staff\/products\/[^/]+\/pricing$/.test(pathname));
        const save = async (id: string, selling: string) => {
          await page.goto(`/staff/products/${id}`);
          const button = page.getByRole('button', { name: banglaCopy('catalog', 'savePricing'), exact: true });
          await waitForHydration(button);
          await page.locator('#catalog-sellingPrice').fill(selling);
          const shown = await page.locator('#catalog-sellingPrice').inputValue();
          return { shown, sent: await sentBy(page, pricingRoute, () => button.click()) };
        };
        const latin = await save(control.id, price);
        const bengali = await save(typed.id, bengaliOf(price));
        expect(latin.sent.status).toBe(200);
        expect(bengali.sent.status, 'the Bengali form is accepted too').toBe(200);
        expect(bengali.shown, 'the field shows Latin digits after typing').toBe(price);
        expect(bengali.sent.body?.sellingPrice).toBe(price);
        expect({ ...bengali.sent.body, version: undefined }, 'the same request body but for the version')
          .toEqual({ ...latin.sent.body, version: undefined });
        for (const id of [control.id, typed.id]) {
          const stored = await admin.get(`/api/staff/products/${id}`);
          expect((await stored.json() as { sellingPrice: string }).sellingPrice, 'the stored price is Latin').toBe(price);
        }
      });

      await test.step('the Discount value', async () => {
        const product = await seedCartProduct(admin, category.id, `Napa 500 ${Date.now() + 2}`, '100.00');
        const discount = await discountApi(admin).create(discountDraft('PRODUCT', product.id, { value: '10' }));
        const updateRoute = apiRoute('PUT', (pathname) => pathname === `/api/staff/discounts/${discount.id}`);
        const change = async (value: string) => {
          await page.goto('/staff/discounts');
          const row = page.getByRole('row').filter({ hasText: product.name });
          const edit = row.getByRole('button', { name: new RegExp(banglaCopy('discounts', 'edit')) }).first();
          await waitForHydration(edit);
          await edit.click();
          const field = page.getByRole('dialog').locator('#discount-value');
          await field.fill(value);
          const shown = await field.inputValue();
          return { shown, sent: await sentBy(page, updateRoute, () => page.getByRole('dialog')
            .getByRole('button', { name: banglaCopy('discounts', 'save'), exact: true }).click()) };
        };
        const latin = await change('25');
        expect(latin.sent.status).toBe(200);
        const bengali = await change(bengaliOf('30'));
        expect(bengali.sent.status, 'the Bengali form is accepted too').toBe(200);
        expect(bengali.shown, 'the field shows Latin digits after typing').toBe('30');
        expect(bengali.sent.body?.value, 'the request carries the Latin form').toBe('30');
        expect(Object.keys(bengali.sent.body ?? {}).sort()).toEqual(Object.keys(latin.sent.body ?? {}).sort());
        // There is no read-by-id route for a Discount; the Product shows the Discount applied to it, with its stored value.
        const applied = (await getDiscountProduct(admin, product.id)).appliedDiscount;
        expect(applied, 'the Product shows the saved Discount').not.toBeNull();
        expect(applied?.id).toBe(discount.id);
        expect(applied?.value, 'the stored value is Latin').toBe('30');
      });
    } finally {
      await editor.context.close();
    }

    await test.step('the refund amount', async () => {
      const refundProducts = await seedRecordProducts(admin, 'Digits refund');
      const customer = await registerThroughApi(http);
      const driver = await deliveryPerson(http);
      const staff = await staffContext(browser, 'moderator');
      try {
        const session = await ApiSession.signIn(staff.user);
        const customerSession = await ApiSession.signIn(customer);
        await staff.context.addCookies([localeCookie('bn')]);
        const page = staff.page;
        const recordRoute: Match = (request) => isRefundRecordRequest(new URL(request.url()), request.method());
        const refund = async (typed: string) => {
          const order = await refundableOrder(session, await plainOrder(http, customer, refundProducts), driver);
          await approvedRefund(session, staff.user.username, accountSender(customerSession), order, order, { amount: '200.00' });
          await page.goto(`/staff/orders/${order.orderId}`);
          await page.waitForLoadState('networkidle');
          await page.getByRole('button', { name: banglaCopy('staffOrders', 'refund.record.button'), exact: true }).first().click();
          const dialog = page.getByRole('dialog');
          const amount = dialog.locator('input[id$="-amount"]');
          await amount.fill(typed);
          const shown = await amount.inputValue();
          await dialog.locator('input[id$="-reference"]').fill(`REF-${Date.now()}`);
          const submit = dialog.locator('button[type="submit"]');
          await expect(submit).toBeEnabled();
          const sent = await sentBy(page, recordRoute, () => submit.click());
          return { shown, sent, trackingNumber: order.trackingNumber };
        };
        const latin = await refund('200.00');
        const bengali = await refund(bengaliOf('200.00'));
        expect(latin.sent.status).toBe(200);
        expect(bengali.sent.status, 'the Bengali refund amount is accepted too').toBe(200);
        expect(bengali.shown, 'the field shows Latin digits after typing').toBe('200.00');
        expect(bengali.sent.body?.amount).toBe('200.00');
        expect(bengali.sent.body?.amount).toBe(latin.sent.body?.amount);
        for (const { trackingNumber } of [latin, bengali]) {
          expect(recordedRows(trackingNumber).map((row) => row.amount), 'the stored Refund is Latin').toEqual(['200.00']);
        }
      } finally {
        await staff.context.close();
      }
    });
  });

/** Six Bengali digits inside a password: it must reach the API exactly as typed. */
const bengaliPassword = (): string => `Pw-${bengaliOf(syntheticDigits(6))}-${Date.now().toString(36)}`;

/** A Customer registered through the API with Bengali digits in the password. */
async function bengaliPasswordCustomer(http: APIRequestContext) {
  const password = bengaliPassword();
  return registerThroughApi(http, { ...syntheticCustomer(), password });
}

test('E2E-65-08 Bengali digits in a password reach sign-in, recovery, profile and closure exactly as typed',
  t65('@chrome-only', '@t65-T6'), async ({ browser, api: http }) => {
    test.setTimeout(300_000);
    const user = await bengaliPasswordCustomer(http);
    const { password } = user;
    await inBangla(browser, async (page) => {
      await test.step('the Latin spelling of the password is refused at sign-in', async () => {
        const sent = await sentBy(page, loginRoute, await fillSignIn(page, user.username, latinDigits(password)));
        expect(sent.status).toBe(401);
        await expect(page.getByText(banglaCopy('errors', 'authenticationFailed'), { exact: true })).toBeVisible();
        await expect(page).toHaveURL(/\/sign-in/);
      });

      await test.step('recovery sends the new password as typed (the code is made up, so it is refused)', async () => {
        await page.goto('/recover-access');
        const submit = page.getByRole('button', { name: banglaCopy('recoverAccess', 'submit'), exact: true });
        await waitForHydration(submit);
        await page.locator('#recover-access-username').fill(user.username);
        await page.locator('#recover-access-code').fill('ABCD-EFGH-JKMN');
        await page.locator('#recover-access-password').fill(password);
        expect(await page.locator('#recover-access-password').inputValue()).toBe(password);
        const sent = await sentBy(page, apiRoute('POST', (pathname) => pathname.includes('/account-recovery/')),
          () => submit.click());
        expect(JSON.stringify(sent.body ?? {}), 'recovery sends the Bengali digits unchanged').toContain(password);
      });

      await test.step('the exact string signs in', async () => {
        const sent = await sentBy(page, loginRoute, await fillSignIn(page, user.username, password));
        expect(sent.body?.password, 'sign-in sends the Bengali digits unchanged').toBe(password);
        await expect(page).toHaveURL('/account');
      });

      await test.step('the profile current password: the mobile change succeeds only with the exact string', async () => {
        await page.goto('/account/profile');
        const save = page.getByRole('button', { name: banglaCopy('profile', 'saveChanges'), exact: true });
        await waitForHydration(save);
        await page.locator('#profile-mobile').fill(freshMobile());
        await page.locator('#profile-current-password').fill(password);
        expect(await page.locator('#profile-current-password').inputValue()).toBe(password);
        const sent = await sentBy(page, profileRoute, () => save.click());
        expect(sent.status, 'the exact string is the current password').toBe(200);
        expect(sent.body?.currentPassword).toBe(password);
      });

      // Last, because closing ends the session's use.
      await test.step('closure sends the password unchanged', async () => {
        await page.goto('/account/closure');
        const close = page.getByRole('button', { name: banglaCopy('closure', 'submit'), exact: true });
        await waitForHydration(close);
        await page.locator('#closure-password').fill(password);
        expect(await page.locator('#closure-password').inputValue()).toBe(password);
        const sent = await sentBy(page, apiRoute('POST', (pathname) => pathname.includes('/closure')), () => close.click());
        expect(JSON.stringify(sent.body ?? {}), 'closure sends the Bengali digits unchanged').toContain(password);
      });
    });
  });

/* ------------------------------------------------------------------ one language never leaks to another through a cache */

/** Two contexts on `origin`, one per language, each opted in with its own cookie. */
async function pair(browser: Browser, origin: string): Promise<{ bn: BrowserContext; en: BrowserContext }> {
  return { bn: await banglaContext(browser, { baseURL: origin }, 'bn'), en: await banglaContext(browser, { baseURL: origin }, 'en') };
}

/** The `Cache-Control` of the document a page load answered: never shared-cacheable for a cookie-dependent page. */
function expectNotShared(cacheControl: string | undefined, what: string): void {
  expect(/\b(public|s-maxage)\b/i.test(cacheControl ?? ''), `${what}: ${cacheControl ?? 'no Cache-Control'}`).toBe(false);
}

test('R-65-03 each context sees its own language on the pinned and the cached site, before and after a staff edit',
  t65('@chrome-only', '@t65-T6', '@regression', '@cross-20-65'), async ({ browser, actors }) => {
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
      await test.step(label, async () => {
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
      });
    }
  });
