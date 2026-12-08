import type { Page } from '@playwright/test';
import { expectFieldError } from './accountRecoverySupport';
import { createCategory, expect, tabTo, token } from './catalogSupport';
import { addFromCard, expectTargets, horizontalOverflow, openCart, seedCartProduct, test } from './cartSupport';
import {
  checkoutCopy, checkoutUi, openCheckoutByLink, placementResponseWhere, ready, syntheticRecipient, type CheckoutUi,
} from './checkoutSupport';
import { pinGuestEmailOptionOff } from './guestPasswordEmailSupport';
import { hasFocusRing, word } from './searchSupport';
import { openStorefront, storefront } from './storefrontSupport';

/**
 * Ticket 25 T7 accessibility and layout (E2E-25-12): a keyboard-only guest checkout at 320 px with one blank submit and
 * the confirmation, then the same layout checks at 1280 px. Every field is labelled, the Tab order runs through the
 * recipient fields to **Place order**, errors are announced, focus rings are amber and nothing scrolls sideways.
 *
 * Written test-first on 2026-12-06. Before the feature the test fails at its first positive control: `/cart` has no
 * **Checkout** link.
 */
const a11y = (...extra: string[]) => ({ tag: ['@t25', '@t25-T7', '@a11y', '@compat', ...extra] });

// Ticket 32: the Tab walk enumerates the guest checkout fields, so the guest email option is off for the whole file.
pinGuestEmailOptionOff(test);

async function noSideScroll(page: Page, state: string): Promise<void> {
  expect(await horizontalOverflow(page), `no horizontal scroll: ${state}`).toBe(0);
}

/** Fills the cart with one Product and opens checkout by the /cart link. */
async function openFilledCheckout(page: Page, ui: CheckoutUi, categoryId: string, name: string): Promise<void> {
  await openStorefront(page, `/categories/${categoryId}`);
  await addFromCard(storefront(page).card(name), name);
  await openCart(page);
  await openCheckoutByLink(page);
  await ready(ui, { items: '16.00' });
}

test.describe('E2E-25-12 accessibility and layout', () => {
  test('E2E-25-12 a keyboard-only guest checkout at 320 px and 1280 px, with a blank submit and the confirmation',
    a11y(), async ({ page, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Keyboard ${token()}`);
      const p1 = await seedCartProduct(admin, category.id, `${word()} keyboard`, '16.00');
      const ui = checkoutUi(page);
      const recipient = syntheticRecipient();

      await page.setViewportSize({ width: 320, height: 800 });
      await openFilledCheckout(page, ui, category.id, p1.name);

      await test.step('every field is labelled and the Tab order runs through the fields to Place order', async () => {
        for (const field of ui.fields) await expect(field).toHaveAccessibleName(/\S/);
        await expect(ui.address).toHaveAttribute('placeholder', checkoutCopy.addressPlaceholder);
        await expect(ui.mobile).toHaveAttribute('inputmode', 'numeric');
        await noSideScroll(page, 'form at 320 px');
        await tabTo(page, ui.name);
        expect(await hasFocusRing(ui.name), 'amber focus ring on Name').toBe(true);
        for (const next of [ui.mobile, ui.address, ui.city]) {
          await page.keyboard.press('Tab');
          await expect(next).toBeFocused();
        }
        await tabTo(page, ui.placeOrder, 10);
        expect(await hasFocusRing(ui.placeOrder), 'amber focus ring on Place order').toBe(true);
      });

      await test.step('a blank submit marks the first field, focuses it and announces the error', async () => {
        await page.keyboard.press('Enter');
        await expectFieldError(ui.name, checkoutCopy.fieldInvalid);
        await expect(ui.name).toBeFocused();
        const announced = ui.main.locator('[role="alert"], [aria-live="polite"], [aria-live="assertive"]')
          .filter({ hasText: /\S/ });
        expect(await announced.count(), 'the error is announced in a live region').toBeGreaterThanOrEqual(1);
        await noSideScroll(page, 'error state at 320 px');
      });

      await test.step('typed with the keyboard and placed with Enter, the confirmation takes focus', async () => {
        await ui.name.focus();
        for (const value of [recipient.recipientName, recipient.mobile, recipient.addressLine, recipient.city]) {
          await page.keyboard.press('Control+A');
          await page.keyboard.type(value);
          await page.keyboard.press('Tab');
        }
        await tabTo(page, ui.placeOrder, 10);
        const answered = placementResponseWhere(page);
        await page.keyboard.press('Enter');
        expect((await answered).status()).toBe(201);
        await expect(ui.placedHeading).toBeFocused();
      });

      await test.step('the confirmation: 44 px Copy buttons reachable by Tab, the shown-once text, no side scroll', async () => {
        await expect(ui.copyButtons).toHaveCount(2);
        await expectTargets([ui.copyTracking, ui.copyPassword]);
        await tabTo(page, ui.copyTracking, 20);
        expect(await hasFocusRing(ui.copyTracking), 'amber focus ring on Copy').toBe(true);
        await tabTo(page, ui.copyPassword, 5);
        await expect(ui.text(checkoutCopy.shownOnce)).toBeVisible();
        await expect(ui.placedHeading, 'the status is stated in text, not only by colour').toHaveText(checkoutCopy.placed);
        await noSideScroll(page, 'confirmation at 320 px');
        await page.setViewportSize({ width: 1280, height: 800 });
        await noSideScroll(page, 'confirmation at 1280 px');
      });

      await test.step('at 1280 px the form and its error state do not scroll sideways', async () => {
        await openFilledCheckout(page, ui, category.id, p1.name);
        await noSideScroll(page, 'form at 1280 px');
        await ui.placeOrder.click();
        await expectFieldError(ui.name, checkoutCopy.fieldInvalid);
        await noSideScroll(page, 'error state at 1280 px');
      });
    });
});
