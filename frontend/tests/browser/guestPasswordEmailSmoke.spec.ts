import { apiStaff } from './apiSession';
import { expectFieldError } from './accountRecoverySupport';
import { expect } from './catalogSupport';
import { checkoutUi, fillRecipient, recordCheckout, syntheticRecipient } from './checkoutSupport';
import {
  captureDirectory, expectGuestEmailError, expectPasswordEmail, expectSendResult, guestEmailSettingApi, openGuestCheckout,
  passwordEmailsTo, passwordEmailUi, pressSend, seedGuestEmailProduct, settingAdmin, syntheticCheckoutEmail, test,
  withGuestEmailOption,
} from './guestPasswordEmailSupport';
import { placeGuestOrderInBrowser } from './guestTrackingSupport';

/**
 * Ticket 32 T7 sanity (E2E-32-20), on both browser projects: with the option on, a guest places an Order with an email,
 * emails the password and sees the sent status, and exactly one email capture to that address holds the password; a
 * Moderator cannot write the setting and an invalid checkout email blocks the placement. The option is restored by
 * `withGuestEmailOption` and turned off by the file's `test`. No secret or address is printed.
 *
 * Written test-first on 2026-12-09. Before the feature the test fails at its first positive control: the setting route
 * does not answer `200`.
 */
test('E2E-32-20 smoke: a guest emails the displayed password once; a Moderator cannot change the option',
  { tag: ['@t32', '@t32-T7', '@smoke'] }, async ({ page, actors, api, playwright }) => {
    test.setTimeout(240_000);
    const admin = await actors('admin');
    const seeded = await seedGuestEmailProduct(admin);
    const setting = await settingAdmin(playwright);
    const moderator = await apiStaff(api, 'MODERATOR');
    try {
      await withGuestEmailOption(setting.session, true, async () => {
        await test.step('a guest emails the displayed password and exactly one email holds it', async () => {
          const email = syntheticCheckoutEmail();
          const placed = await placeGuestOrderInBrowser(page, seeded.categoryId, seeded.product, syntheticRecipient({ email }));
          await expectSendResult(await pressSend(page), { outcome: 'SENT', replayed: false }, [placed.password, email]);
          await expect(passwordEmailUi(page).sent).toBeVisible();
          const files = passwordEmailsTo(captureDirectory(), email);
          expect(files.length, 'exactly one email to the checkout address').toBe(1);
          expectPasswordEmail(files[0], { recipient: email, password: placed.password, trackingNumber: placed.trackingNumber });
        });

        await test.step('a Moderator writing the setting gets 403', async () => {
          await expectGuestEmailError(await guestEmailSettingApi(moderator.session).write(false), 403, 'ACCESS_DENIED');
        });

        await test.step('an invalid checkout email shows the inline error and sends no placement', async () => {
          await openGuestCheckout(page, seeded);
          const ui = checkoutUi(page);
          const calls = recordCheckout(page);
          await fillRecipient(ui, syntheticRecipient({ email: 'a@' }));
          await ui.placeOrder.click();
          await expectFieldError(ui.email);
          expect(calls.placements().length, 'no placement request').toBe(0);
        });
      });
    } finally {
      await moderator.session.dispose();
      await setting.session.dispose();
      await setting.http.dispose();
    }
  });
