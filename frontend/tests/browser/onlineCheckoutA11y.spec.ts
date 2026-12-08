import type { ElementHandle, Locator, Page } from '@playwright/test';
import { createCategory, expect, token } from './catalogSupport';
import { horizontalOverflow, seedCartProduct, test } from './cartSupport';
import { checkoutCopy, checkoutTotal, checkoutUi, fillRecipient, syntheticRecipient } from './checkoutSupport';
import { expectGatewayPage, gatewayStub, initiationResponseWhere, openGuestCheckout, paymentCopy, paymentUi } from './paymentSupport';
import { copyText, hasFocusRing, word } from './searchSupport';
import { taka } from './storefrontSupport';

/**
 * Ticket 27 T7 accessibility and layout spec (E2E-27-08): a keyboard-only guest reaches the gateway at 320 px and
 * 1280 px, and the verifying notice takes focus with its link and **Check again** reachable by Tab or Shift+Tab (their
 * order is T3's). T3 built the notice as a named region with a level-2 heading (the view's h1 is "Order placed"); the
 * focused element, the notice's role and its heading level are also recorded as annotations.
 *
 * Written test-first on 2026-12-08. Before the feature each test fails at its first positive control: `/checkout` has
 * no **Pay online** radio.
 */
const t7 = (...extra: string[]) => ({ tag: ['@t27', '@t27-T7', '@a11y', '@compat', ...extra] });

test.beforeEach(async () => { await gatewayStub().reset(); });

/** Presses Tab (or Shift+Tab) until `target` has focus, at most `limit` times. */
async function tabTo(page: Page, target: Locator, limit = 20, key: 'Tab' | 'Shift+Tab' = 'Tab'): Promise<void> {
  for (let presses = 0; presses < limit; presses += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press(key);
  }
  await expect(target).toBeFocused();
}

/**
 * Whether `target` is in the sequential focus order next to `start`: Tab from `start` reaches it, or else Shift+Tab
 * does (impl 7.2 does not fix the order of the notice link and **Check again**). At most `limit` presses each way.
 */
async function reachableFrom(page: Page, start: ElementHandle<Node>, target: Locator, limit = 10): Promise<void> {
  for (const key of ['Tab', 'Shift+Tab'] as const) {
    await start.evaluate((element) => (element as HTMLElement).focus());
    for (let presses = 0; presses < limit; presses += 1) {
      await page.keyboard.press(key);
      if (await target.evaluate((element) => element === document.activeElement)) return;
    }
  }
  await expect(target).toBeFocused();
}

/** The focused element is one of the payment radios. */
const paymentRadioFocused = (page: Page) => page.evaluate(() =>
  (document.activeElement as HTMLInputElement | null)?.name === 'checkout-payment');

/** `locator` is at least 44 px tall and shows the designed amber `:focus-visible` ring (`hasFocusRing`). */
async function expectTargetAndRing(locator: Locator): Promise<void> {
  const box = await locator.boundingBox();
  expect(box !== null && box.height >= 44, 'a 44 px target').toBe(true);
  expect(await locator.evaluate((element) => element.matches(':focus-visible')), ':focus-visible after keyboard focus')
    .toBe(true);
  expect(await hasFocusRing(locator), 'the amber focus ring').toBe(true);
}

test.describe('E2E-27-08 keyboard, labels and layout', () => {
  for (const width of [320, 1280]) {
    test(`E2E-27-08a a keyboard-only guest chooses Pay online and reaches the gateway at ${width} px`,
      t7(), async ({ page, actors }) => {
        await page.setViewportSize({ width, height: 900 });
        const admin = await actors('admin');
        const category = await createCategory(admin, `Keys ${token()}`);
        const p = await seedCartProduct(admin, category.id, `${word()} keys`, '29.00');
        const items = '29.00';
        const total = checkoutTotal(items);
        const ui = await openGuestCheckout(page, category.id, p, items);
        const pay = paymentUi(page);

        await test.step('the payment radios are one tab stop with an exact name and description', async () => {
          expect(await horizontalOverflow(page), 'no horizontal overflow on checkout').toBe(0);
          await expect(ui.payment.online).toHaveAccessibleDescription(checkoutCopy.payOnlineMethods);
          await expect(ui.payment.cod).toBeChecked();
          await fillRecipient(ui, syntheticRecipient());
          await ui.city.focus();
          for (let presses = 0; presses < 10 && !await paymentRadioFocused(page); presses += 1) await page.keyboard.press('Tab');
          if (!await paymentRadioFocused(page)) {
            await ui.name.focus();
            for (let presses = 0; presses < 10 && !await paymentRadioFocused(page); presses += 1) {
              await page.keyboard.press('Shift+Tab');
            }
          }
          await expect(ui.payment.cod, 'Tab enters the group on the checked radio').toBeFocused();
          await page.keyboard.press('Tab');
          expect(await paymentRadioFocused(page), 'one tab stop: the next Tab leaves the group').toBe(false);
          await page.keyboard.press('Shift+Tab');
          await expect(ui.payment.cod).toBeFocused();
          for (let presses = 0; presses < 2 && !await ui.payment.online.isChecked(); presses += 1) {
            await page.keyboard.press('ArrowDown');
          }
          await expect(ui.payment.online).toBeChecked();
          await expect(ui.payment.online).toBeFocused();
        });

        await test.step('Enter submits; focus moves to Order placed; Tab reaches Pay; Enter opens the gateway', async () => {
          await page.keyboard.press('Enter');
          await expect(ui.placedHeading).toBeVisible({ timeout: 30_000 });
          await expect(ui.placedHeading).toBeFocused();
          expect(await horizontalOverflow(page), 'no horizontal overflow on Order placed').toBe(0);
          await tabTo(page, pay.payNow(total));
          await expect(pay.payNow(total)).toHaveAccessibleName(paymentCopy.payNow(taka(total)));
          await expectTargetAndRing(pay.payNow(total));
          const answered = initiationResponseWhere(page);
          await page.keyboard.press('Enter');
          expect((await answered).status()).toBe(201);
          await expectGatewayPage(page, total);
        });
      });
  }

  test('E2E-27-08b at 320 px the verifying notice takes focus; Track order and Check again are reachable by Tab',
    t7(), async ({ page, actors }) => {
      await page.setViewportSize({ width: 320, height: 900 });
      const admin = await actors('admin');
      const category = await createCategory(admin, `Notice ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} notice`, '32.00');
      const items = '32.00';
      const total = checkoutTotal(items);
      const stub = gatewayStub();
      const ui = await openGuestCheckout(page, category.id, p, items);
      const pay = paymentUi(page);
      try {
        await ui.payment.online.check();
        await fillRecipient(ui, syntheticRecipient());
        await ui.placeOrder.click();
        await expect(checkoutUi(page).placedHeading).toBeVisible({ timeout: 30_000 });
        await stub.script(['HOLD']);
        await pay.payNow(total).focus();
        await page.keyboard.press('Enter');
        await expect(pay.noticeTitle).toBeVisible({ timeout: 5_000 });
        await expect.poll(() => pay.noticeHasFocus(), 'the notice receives focus').toBe(true);
        const focused = await page.evaluateHandle(() => document.activeElement ?? document.body);
        const markup = await focused.evaluate((active, notice) => {
          const describe = (element: Element) => element.getAttribute('role') ?? element.tagName.toLowerCase();
          return { focused: describe(active as Element), role: describe(notice as Element),
            heading: [...(notice as Element).querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')]
              .map((heading) => heading.getAttribute('aria-level') ?? heading.tagName.toLowerCase()).join(',') };
        }, await pay.notice.elementHandle());
        test.info().annotations.push({ type: 'notice-markup',
          description: `focused=${markup.focused}; role=${markup.role}; heading=${markup.heading}` });
        // Impl D19 as T3 built it: a region named by its level-2 heading "Confirming your payment".
        await expect(pay.notice).toHaveRole('region');
        await expect(pay.notice).toHaveAccessibleName(paymentCopy.confirmingPayment);
        await expect(pay.notice, 'focusing the notice also announces the instruction')
          .toHaveAccessibleDescription(copyText(paymentCopy.dontPayAgain));
        await expect(pay.notice.getByRole('heading', { level: 2, name: paymentCopy.confirmingPayment, exact: true })).toBeVisible();
        const link = pay.notice.getByRole('link', { name: paymentCopy.trackOrder, exact: true });
        await expect(link, 'the guest link inside the notice').toHaveAttribute('href', '/track');
        await reachableFrom(page, focused, link);
        await reachableFrom(page, focused, pay.checkAgain);
        await expect(pay.notice, 'the state is stated in text, not colour alone').toContainText(paymentCopy.confirmingPayment);
        expect(await horizontalOverflow(page), 'no horizontal overflow on the verifying view').toBe(0);
      } finally {
        await stub.release();
      }
    });
});
