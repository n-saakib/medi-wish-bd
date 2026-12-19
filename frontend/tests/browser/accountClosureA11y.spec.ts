import type { Locator, Page } from '@playwright/test';
import {
  closeAccountLink, closingFixture, closureCopy, closureRoutes, closureUi, expectCheckoutClosing, expectFieldError,
  reopenClosure,
} from './accountClosureSupport';
import { apiCustomer } from './apiSession';
import { expect, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, test, waitForHydration } from './cartSupport';
import { settledGoto } from './dispatchSupport';
import { accentColour } from './profileSupport';
import { signIn } from './support';

/**
 * Ticket 46 T7 accessibility and layout (E2E-46-21): the request by keyboard only (Tab from the Password field to
 * **Close my account**, Enter submits); the labelled field; the field error announced and linked; the closing warning in a
 * polite live region and focused, its meaning in text; **View them** reachable; 44 px targets; the amber focus ring; no
 * horizontal overflow at 375 px (closure page as form and closing, profile, addresses, cart, checkout closing) and at
 * 1280 px (closure page). The closing warning is found by `role="status"` (the page object), so that role is not asserted
 * a second time; its focus and the 44 px targets are. How a field error is announced is not pinned by the plan (B-UI2 fixes
 * `aria-invalid` and `aria-describedby`), so only the link to the field is checked.
 *
 * Written test-first on 2026-12-16. Before the feature it fails at its first positive control: `/account` has no
 * **Close account** link to Tab to.
 */
function outlineColour(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).outlineColor);
}

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

test('E2E-46-21 closing the account works by keyboard, is announced and fits 375 px and 1280 px',
  { tag: ['@t46', '@t46-T7', '@a11y', '@compat'] }, async ({ page, actors, api, playwright }) => {
    test.setTimeout(240_000);
    const f = await closingFixture({ api, actors, playwright });
    const { k } = f;
    const ui = closureUi(page);
    await page.setViewportSize({ width: 375, height: 812 });

    await test.step('the Close account link is reachable by keyboard and has a 44 px target and the amber focus ring', async () => {
      await signIn(page, k.username, k.password);
      await expect(page).toHaveURL(closureRoutes.account);
      const accent = await accentColour(page);
      await expectTargets([closeAccountLink(page)]);
      await tabTo(page, closeAccountLink(page));
      expect(await outlineColour(closeAccountLink(page)), 'amber focus ring on Close account').toBe(accent);
      await expectNoOverflow(page, 'the account page');
    });

    await test.step('the form: labelled field, 44 px targets, no overflow at 375 px and 1280 px', async () => {
      await reopenClosure(page);
      await expect(ui.password).toBeVisible();
      await expect(ui.password, 'the field is labelled').toHaveAccessibleName(closureCopy.password);
      await expectTargets([ui.password, ui.submit]);
      await expectNoOverflow(page, 'the closure form');
      await page.setViewportSize({ width: 1280, height: 900 });
      await expectNoOverflow(page, 'the closure form at 1280 px');
      await page.setViewportSize({ width: 375, height: 812 });
    });

    await test.step('Enter on an empty field shows the error linked to the field, which is focused', async () => {
      await waitForHydration(ui.password);
      await tabTo(page, ui.password, 40);
      await page.keyboard.press('Enter');
      await expectFieldError(ui.password, closureCopy.passwordRequired);
      await expect(ui.password).toBeFocused();
      const ring = await accentColour(page);
      expect(await outlineColour(ui.password), 'amber focus ring on the field').toBe(ring);
    });

    await test.step('keyboard only: type the password, Tab to Close my account, Enter; the closing warning is focused', async () => {
      await ui.password.fill(k.password);
      await page.keyboard.press('Tab');
      await expect(ui.submit).toBeFocused();
      expect(await outlineColour(ui.submit), 'amber focus ring on Close my account').toBe(await accentColour(page));
      await page.keyboard.press('Enter');
      await expect(ui.requested(f.openItems)).toBeVisible();
      await expect(ui.requested(f.openItems)).toBeFocused();
      await expectNoOverflow(page, 'the closing warning');
    });

    await test.step('View them is reachable by keyboard with a 44 px target', async () => {
      await expectTargets([ui.viewOpen]);
      await tabTo(page, ui.viewOpen, 20);
      await expect(ui.viewOpen).toBeFocused();
    });

    await test.step('the closing profile, addresses, cart and checkout fit 375 px', async () => {
      for (const route of [closureRoutes.profile, closureRoutes.addresses, closureRoutes.cart]) {
        await settledGoto(page, route);
        await expectNoOverflow(page, route);
      }
      await expectCheckoutClosing(page);
      await expectNoOverflow(page, 'the closing checkout');
      await page.setViewportSize({ width: 1280, height: 900 });
      await reopenClosure(page);
      await expectNoOverflow(page, 'the closing page at 1280 px');
    });
  });

test('E2E-46-21 a wrong password is shown on the field and linked to it',
  { tag: ['@t46', '@t46-T7', '@a11y'] }, async ({ page, api }) => {
    test.setTimeout(240_000);
    const k = await apiCustomer(api);
    const ui = closureUi(page);
    await signIn(page, k.user.username, k.user.password);
    await expect(page).toHaveURL(closureRoutes.account);
    await reopenClosure(page);
    await waitForHydration(ui.password);
    await ui.password.fill('Synthetic-wrong-9');
    await ui.submit.click();
    await expectFieldError(ui.password, closureCopy.passwordInvalid);
    await expect(ui.submit).toBeEnabled();
  });
