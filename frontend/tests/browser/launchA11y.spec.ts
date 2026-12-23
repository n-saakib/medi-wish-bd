import type { APIRequestContext, Browser, BrowserContext, Locator, Page } from '@playwright/test';
import { apiCustomer, apiStaff } from './apiSession';
import { ApiActor as CatalogActor, expect, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, test } from './cartSupport';
import { collectionApi, deliveredAt, minuteFloor, recordBody } from './codCollectionSupport';
import { outOrder, outcomeApi, syntheticNote } from './deliveryOutcomeSupport';
import { waitUntilAwayFromDhakaMidnight } from './dhakaMidnight';
import { deliveryPerson, readyOrder, settledGoto } from './dispatchSupport';
import { regenerateFresh } from './guestPasswordSupport';
import { expectOpened, guestTrackingRoutes, trackingApi } from './guestTrackingSupport';
import { banglaContext, catalogCopy, type Locale } from './localeSupport';
import { seedDeliveryOutcome } from './notificationFailureSeeds';
import { orderHistoryRoutes } from './orderHistorySupport';
import { accentColour } from './profileSupport';
import {
  dhakaDateOf, guestRefundApi, refundApi, refundRecordBody, reviewBody, submitBody, syntheticDecisionReason,
  syntheticRefundReason, syntheticRefundReference,
} from './refundSupport';
import { accountRevisionOrder, guestRevisionOrder, revisedOrder, seedRevisionProducts } from './revisionSupport';
import { orderVersion, staffOrderRoutes, staffOrdersApi } from './staffOrdersSupport';
import { apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 56 T7 accessibility (A-56-01): the three pages that show a launched Order's whole story, checked at 360 and
 * 1280 px in English and in Bangla (the `NEXT_LOCALE` cookie): the staff detail of a guest and of an account Order, the
 * guest tracking page and the account Order detail. Each Order carries a review, a revision, a failed delivery attempt
 * and its retry, a collection, an approved and recorded refund (an outstanding balance remains) and a failed message; the
 * guest Order also a password regeneration. No page may overflow sideways or clip an amount; each has one `h1` and
 * headings that never skip a level; every control has a name; buttons and fields are at least 44 px; Tab visits the
 * controls in page order with the amber ring and reaches every button and link. The page's dialog (the
 * **Regenerate password** dialog on the guest Order's staff detail, **Request a refund** on the customer pages) opens by
 * keyboard, traps focus, fits the viewport, closes on Escape and returns focus; its result is announced (an empty
 * refund reason shows the alert; a recorded not-verified regeneration shows the status, once, at 1280 px). The staff
 * detail of the account Order has no password section, so its dialog check is skipped and noted in the report.
 *
 * Helpers are local copies of the neighbouring A11y specs'. Locators read the catalogs, never a password or a Tracking
 * Number, and no assertion message names one.
 *
 * Written test-first on 2026-12-22.
 */
const a11y = { tag: ['@t56', '@t56-T7', '@a11y', '@regression'] };
const widths = [360, 1280] as const;
const locales: Locale[] = ['en', 'bn'];

// Not serial: the tests read the seeded world; the one write is the not-verified regeneration `expectPasswordDialog` records on
// the guest Order's staff detail at 1280 px (once per locale; it issues no password, so no other test reads a changed
// password), and one failure must not hide the others from a CI run.

// ───────────────────────────────────────────── The world ─────────────────────────────────────────────

type Login = { username: string; password: string };
type Launched = { orderId: string; trackingNumber: string };
type World = {
  moderator: Login; customer: Login; guest: Launched & { password: string }; account: Launched;
};

let world: World | undefined;
const contexts: APIRequestContext[] = [];

/** One launched Order's story through the API: review, revision, failed attempt and retry, collection, refund, message. */
async function launch(
  staff: Awaited<ReturnType<typeof apiStaff>>, delivery: Awaited<ReturnType<typeof deliveryPerson>>,
  order: Launched & { placedAt: string }, customerRefund: (reason: string) => Promise<void>,
): Promise<void> {
  const { orderId, trackingNumber } = order;
  const mod = staff.session;
  const status = (name: string, response: { status(): number }) => expect(response.status(), `${name} answers 200`).toBe(200);
  await readyOrder(mod, order, delivery, { approve: true });
  await revisedOrder(mod, order, { 2: 1 }, { review: 'APPROVED' });
  const out = await outOrder(mod, order, delivery, { alreadyReady: true });
  status('the failed attempt', await outcomeApi(delivery.session).failed(orderId, out.version, syntheticNote()));
  status('the retry', await outcomeApi(mod).retry(orderId, orderVersion(trackingNumber), delivery.id));
  status('the delivery', await outcomeApi(delivery.session).delivered(orderId, orderVersion(trackingNumber)));
  const opened = await (await staffOrdersApi(mod).detail(orderId)).json() as { version: number; summary: { total: string } };
  const collected = await collectionApi(mod).record(orderId, recordBody({
    version: opened.version, amount: opened.summary.total, collectedAt: minuteFloor(deliveredAt(trackingNumber)),
  }));
  expect(collected.status(), 'the collection is recorded').toBeLessThan(300);
  await customerRefund(syntheticRefundReason());
  status('the approval', await refundApi(mod).review(orderId, reviewBody({
    version: orderVersion(trackingNumber), outcome: 'APPROVE', amount: '10.00', reason: syntheticDecisionReason(),
  })));
  status('the record', await refundApi(mod).record(orderId, refundRecordBody({
    version: orderVersion(trackingNumber), amount: '10.00', refundedOn: dhakaDateOf(new Date()),
    reference: syntheticRefundReference(),
  })));
  await seedDeliveryOutcome(trackingNumber, 'ORDER_PLACED', 'SMS', 'REJECTED');
}

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(540_000);
  await waitUntilAwayFromDhakaMidnight();
  const fresh = async () => {
    const http = await playwright.request.newContext({ baseURL: apiUrl });
    contexts.push(http);
    return http;
  };
  const admin = await CatalogActor.open(await fresh(), 'admin');
  const products = await seedRevisionProducts(admin, 'Launch a11y');
  const moderator = await apiStaff(await fresh(), 'MODERATOR');
  const delivery = await deliveryPerson(await fresh());
  const customer = await apiCustomer(await fresh());

  const guest = await guestRevisionOrder(playwright, 'flaggedTwoPackTwo', products);
  const lookup = await fresh();
  await launch(moderator, delivery, guest, async (reason) => {
    await expectOpened(await trackingApi(lookup).lookup({ trackingNumber: guest.trackingNumber, password: guest.password }));
    expect((await guestRefundApi(lookup).submit(submitBody({ reason }))).status(), 'the guest refund request is accepted')
      .toBeLessThan(300);
  });
  const regenerated = await regenerateFresh(moderator.session, guest.orderId, 1);

  const account = await accountRevisionOrder(await fresh(), customer.user, 'flaggedTwoPackTwo', products);
  await launch(moderator, delivery, account, async (reason) => {
    expect((await refundApi(customer.session).submit(account.orderId, submitBody({ reason }))).status(),
      'the account refund request is accepted').toBeLessThan(300);
  });
  world = {
    moderator: moderator.user, customer: customer.user, account,
    guest: { orderId: guest.orderId, trackingNumber: guest.trackingNumber, password: regenerated.password },
  };
});

test.afterAll(async () => {
  test.setTimeout(60_000);
  for (const http of contexts) await http.dispose();
  contexts.length = 0;
  world = undefined;
});

// ───────────────────────────────────────────── Sessions ─────────────────────────────────────────────

/** A context in `locale`, signed in through that language's sign-in form. */
async function signedIn(browser: Browser, locale: Locale, user: Login):
  Promise<{ context: BrowserContext; page: Page }> {
  const context = await banglaContext(browser, { baseURL: frontendUrl }, locale);
  const page = await context.newPage();
  await page.goto('/sign-in');
  await page.getByLabel(catalogCopy(locale, 'signIn', 'identifier'), { exact: true }).fill(user.username);
  await page.getByLabel(catalogCopy(locale, 'signIn', 'password'), { exact: true }).fill(user.password);
  await page.getByRole('button', { name: catalogCopy(locale, 'signIn', 'submit'), exact: true }).click();
  await page.waitForURL((url) => url.pathname !== '/sign-in');
  return { context, page };
}

/** The guest looks the Order up in `locale` and lands on the tracking page. */
async function trackedAsGuest(browser: Browser, locale: Locale, order: NonNullable<World['guest']>):
  Promise<{ context: BrowserContext; page: Page }> {
  const context = await banglaContext(browser, { baseURL: frontendUrl }, locale);
  const page = await context.newPage();
  await page.goto(guestTrackingRoutes.formPage);
  const main = page.getByRole('main');
  await main.getByLabel(catalogCopy(locale, 'tracking', 'trackingNumberLabel'), { exact: true }).fill(order.trackingNumber);
  await main.getByLabel(catalogCopy(locale, 'tracking', 'passwordLabel'), { exact: true }).fill(order.password);
  await main.getByRole('button', { name: catalogCopy(locale, 'tracking', 'submit'), exact: true }).click();
  await page.waitForURL((url) => url.pathname === guestTrackingRoutes.orderPage);
  return { context, page };
}

// ───────────────────────────────────────────── Page checks ─────────────────────────────────────────────

/** Whether the page's focus is inside `dialog`. */
function focusInside(dialog: Locator): Promise<boolean> {
  return dialog.evaluate((element) => element.contains(document.activeElement));
}

/** Tab and Shift+Tab `presses` times each: focus never leaves the dialog. */
async function expectFocusTrapped(page: Page, dialog: Locator, presses = 8): Promise<void> {
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let index = 0; index < presses; index += 1) {
      await page.keyboard.press(key);
      expect(await focusInside(dialog), `focus stays in the dialog after ${key}`).toBe(true);
    }
  }
}

/**
 * Moves the sequential focus start to the top of the page: a temporary element is focused as the body's first child and
 * removed, so the next Tab starts at the first control (`blur()` alone leaves the start where the focus was).
 */
async function resetFocus(page: Page): Promise<void> {
  await page.evaluate(() => {
    const start = document.createElement('div');
    start.tabIndex = -1;
    document.body.prepend(start);
    start.focus();
    start.remove();
    window.scrollTo(0, 0);
  });
}

/**
 * The page has shown its Order (the Tracking Number is in `main`, so no loading view) and its reads are answered: a loading
 * view also has an `h1`, and late reads move the layout under the checks. Compares in code, never prints the number.
 */
async function expectOrderLoaded(page: Page, what: string, trackingNumber: string): Promise<void> {
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1 }), `${what} loads`).toBeVisible();
  await expect.poll(async () => (await main.innerText()).includes(trackingNumber), `${what} shows its Order`).toBe(true);
  await page.waitForLoadState('networkidle');
}

/** No sideways overflow, no clipped amount, one `h1`, headings never skipping down a level, a named control each. */
async function expectLayoutAndStructure(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
  const facts = await page.evaluate(() => {
    const shown = (element: Element) => element.checkVisibility({ visibilityProperty: true });
    const money = /৳\s?[0-9\u09E6-\u09EF,]+\.[0-9\u09E6-\u09EF]{2}/;
    const width = document.documentElement.clientWidth;
    let amounts = 0;
    let clipped = 0;
    for (const element of document.querySelectorAll('main *')) {
      if (element.children.length > 0 || !shown(element) || !money.test(element.textContent ?? '')) continue;
      amounts += 1;
      const box = element.getBoundingClientRect();
      const cut = element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).overflowX !== 'visible';
      if (box.left < -1 || box.right > width + 1 || cut) clipped += 1;
    }
    const levels = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter(shown)
      .map((heading) => Number(heading.tagName.slice(1)));
    return { amounts, clipped, levels };
  });
  expect(facts.amounts, `${what} shows amounts`).toBeGreaterThan(0);
  expect(facts.clipped, `${what} clips no amount`).toBe(0);
  expect(facts.levels.filter((level) => level === 1).length, `${what} has one h1`).toBe(1);
  expect(facts.levels.filter((level, index) => index > 0 && level > facts.levels[index - 1] + 1).length,
    `${what} skips no heading level`).toBe(0);
  const controls = page.locator('button, a[href], input:not([type="hidden"]), select, textarea').filter({ visible: true });
  const count = await controls.count();
  expect(count, `${what} has controls`).toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    await expect(controls.nth(index), `control ${index} of ${what} has a name`).toHaveAccessibleName(/\S/);
  }
}

/** Buttons, fields and the labels of checkboxes and radios in `main` are at least 44 px by 44 px. */
async function expectTargetSizes(page: Page): Promise<void> {
  const main = page.getByRole('main');
  const targets = main.locator('button, select, textarea, a.btn, input:not([type="hidden"], [type="checkbox"], [type="radio"]), '
    + 'label:has(input[type="checkbox"]), label:has(input[type="radio"])').filter({ visible: true });
  await expectTargets(await targets.all(), 44);
}

/** Tab from the top: every stop is after the last in the page, wears the amber ring, and every button and link is reached. */
async function expectTabOrder(page: Page, what: string): Promise<void> {
  const accent = await accentColour(page);
  const expected = await page.evaluate(() => {
    const all = [...document.querySelectorAll('*')];
    return [...document.querySelectorAll('main button:not([disabled]), main a[href]')]
      .filter((element) => element.getAttribute('tabindex') !== '-1' && element.checkVisibility({ visibilityProperty: true }))
      .map((element) => all.indexOf(element));
  });
  await resetFocus(page);
  const stops: { position: number; ring: boolean; amber: boolean; positive: boolean }[] = [];
  for (let press = 0; press < 400; press += 1) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate((amberColour) => {
      const element = document.activeElement;
      if (!element || element === document.body || element === document.documentElement) return null;
      const style = getComputedStyle(element);
      const tabindex = Number(element.getAttribute('tabindex'));
      return {
        position: [...document.querySelectorAll('*')].indexOf(element),
        ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2,
        amber: style.outlineColor === amberColour,
        positive: Number.isFinite(tabindex) && tabindex > 0,
      };
    }, accent);
    if (stop === null || stops.some((seen) => seen.position === stop.position)) break;
    stops.push(stop);
  }
  const positions = stops.map((stop) => stop.position);
  expect(stops.length, `Tab reaches controls of ${what}`).toBeGreaterThan(0);
  expect(positions, `Tab order of ${what} follows the page`).toEqual([...positions].sort((a, b) => a - b));
  expect(stops.filter((stop) => stop.positive).length, `${what} sets no positive tabindex`).toBe(0);
  expect(stops.filter((stop) => !stop.ring).length, `every Tab stop of ${what} shows a focus ring`).toBe(0);
  expect(stops.filter((stop) => !stop.amber).length, `every Tab stop of ${what} wears the amber ring`).toBe(0);
  expect(expected.filter((position) => !positions.includes(position)).length, `Tab reaches every button and link of ${what}`)
    .toBe(0);
}

/** Opens the dialog of `trigger` by keyboard, traps focus, fits the viewport, closes on Escape and returns focus. */
async function openTrapAndEscape(page: Page, trigger: Locator, what: string, between?: (dialog: Locator) => Promise<void>):
  Promise<void> {
  await resetFocus(page);
  await tabTo(page, trigger, 400);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog, `${what} opens by keyboard`).toBeVisible();
  await expect(dialog, `${what} has a name`).toHaveAccessibleName(/\S/);
  await expect.poll(() => focusInside(dialog), `focus moves into ${what}`).toBe(true);
  const box = await dialog.boundingBox();
  const viewport = page.viewportSize();
  expect(box !== null && viewport !== null && box.x >= 0 && box.x + box.width <= viewport.width,
    `${what} fits the viewport width`).toBe(true);
  expect(await horizontalOverflow(page), `${what} adds no horizontal overflow`).toBe(0);
  await expectFocusTrapped(page, dialog);
  await between?.(dialog);
  await page.keyboard.press('Escape');
  await expect(dialog, `${what} closes on Escape`).toBeHidden();
  await expect(trigger, `focus returns from ${what}`).toBeFocused();
}

/** The request dialog of a customer page: an empty reason is announced by the alert; nothing is sent. */
async function expectRefundDialog(page: Page, locale: Locale): Promise<void> {
  const trigger = page.getByRole('main').getByRole('button', { name: catalogCopy(locale, 'orders', 'refund.request'), exact: true });
  await expect(trigger, 'the refund request button is offered').toBeVisible();
  await openTrapAndEscape(page, trigger, 'the refund dialog', async (dialog) => {
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog.getByRole('alert'), 'an empty reason is announced').toHaveText(/\S/);
  });
}

/** The regeneration dialog of the guest Order's staff detail; `record` also records a not-verified outcome and checks its status. */
async function expectPasswordDialog(page: Page, locale: Locale, record: boolean): Promise<void> {
  const copy = (key: string) => catalogCopy(locale, 'staffGuestPassword', key);
  const trigger = page.getByRole('main').getByRole('button', { name: copy('regenerate'), exact: true });
  await expect(trigger, 'the regenerate button is offered').toBeVisible();
  await openTrapAndEscape(page, trigger, 'the regeneration dialog');
  if (!record) return;
  await trigger.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('checkbox').first().check();
  await dialog.getByRole('textbox').fill(syntheticNote());
  await dialog.getByRole('radio').nth(1).check();
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog.getByRole('status'), 'the recorded outcome is announced').toHaveText(/\S/);
  await expect(dialog.getByRole('heading', { level: 3 }), 'focus moves to the result heading').toBeFocused();
  expect(await focusInside(dialog), 'focus stays in the dialog').toBe(true);
  await dialog.locator('button.btn-primary').click();
  await expect(dialog).toBeHidden();
}

// ───────────────────────────────────────────── Specs ─────────────────────────────────────────────

for (const locale of locales) {
  test.describe(`A-56-01 launched Order pages (${locale})`, () => {
    test(`A-56-01 the staff detail of a guest and an account Order (${locale}) fits 360 and 1280 px and works by keyboard`, a11y,
      async ({ browser }) => {
        test.setTimeout(900_000);
        const launched = world!;
        const { context, page } = await signedIn(browser, locale, launched.moderator);
        try {
          for (const [kind, order] of [['guest', launched.guest], ['account', launched.account]] as const) {
            for (const width of widths) {
              const what = `the ${kind} staff detail at ${width} px`;
              await page.setViewportSize({ width, height: 800 });
              await settledGoto(page, staffOrderRoutes.detailPage(order.orderId));
              await expectOrderLoaded(page, what, order.trackingNumber);
              await expectLayoutAndStructure(page, what);
              await expectTargetSizes(page);
              await expectTabOrder(page, what);
              if (kind === 'guest') await expectPasswordDialog(page, locale, width === 1280);
              else {
                test.info().annotations.push({
                  type: 'skipped', description: `no regeneration dialog on the account Order's staff detail (${width} px)`,
                });
              }
            }
          }
        } finally {
          await context.close();
        }
      });

    test(`A-56-01 the guest tracking page (${locale}) fits 360 and 1280 px and works by keyboard`, a11y, async ({ browser }) => {
      test.setTimeout(600_000);
      const { context, page } = await trackedAsGuest(browser, locale, world!.guest);
      try {
        for (const width of widths) {
          const what = `the guest tracking page at ${width} px`;
          await page.setViewportSize({ width, height: 800 });
          await page.reload();
          await expectOrderLoaded(page, what, world!.guest.trackingNumber);
          await expectLayoutAndStructure(page, what);
          await expectTargetSizes(page);
          await expectTabOrder(page, what);
          await expectRefundDialog(page, locale);
        }
      } finally {
        await context.close();
      }
    });

    test(`A-56-01 the account Order detail (${locale}) fits 360 and 1280 px and works by keyboard`, a11y, async ({ browser }) => {
      test.setTimeout(600_000);
      const { context, page } = await signedIn(browser, locale, world!.customer);
      try {
        for (const width of widths) {
          const what = `the account Order detail at ${width} px`;
          await page.setViewportSize({ width, height: 800 });
          await settledGoto(page, orderHistoryRoutes.detailPage(world!.account.orderId));
          await expectOrderLoaded(page, what, world!.account.trackingNumber);
          await expectLayoutAndStructure(page, what);
          await expectTargetSizes(page);
          await expectTabOrder(page, what);
          await expectRefundDialog(page, locale);
        }
      } finally {
        await context.close();
      }
    });
  });
}
