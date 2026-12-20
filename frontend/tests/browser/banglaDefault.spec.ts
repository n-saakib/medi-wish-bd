import type { Browser, BrowserContext, Page } from '@playwright/test';
import { expectBanglaPage, languageSwitch, signInBangla } from './banglaJourneySupport';
import { expect, type ActorKind } from './catalogSupport';
import { test, waitForHydration, watchHydration } from './cartSupport';
import {
  banglaCopy, bnDefaultSite, catalogCopy, firstVisitContextOptions, localeCookieMaxAgeSeconds, localeCookieName,
  readHtmlLang, type Locale,
} from './localeSupport';

/**
 * Ticket 65 default and switch (E2E-65-01, E2E-65-03), on the production-default site: the second `next start` on the
 * cached-site port (3118) with `MEDI_WISH_DEFAULT_LOCALE` removed, opened by an English browser with no cookie. Every
 * case here therefore runs on that site and carries `@t65-bn-default`. Bangla text comes from `messages/bn.json`
 * (`banglaCopy`), English text from `messages/en.json`; the switch is the one button named by the other language.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t65', '@t65-T5', '@t65-bn-default', ...extra] });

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

/** An English browser with no cookie, on the Bangla-default site. */
async function firstVisit(browser: Browser): Promise<{ context: BrowserContext; page: Page; hydration: ReturnType<typeof watchHydration> }> {
  const context = await browser.newContext({ ...firstVisitContextOptions, baseURL: site!.origin });
  const page = await context.newPage();
  return { context, page, hydration: watchHydration(page) };
}

async function languageCookie(context: BrowserContext) {
  return (await context.cookies()).find((cookie) => cookie.name === localeCookieName);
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

/** The switch is pressed, focus stays on it, the page declares `to`, and the cookie says `to`. */
async function pressSwitch(page: Page, context: BrowserContext, from: Locale, to: Locale): Promise<void> {
  const button = languageSwitch(page, from);
  await expect(button, `the switch shows the ${to === 'en' ? 'English' : 'Bangla'} name`).toBeVisible();
  await button.click();
  await expect.poll(() => readHtmlLang(page), `lang after switching to ${to}`).toBe(to);
  await expectLanguageCookie(context, to);
  await expect(languageSwitch(page, to), 'the switch now names the other language').toBeVisible();
  await expect(languageSwitch(page, to), 'focus stays on the switch').toBeFocused();
}

const signedIn: { kind: ActorKind; landing: string; label: string; home: Home }[] = [
  { kind: 'customer', landing: '/account', label: 'Customer', home: { path: '/account', title: ['account', 'title'] } },
  { kind: 'deliveryPerson', landing: '/account', label: 'DeliveryPerson',
    home: { path: '/delivery', title: ['delivery', 'title'], heading: ['delivery', 'title'] } },
  { kind: 'moderator', landing: '/staff', label: 'Moderator', home: { path: '/staff', title: ['staffHome', 'pageTitle'] } },
  { kind: 'admin', landing: '/staff', label: 'Admin',
    home: { path: '/admin/users', title: ['adminUsers', 'pageTitle'], heading: ['adminUsers', 'title'] } },
];

/** The role's own home page, with the `bn.json` copy that page shows: its document title and, where it has one, its heading. */
type Home = { path: string; title: [string, string]; heading?: [string, string] };

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The page title the layout builds: `<page title> · <brand>`. */
const titled = ([namespace, key]: [string, string]) =>
  new RegExp(`^${escaped(banglaCopy(namespace, key))} · ${escaped(banglaCopy('metadata', 'title'))}$`);

test.describe('E2E-65-01 the first visit is Bangla for every actor', () => {
  test('E2E-65-01 a guest with no cookie gets lang="bn" and Bangla copy on the home, track and sign-in pages',
    t5('@regression'), async ({ browser }) => {
      const { context, page, hydration } = await firstVisit(browser);
      try {
        for (const path of ['/', '/track', '/sign-in']) {
          await page.goto(path);
          await expectBanglaPage(page);
        }
        await expect(page.getByLabel(banglaCopy('signIn', 'identifier'), { exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: banglaCopy('signIn', 'submit'), exact: true })).toBeVisible();
        await expect(languageSwitch(page, 'bn')).toBeVisible();
        hydration.expectNone();
      } finally {
        await context.close();
      }
    });

  for (const { kind, landing, label, home } of signedIn) {
    test(`E2E-65-01 a ${label} with no cookie signs in through Bangla pages, lands on ${landing} and opens ${home.path} in Bangla`,
      t5('@regression'), async ({ browser, actors }) => {
        const actor = await actors(kind);
        const { context, page, hydration } = await firstVisit(browser);
        try {
          await signInBangla(page, actor.user.username, actor.user.password);
          await expect(page, 'signed in and landed').toHaveURL(landing);
          await expectBanglaPage(page);
          await expect(page.getByRole('button', { name: banglaCopy('header', 'signOut'), exact: true })).toBeVisible();
          await expect(languageSwitch(page, 'bn')).toBeVisible();

          // The role's own home, not only the landing page: its title and heading are that page's Bangla copy.
          await page.goto(home.path);
          await expectBanglaPage(page);
          await expect(page, `${home.path} has its Bangla title`).toHaveTitle(titled(home.title));
          if (home.heading) {
            await expect(page.getByRole('heading', { level: 1, name: banglaCopy(...home.heading), exact: true }),
              `${home.path} has its Bangla heading`).toBeVisible();
          }
          await expect(page.getByRole('button', { name: banglaCopy('header', 'signOut'), exact: true })).toBeVisible();
          hydration.expectNone();
        } finally {
          await context.close();
        }
      });
  }
});

test.describe('E2E-65-03 the language switch', () => {
  test('E2E-65-03 a guest switches to English, reloads, moves on and switches back; the cookie carries the choice',
    t5('@a11y'), async ({ browser }) => {
      const { context, page, hydration } = await firstVisit(browser);
      try {
        await page.goto('/track');
        await expectBanglaPage(page);
        expect(await languageCookie(context), 'no cookie before a choice').toBeUndefined();
        const address = page.url();

        await pressSwitch(page, context, 'bn', 'en');
        expect(page.url(), 'the address does not change').toBe(address);
        await expect(page.getByRole('main').getByRole('heading', { level: 1,
          name: catalogCopy('en', 'tracking', 'title'), exact: true })).toBeVisible();
        await expect(page, 'the title follows the language: the page title, then the brand').toHaveTitle(
          new RegExp(`^(.+ · )?${escaped(catalogCopy('en', 'metadata', 'title'))}$`));

        await page.reload();
        expect(await readHtmlLang(page), 'English survives a reload').toBe('en');
        await page.goto('/sign-in');
        expect(await readHtmlLang(page), 'English survives navigation').toBe('en');
        await expect(page.getByLabel(catalogCopy('en', 'signIn', 'identifier'), { exact: true })).toBeVisible();

        await pressSwitch(page, context, 'en', 'bn');
        await expect(page.getByLabel(banglaCopy('signIn', 'identifier'), { exact: true })).toBeVisible();
        await page.reload();
        expect(await readHtmlLang(page), 'Bangla survives a reload').toBe('bn');
        hydration.expectNone();
      } finally {
        await context.close();
      }
    });

  test('E2E-65-03 a Moderator switches on /staff/orders and stays signed in', t5('@a11y'),
    async ({ browser, actors }) => {
      const moderator = await actors('moderator');
      const { context, page, hydration } = await firstVisit(browser);
      try {
        await signInBangla(page, moderator.user.username, moderator.user.password);
        await expect(page).toHaveURL('/staff');
        await page.goto('/staff/orders');
        await expect(page.getByRole('heading', { level: 1, name: banglaCopy('staffOrders', 'title'), exact: true }))
          .toBeVisible();

        await pressSwitch(page, context, 'bn', 'en');
        await expect(page.getByRole('heading', { level: 1, name: catalogCopy('en', 'staffOrders', 'title'), exact: true }))
          .toBeVisible();
        await expect(page, 'still on the staff page, not sent to sign-in').toHaveURL('/staff/orders');

        await page.reload();
        expect(await readHtmlLang(page)).toBe('en');
        await expect(page.getByRole('heading', { level: 1, name: catalogCopy('en', 'staffOrders', 'title'), exact: true }))
          .toBeVisible();

        await pressSwitch(page, context, 'en', 'bn');
        await expect(page.getByRole('heading', { level: 1, name: banglaCopy('staffOrders', 'title'), exact: true }))
          .toBeVisible();
        hydration.expectNone();
      } finally {
        await context.close();
      }
    });

  for (const key of ['Enter', 'Space'] as const) {
    test(`E2E-65-03 ${key} on the focused switch changes the language and leaves the focus on it`, t5('@a11y'),
      async ({ browser }) => {
        const { context, page, hydration } = await firstVisit(browser);
        try {
          await page.goto('/track');
          await waitForHydration(languageSwitch(page, 'bn'));
          await languageSwitch(page, 'bn').focus();
          await page.keyboard.press(key);
          await expect.poll(() => readHtmlLang(page), `lang after ${key}`).toBe('en');
          await expectLanguageCookie(context, 'en');
          await expect(languageSwitch(page, 'en'), 'focus stays on the switch').toBeFocused();
          await page.keyboard.press(key);
          await expect.poll(() => readHtmlLang(page), `lang after ${key} again`).toBe('bn');
          await expectLanguageCookie(context, 'bn');
          hydration.expectNone();
        } finally {
          await context.close();
        }
      });
  }

  test('E2E-65-03 the choice survives signing in, a second tab and signing out', t5('@a11y'),
    async ({ browser, actors }) => {
      const customer = await actors('customer');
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

  test('E2E-65-03 on /sign-in the switch changes the form language both ways', t5('@a11y'),
    async ({ browser }) => {
      const { context, page, hydration } = await firstVisit(browser);
      try {
        await page.goto('/sign-in');
        const identifier = page.getByLabel(banglaCopy('signIn', 'identifier'), { exact: true });
        await expect(identifier).toBeVisible();

        await pressSwitch(page, context, 'bn', 'en');
        await expect(page.getByLabel(catalogCopy('en', 'signIn', 'identifier'), { exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: catalogCopy('en', 'signIn', 'submit'), exact: true })).toBeVisible();

        await pressSwitch(page, context, 'en', 'bn');
        await expect(page.getByRole('button', { name: banglaCopy('signIn', 'submit'), exact: true })).toBeVisible();
        hydration.expectNone();
      } finally {
        await context.close();
      }
    });
});
