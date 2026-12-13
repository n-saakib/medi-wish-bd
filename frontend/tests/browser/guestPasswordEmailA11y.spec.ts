import type { Page } from '@playwright/test';
import { expectFieldError } from './accountRecoverySupport';
import { expect, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow } from './cartSupport';
import { cutoffUi } from './cancellationSupport';
import { checkoutUi, fillRecipient, placementResponseWhere, syntheticRecipient } from './checkoutSupport';
import {
  fulfillSendOutcome, guestEmailCopy, guestEmailRoutes, guestEmailSettingsUi, isPasswordEmailRequest, openGuestCheckout,
  passwordEmailResponseWhere, passwordEmailUi, seedGuestEmailProduct, settingAdmin, syntheticCheckoutEmail, test,
  withGuestEmailOption,
} from './guestPasswordEmailSupport';
import { hasFocusRing } from './searchSupport';
import { signedInAdmin } from './support';
import { frontendUrl } from './testApi';

/**
 * Ticket 32 T7 accessibility and layout (E2E-32-21) at 375 px and 1280 px: the checkout **Email (optional)** field
 * (visible label, `type="email"`, `autocomplete="email"`, a linked error that takes focus on a keyboard submit), the
 * placed view's **Email it to me** reached by Tab right after the password's **Copy**, the warn and success outcomes
 * announced as `status` regions with text (not colour alone), and the settings page by keyboard (labelled checkbox with
 * its help text, **Save** disabled until changed, the saved status announced, the focus ring). No page-level horizontal
 * scroll, 44 px targets, and at 1280 px the primary controls in the first view. No secret or address is printed.
 *
 * Written test-first on 2026-12-09. Before the feature the test fails at its first positive control: the setting route
 * does not answer `200`.
 */
const tags = { tag: ['@t32', '@t32-T7', '@a11y', '@compat'] };

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

for (const width of [375, 1280] as const) {
  test(`E2E-32-21 keyboard, labels and layout of the email field, the email action and the settings page at ${width} px`,
    tags, async ({ page, browser, actors, playwright }) => {
      test.setTimeout(300_000);
      await page.setViewportSize({ width, height: 800 });
      const admin = await actors('admin');
      const seeded = await seedGuestEmailProduct(admin);
      const setting = await settingAdmin(playwright);
      try {
        await withGuestEmailOption(setting.session, true, async () => {
          const ui = checkoutUi(page);
          const action = passwordEmailUi(page);

          await test.step('checkout: the labelled optional email field, its linked error, focus on a keyboard submit', async () => {
            await openGuestCheckout(page, seeded);
            await expect(page.getByRole('main').getByText(guestEmailCopy.checkoutLabel, { exact: true })).toBeVisible();
            await expect(ui.email).toHaveAttribute('type', 'email');
            await expect(ui.email).toHaveAttribute('autocomplete', 'email');
            await expect(ui.emailHint).toBeVisible();
            await expectNoOverflow(page, 'the checkout');
            await expectTargets([ui.email, ui.placeOrder]);
            await fillRecipient(ui, syntheticRecipient({ email: 'a@' }));
            await tabTo(page, ui.placeOrder);
            expect(await hasFocusRing(ui.placeOrder), 'Place order shows the focus ring').toBe(true);
            await page.keyboard.press('Enter');
            await expectFieldError(ui.email);
            await expect(ui.email).toBeFocused();
            expect(await hasFocusRing(ui.email), 'the email field shows the focus ring').toBe(true);
            await expectNoOverflow(page, 'the checkout with an error');
          });

          await test.step('placed view: Email it to me follows Copy by Tab; outcomes are announced with text', async () => {
            await ui.email.fill(syntheticCheckoutEmail());
            await tabTo(page, ui.placeOrder);
            const answered = placementResponseWhere(page);
            await page.keyboard.press('Enter');
            expect((await answered).status(), 'the placement').toBe(201);
            await expect(ui.placedHeading).toBeVisible();
            await expectNoOverflow(page, 'the placed view');
            await expectTargets([action.action]);
            if (width === 1280) await expect(action.action, 'the action is in the first view').toBeInViewport();

            await tabTo(page, ui.copyPassword);
            await page.keyboard.press('Tab');
            await expect(action.action, 'Email it to me follows the password Copy').toBeFocused();
            expect(await hasFocusRing(action.action), 'the action shows the focus ring').toBe(true);

            await page.route((url) => isPasswordEmailRequest(url, 'POST'), (route, request) => (request.method() === 'POST'
              ? fulfillSendOutcome(route, 'FAILED', frontendUrl) : route.fallback()));
            await page.keyboard.press('Enter');
            await expect(page.getByRole('status').filter({ hasText: guestEmailCopy.failed })).toBeVisible();
            await page.unrouteAll({ behavior: 'ignoreErrors' });
            await expectTargets([action.tryAgain]);
            await tabTo(page, action.tryAgain);
            const sent = passwordEmailResponseWhere(page);
            await page.keyboard.press('Enter');
            expect((await sent).status(), 'the send').toBe(200);
            await expect(page.getByRole('status').filter({ hasText: guestEmailCopy.sent })).toBeVisible();
            await expectNoOverflow(page, 'the placed view after sent');
          });
        });

        await withGuestEmailOption(setting.session, false, async () => {
          await test.step('settings: labelled checkbox with help, Save by keyboard, the saved status announced', async () => {
            const context = await browser.newContext({ baseURL: frontendUrl, viewport: { width, height: 800 } });
            try {
              const staff = await context.newPage();
              await signedInAdmin(staff);
              await staff.goto(guestEmailRoutes.settingsPage);
              const settings = guestEmailSettingsUi(staff);
              await expect(settings.heading).toBeVisible();
              await expect(settings.checkbox).toHaveAccessibleDescription(guestEmailCopy.checkboxHelp);
              await expect(settings.save).toBeDisabled();
              await expectNoOverflow(staff, 'the settings page');
              await tabTo(staff, settings.checkbox);
              expect(await hasFocusRing(settings.checkbox), 'the checkbox shows the focus ring').toBe(true);
              await staff.keyboard.press('Space');
              await expect(settings.checkbox).toBeChecked();
              await expect(settings.save).toBeEnabled();
              await expectTargets([settings.save]);
              if (width === 1280) {
                // Ticket 38 puts the cutoff card and its Change history first (implementation plan §10.1), which moves
                // this card below the 800 px first view: Save cutoff is the first view's primary action, and this
                // card's checkbox and Save still fit in one view.
                await expect(cutoffUi(staff).save, 'the first card\'s Save is in the first view').toBeInViewport();
                await settings.save.scrollIntoViewIfNeeded();
                await expect(settings.checkbox, 'the checkbox and Save fit in one view').toBeInViewport();
              }
              await tabTo(staff, settings.save);
              expect(await hasFocusRing(settings.save), 'Save shows the focus ring').toBe(true);
              await staff.keyboard.press('Enter');
              await expect(settings.saved).toBeVisible();
              await expect(settings.save).toBeDisabled();
              await expectNoOverflow(staff, 'the settings page after saving');
            } finally {
              await context.close();
            }
          });
        });
      } finally {
        await setting.session.dispose();
        await setting.http.dispose();
      }
    });
}
