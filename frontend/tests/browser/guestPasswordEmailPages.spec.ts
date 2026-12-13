import type { Page, Response } from '@playwright/test';
import { expectFieldError } from './accountRecoverySupport';
import { cutoffCopy } from './cancellationSupport';
import { cartStorageKey } from './cartSupport';
import { expect } from './catalogSupport';
import {
  checkoutRoutes, checkoutUi, csrfToken, expectCheckoutError, expectPlacementResponse, fillRecipient, orderIdOf, placementBodyOf,
  placementResponseWhere, placeAccountOrderThroughApi, recordCheckout, secretForms, syntheticRecipient,
  tablesContaining,
} from './checkoutSupport';
import {
  captureDirectory, expectOptionsOff, expectPasswordEmail, expectSendResult, expectSettingAnswer, guestEmailCopy,
  guestEmailRoutes, guestEmailSettingsUi, isCheckoutOptionsRequest, openGuestCheckout, openGuestCheckoutAfterOptions,
  passwordEmailsTo, recordOptionsReads,
  passwordEmailUi, placeBoundGuestOrder, pressSend, readGuestEmailOption, recordSends, seedGuestEmailProduct,
  sendOutcomeRows, sendPasswordEmail, setGuestEmailOption, settingAdmin, storedGuestEmail, syntheticCheckoutEmail, test,
  verifierFingerprint, withGuestEmailOption, expectGuestEmailError,
} from './guestPasswordEmailSupport';
import {
  credentialVersion, expectTracked, guestTrackingRoutes, placeGuestOrderInBrowser, trackOrder, userCount,
} from './guestTrackingSupport';
import {
  awaitDeliveryState, capturedMessages, notificationRowCounts, parseCapturedMessage,
} from './notificationStatus';
import { signInFor, storedOrderOf } from './staffOrdersSupport';
import { registerThroughApi, signedInAdmin, signedInSuperAdmin, signIn } from './support';
import { apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 32 T5 page specs (E2E-32-01, 02, 04 and 05): a guest emails the just-displayed password to the checkout email,
 * the checkout email field, the Admin setting page and the option switched off, against the real jar, PostgreSQL, the
 * Ticket 26 `capture` provider and the built Next server. Every option change runs inside `withGuestEmailOption` and
 * the file's `test` turns the option off after each test. Fresh Orders per case, each with its own synthetic mobile and
 * `example.test` email. No password, Tracking Number, mobile or email is written to a title or message: comparisons
 * are booleans and messages name the step.
 *
 * Written test-first on 2026-12-09. Before the feature each test fails at its first positive control: the option route
 * does not exist (the setting read is not `200`).
 */
const t5 = (...extra: string[]) => ({ tag: ['@t32', '@t32-T5', ...extra] });

/** The SMS capture files whose raw text holds any form of `password` (there must be none). */
function smsFilesHolding(password: string): number {
  const forms = secretForms(password);
  return capturedMessages(captureDirectory()).filter((file) => file.file.startsWith('SMS-'))
    .filter((file) => forms.some((form) => file.text.includes(form))).length;
}

/** The capture files on `channel` whose text holds `value` (a Tracking Number), counted. */
function capturesHolding(channel: 'SMS' | 'EMAIL', value: string): number {
  return capturedMessages(captureDirectory()).filter((file) => {
    const message = parseCapturedMessage(file);
    return message.channel === channel && message.text.includes(value);
  }).length;
}

/**
 * Empties the tab's guest cart after a step that opened checkout without placing, so the next step adds the Product
 * from its card again (a card already in the cart shows its stepper, not **Add**). The page must be on the site origin;
 * the next navigation reloads the cart store from `sessionStorage`.
 */
async function emptyCart(page: Page): Promise<void> {
  await page.evaluate((key) => sessionStorage.removeItem(key), cartStorageKey);
}

/** The next answered `PUT` of the setting route on the page. */
function settingWriteWhere(page: Page): Promise<Response> {
  return page.waitForResponse((response) => response.request().method() === 'PUT'
    && response.url() === `${apiUrl}${guestEmailRoutes.setting}`, { timeout: 30_000 });
}

test.describe('E2E-32-01 a guest emails the displayed password to the checkout email', () => {
  test('E2E-32-01 one press sends one email to the checkout address; SMS and /track are unchanged',
    t5('@cross-25-32', '@cross-26-32', '@cross-30-32'), async ({ page, actors, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const seeded = await seedGuestEmailProduct(admin);
      const setting = await settingAdmin(playwright);
      try {
        await withGuestEmailOption(setting.session, true, async () => {
          const email = syntheticCheckoutEmail();
          const directory = captureDirectory();
          const sends = recordSends(page);
          const placed = await placeGuestOrderInBrowser(page, seeded.categoryId, seeded.product,
            syntheticRecipient({ email }));
          const orderId = orderIdOf(placed.trackingNumber);
          const ui = passwordEmailUi(page);
          const before = { version: credentialVersion(placed.trackingNumber), verifier: verifierFingerprint(orderId) };

          await test.step('the placed view offers Email it to me with no address shown or typed', async () => {
            expect(placed.body.email === email, 'the placement carried the checkout email').toBe(true);
            expect(storedGuestEmail(orderId) === email, 'the Order stores the checkout email').toBe(true);
            await expect(ui.action).toBeVisible();
            await expect(ui.addressInputs, 'no address input on the confirmation').toHaveCount(0);
            expect((await page.getByRole('main').innerText()).includes(email), 'the page shows no address')
              .toBe(false);
          });

          await test.step('one press sends one request and shows the sent alert with no button left', async () => {
            const response = await pressSend(page);
            await expectSendResult(response, { outcome: 'SENT', replayed: false },
              [placed.password, email, placed.trackingNumber]);
            await expect(ui.sent).toBeVisible();
            await expect(ui.action, 'the button is gone after sent').toHaveCount(0);
            await expect(ui.tryAgain, 'no Try again after sent').toHaveCount(0);
            expect(sends.count(), 'exactly one send request').toBe(1);
            const [body] = sends.bodies();
            expect(body.trackingNumber === placed.trackingNumber && body.password === placed.password,
              'the body carries the displayed Tracking Number and password').toBe(true);
          });

          await test.step('exactly one EMAIL capture to the checkout email; no SMS holds the password', async () => {
            await expect.poll(() => passwordEmailsTo(directory, email).length, { message: 'one email to the checkout email' })
              .toBe(1);
            expectPasswordEmail(passwordEmailsTo(directory, email)[0],
              { recipient: email, password: placed.password, trackingNumber: placed.trackingNumber });
            expect(smsFilesHolding(placed.password), 'no SMS capture holds the password').toBe(0);
          });

          await test.step('the Ticket 26 rows are only ORDER_PLACED and its SMS; one SENT outcome row', async () => {
            await awaitDeliveryState(signInFor(admin.user), placed.trackingNumber, 'SMS', 'SENT', 30_000);
            expect(notificationRowCounts(placed.trackingNumber), 'one event and one delivery, none for the email')
              .toEqual({ outbox: 1, deliveries: 1 });
            expect(sendOutcomeRows(orderId), 'one SENT outcome row').toEqual({ count: 1, states: ['SENT'] });
          });

          await test.step('the same password still opens /track; nothing rotated', async () => {
            expect(credentialVersion(placed.trackingNumber), 'the credential version').toBe(before.version);
            expect(verifierFingerprint(orderId) === before.verifier, 'the verifier is unchanged').toBe(true);
            await page.goto(guestTrackingRoutes.formPage);
            await expectTracked(await trackOrder(page, placed.trackingNumber, placed.password),
              storedOrderOf(placed.trackingNumber), placed.placedAt);
          });
        });
      } finally {
        await setting.session.dispose();
        await setting.http.dispose();
      }
    });
});

test.describe('E2E-32-02 the checkout email field', () => {
  test('E2E-32-02 optional, validated, stored on the Order only, hidden when off or unreadable, part of the placement',
    t5('@cross-25-32'), async ({ page, actors, playwright }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const seeded = await seedGuestEmailProduct(admin);
      const setting = await settingAdmin(playwright);
      const ui = checkoutUi(page);
      try {
        await withGuestEmailOption(setting.session, true, async () => {
          await test.step('the field shows with its label, type, autocomplete and hint', async () => {
            await openGuestCheckout(page, seeded);
            await expect(ui.email).toBeVisible();
            await expect(ui.email).toHaveAttribute('type', 'email');
            await expect(ui.email).toHaveAttribute('autocomplete', 'email');
            await expect(ui.emailHint).toBeVisible();
            await expect(page.getByRole('main').getByText(guestEmailCopy.checkoutLabel, { exact: true })).toBeVisible();
          });

          await test.step('blank places the Order with no email key and nothing stored', async () => {
            await fillRecipient(ui, syntheticRecipient());
            const answered = placementResponseWhere(page);
            await ui.placeOrder.click();
            const response = await answered;
            const placed = await expectPlacementResponse(response, { status: 201, guest: true, passwordEmail: false });
            expect('email' in (placementBodyOf(response.request()) ?? {}), 'no email key is sent').toBe(false);
            expect(storedGuestEmail(orderIdOf(placed.order.trackingNumber)), 'nothing stored').toBeNull();
            await expect(passwordEmailUi(page).action, 'no email action without an email').toHaveCount(0);
          });

          await test.step('an invalid email shows a linked inline error, takes focus and sends no placement', async () => {
            await openGuestCheckout(page, seeded);
            const calls = recordCheckout(page);
            for (const [index, value] of ['a@', 'with space@example.test', `${'a'.repeat(243)}@example.test`].entries()) {
              await fillRecipient(ui, syntheticRecipient({ recipientName: 'রহিম <b>Test</b>', addressLine: '<i>House</i> ১২, Road 7' }));
              await ui.email.fill(value);
              await ui.placeOrder.click();
              await expectFieldError(ui.email);
              await expect(ui.email, `invalid value ${index} moves focus to the field`).toBeFocused();
              await expect(ui.name, 'the Bengali and HTML-looking name is kept').toHaveValue('রহিম <b>Test</b>');
              await expect(ui.name).not.toHaveAttribute('aria-invalid', 'true');
            }
            expect(calls.placements().length, 'no placement request for an invalid email').toBe(0);
            await emptyCart(page);
          });

          let replayable: Awaited<ReturnType<typeof placeGuestOrderInBrowser>> | null = null;
          const email = syntheticCheckoutEmail();
          await test.step('a valid email is stored on that Order row only; no account is created', async () => {
            const users = userCount();
            replayable = await placeGuestOrderInBrowser(page, seeded.categoryId, seeded.product,
              syntheticRecipient({ email }));
            const orderId = orderIdOf(replayable.trackingNumber);
            expect(storedGuestEmail(orderId) === email, 'the Order stores the email').toBe(true);
            expect(tablesContaining([email]), 'only orders holds the email').toEqual(['orders']);
            expect(userCount(), 'no account is created').toBe(users);
          });

          await test.step('by API: another email under the same placement id conflicts; the same email replays', async () => {
            const sent = replayable!.body;
            const token = await csrfToken(page.request);
            const post = (data: unknown) => page.request.post(`${apiUrl}${checkoutRoutes.guestOrders}`, {
              data: JSON.stringify(data), failOnStatusCode: false,
              headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': token },
            });
            await expectCheckoutError(await post({ ...sent, email: syntheticCheckoutEmail() }), 409, 'PLACEMENT_CONFLICT');
            const replay = await expectPlacementResponse(await post(sent),
              { status: 200, guest: true, absent: [replayable!.password, email] });
            expect(replay.order.trackingNumber === replayable!.trackingNumber, 'the replay is the first Order').toBe(true);
          });

          await test.step('with the option off the guest field is absent', async () => {
            await withGuestEmailOption(setting.session, false, async () => {
              await expectOptionsOff(await openGuestCheckoutAfterOptions(page, seeded));
              await expect(ui.email).toHaveCount(0);
              await expect(ui.emailHint).toHaveCount(0);
            });
            await emptyCart(page);
          });

          for (const failure of ['500', 'abort'] as const) {
            await test.step(`an options read that fails (${failure}) hides the field; the Order places without email`, async () => {
              let handled = 0;
              await page.route((url) => isCheckoutOptionsRequest(url, 'GET'), async (route) => {
                if (route.request().method() !== 'GET') return route.fallback();
                handled += 1;
                if (failure === 'abort') return route.abort('failed');
                return route.fulfill({ status: 500, contentType: 'application/json',
                  headers: { 'Access-Control-Allow-Origin': frontendUrl, 'Access-Control-Allow-Credentials': 'true' },
                  body: JSON.stringify({ code: 'INTERNAL_ERROR', message: 'Synthetic failure', requestId: 'synthetic-options' }) });
              });
              try {
                const settled = await openGuestCheckoutAfterOptions(page, seeded);
                expect(handled, 'the options read reached the failing route').toBeGreaterThan(0);
                if (failure === 'abort') expect(settled, 'the options read failed').toBeNull();
                else expect(settled?.status(), 'the options read answered 500').toBe(500);
                await expect(ui.email, 'the field is hidden after a failed read').toHaveCount(0);
                await fillRecipient(ui, syntheticRecipient());
                const answered = placementResponseWhere(page);
                await ui.placeOrder.click();
                const response = await answered;
                await expectPlacementResponse(response, { status: 201, guest: true, passwordEmail: false });
                expect('email' in (placementBodyOf(response.request()) ?? {}), 'no email key is sent').toBe(false);
              } finally {
                await page.unrouteAll({ behavior: 'ignoreErrors' });
              }
            });
          }

          await test.step('the account checkout has no email field', async () => {
            const customer = await registerThroughApi(page.request);
            await signIn(page, customer.username, customer.password);
            await expect(page).not.toHaveURL(/\/sign-in$/);
            const reads = recordOptionsReads(page);
            await openGuestCheckout(page, seeded);
            await expect(ui.email, 'no email field for an account').toHaveCount(0);
            expect(reads.count(), 'the account checkout reads no options').toBe(0);
          });
        });
      } finally {
        await setting.session.dispose();
        await setting.http.dispose();
      }
    });
});

test.describe('E2E-32-04 Admin turns the option on and off on the settings page', () => {
  for (const role of ['admin', 'super admin'] as const) {
    test(`E2E-32-04 the ${role} toggles the option from Store settings; reload and API agree`, t5(),
      async ({ page, playwright }) => {
        test.setTimeout(240_000);
        const setting = await settingAdmin(playwright);
        try {
          await withGuestEmailOption(setting.session, false, async () => {
            if (role === 'admin') await signedInAdmin(page);
            else await signedInSuperAdmin(page);
            const ui = guestEmailSettingsUi(page);

            await test.step('StaffHome links to Store settings; the cutoff card, then the guest-email card', async () => {
              await ui.staffHomeLink.click();
              await expect(page).toHaveURL(guestEmailRoutes.settingsPage);
              await expect(ui.heading).toBeVisible();
              await expect(ui.card).toHaveCount(1);
              await expect(ui.cards, 'two settings cards since Ticket 38').toHaveCount(2);
              await expect(ui.cards.first(), 'the cutoff card comes first (Ticket 38)').toContainText(cutoffCopy.title);
              await expect(ui.cards.nth(1), 'the guest-email card comes second').toContainText(guestEmailCopy.cardHeading);
              await expect(ui.help).toBeVisible();
              await expect(ui.checkbox).not.toBeChecked();
              await expect(ui.save, 'Save is disabled until a change').toBeDisabled();
              const text = await ui.card.innerText();
              expect(/\bSMS option\b|cutoff|fee|history/i.test(text.replace(guestEmailCopy.checkboxHelp, '')),
                'the guest-email card holds no password-SMS, cutoff, fee or history control').toBe(false);
            });

            for (const enabled of [true, false]) {
              await test.step(`turn the option ${enabled ? 'on' : 'off'}: saved, disabled again, kept on reload`, async () => {
                await ui.checkbox.setChecked(enabled);
                await expect(ui.save).toBeEnabled();
                const written = settingWriteWhere(page);
                await ui.save.click();
                expect(await expectSettingAnswer(await written), 'the saved value').toBe(enabled);
                await expect(ui.saved).toBeVisible();
                await expect(ui.save).toBeDisabled();
                expect(await readGuestEmailOption(setting.session), 'the API reads the new value').toBe(enabled);
                await page.reload();
                await expect(ui.heading).toBeVisible();
                if (enabled) await expect(ui.checkbox).toBeChecked();
                else await expect(ui.checkbox).not.toBeChecked();
              });
            }
          });
        } finally {
          await setting.session.dispose();
          await setting.http.dispose();
        }
      });
  }
});

test.describe('E2E-32-05 option off hides the action and refuses the send; ordinary notifications still go out', () => {
  test('E2E-32-05 off: no field, no button, a send is unavailable; a race turns it off; Ticket 26 deliveries are unchanged',
    t5('@regression', '@security', '@cross-26-32'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const seeded = await seedGuestEmailProduct(admin);
      const setting = await settingAdmin(playwright);
      const directory = captureDirectory();
      const signIn = signInFor(admin.user);
      try {
        let raced: Awaited<ReturnType<typeof placeGuestOrderInBrowser>> | null = null;
        let raceEmail = '';
        await withGuestEmailOption(setting.session, false, async () => {
          await test.step('browser: no email field, and the placed view has the password and no button', async () => {
            await expectOptionsOff(await openGuestCheckoutAfterOptions(page, seeded));
            await expect(checkoutUi(page).email).toHaveCount(0);
            await fillRecipient(checkoutUi(page), syntheticRecipient());
            const answered = placementResponseWhere(page);
            await checkoutUi(page).placeOrder.click();
            await expectPlacementResponse(await answered, { status: 201, guest: true, passwordEmail: false });
            await expect(checkoutUi(page).passwordCode).toHaveCount(1);
            await expect(passwordEmailUi(page).action).toHaveCount(0);
          });

          await test.step('API: an email is stored but passwordEmail is false and a send is unavailable', async () => {
            const email = syntheticCheckoutEmail();
            const bound = await placeBoundGuestOrder(playwright, seeded.lines, syntheticRecipient(), { email });
            try {
              expect(bound.body.passwordEmail, 'passwordEmail is false while off').toBe(false);
              await expectGuestEmailError(await sendPasswordEmail(bound.http, bound.token,
                { trackingNumber: bound.trackingNumber, password: bound.password }), 409, 'PASSWORD_EMAIL_UNAVAILABLE',
              [bound.password, email, bound.trackingNumber]);
              await page.waitForTimeout(2_000);
              expect(passwordEmailsTo(directory, email).length, 'nothing captured to the address').toBe(0);
              expect(sendOutcomeRows(orderIdOf(bound.trackingNumber)).count, 'no outcome row').toBe(0);
            } finally {
              await bound.http.dispose();
            }
          });
        });

        await test.step('race: placed while on, turned off by the Admin, then pressed: unavailable, no capture', async () => {
          raceEmail = syntheticCheckoutEmail();
          await withGuestEmailOption(setting.session, true, async () => {
            raced = await placeGuestOrderInBrowser(page, seeded.categoryId, seeded.product,
              syntheticRecipient({ email: raceEmail }));
            await expect(passwordEmailUi(page).action).toBeVisible();
            await setGuestEmailOption(setting.session, false);
            const response = await pressSend(page);
            await expectGuestEmailError(response, 409, 'PASSWORD_EMAIL_UNAVAILABLE');
            await expect(passwordEmailUi(page).unavailable).toBeVisible();
            await expect(passwordEmailUi(page).action).toHaveCount(0);
            await expect(passwordEmailUi(page).tryAgain).toHaveCount(0);
            expect(passwordEmailsTo(directory, raceEmail).length, 'nothing captured to the address').toBe(0);
          });
        });

        const customer = await registerThroughApi(api);
        let account = '';
        await test.step('the ordinary Ticket 26 deliveries still go out for the guest and an account Order', async () => {
          const order = raced!;
          await awaitDeliveryState(signIn, order.trackingNumber, 'SMS', 'SENT', 30_000);
          expect(capturesHolding('SMS', order.trackingNumber), 'one SMS capture holds the Tracking Number').toBe(1);
          account = (await placeAccountOrderThroughApi(api, customer, seeded.lines, syntheticRecipient())).order.trackingNumber;
          await awaitDeliveryState(signIn, account, 'SMS', 'SENT', 30_000);
          await awaitDeliveryState(signIn, account, 'EMAIL', 'SENT', 30_000);
        });

        await test.step('R1: toggling the option resends nothing', async () => {
          const counts = () => ({
            guest: notificationRowCounts(raced!.trackingNumber), account: notificationRowCounts(account),
            guestSms: capturesHolding('SMS', raced!.trackingNumber), accountEmail: passwordEmailsTo(directory, customer.email).length,
          });
          const before = counts();
          await withGuestEmailOption(setting.session, true, async () => {
            await setGuestEmailOption(setting.session, false);
          });
          // One worker poll interval of the test API (Ticket 26) and some slack.
          await page.waitForTimeout(5_000);
          const after = counts();
          expect(after.guest, 'the guest Order rows are unchanged').toEqual(before.guest);
          expect(after.account, 'the account Order rows are unchanged').toEqual(before.account);
          expect(after.guestSms === before.guestSms && after.accountEmail === before.accountEmail, 'no capture is resent')
            .toBe(true);
          expect(passwordEmailsTo(directory, raceEmail).length, 'still nothing captured to the race address').toBe(0);
        });
      } finally {
        await setting.session.dispose();
        await setting.http.dispose();
      }
    });
});
