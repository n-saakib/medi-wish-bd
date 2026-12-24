import { readFileSync, statSync } from 'node:fs';
import type { Browser, Locator, Page, Response } from '@playwright/test';
import { expectFieldError, formatDateTime, otherCode, recordPage, type RecordedCall } from './accountRecoverySupport';
import { cutoffCopy, cutoffUi } from './cancellationSupport';
import {
  addFromCard, expectTargets, horizontalOverflow, openCart, seedCartProduct, signInWithCart, test, watchStorageWrites,
} from './cartSupport';
import { createCategory, expect, tabTo, token } from './catalogSupport';
import {
  checkoutUi, expectPlacementResponse, fillRecipient, openCheckoutByLink, orderIdOf, placeAccountOrderThroughApi,
  placeGuestOrderThroughApi, placementResponseWhere, ready, secretForms, storedOrders, syntheticRecipient,
  tablesContaining,
} from './checkoutSupport';
import {
  captureDirectory, adminOnlyPattern, expectGuestEmailError, expectOptionsOff, expectPasswordEmail, expectSendResult,
  expectSettingAnswer, fulfillSendOutcome, guestEmailCopy, guestEmailRoutes, guestEmailSettingsUi,
  isPasswordEmailRequest, openGuestCheckout, openGuestCheckoutAfterOptions, passwordEmailResponseWhere, passwordEmailUi,
  passwordEmailsTo, pressSend, readGuestEmailOption, recordSends, seedGuestEmailProduct, sendOutcomeRows, settingAdmin,
  storedGuestEmail, syntheticCheckoutEmail, test as emailTest, verifierFingerprint, withGuestEmailOption,
} from './guestPasswordEmailSupport';
import {
  accessCookie, browserStoreText, credentialVersion, endTracking, expectAccessNotice, expectEmptyForm,
  expectEmptyValue, expectOpened, expectRefusedTrack, expectTextHolds, expectTracked, expectTrackedView,
  expectTrackingHeading, guestAccessCookieName, guestPromptLink, guestTrackingCopy, guestTrackingRoutes,
  isCurrentRequest, isEndRequest, isLookupRequest, lookupAttemptLimit, mainTrackingLinks, placeGuestOrderInBrowser,
  trackingApi, trackingResponseWhere, trackingUi, trackOrder, unknownTrackingNumber, userCount,
} from './guestTrackingSupport';
import { capturedMessages, awaitDeliveryState, notificationRowCounts } from './notificationStatus';
import {
  expectHistoryResponse, expectSame, holdsAny, openOrdersFromAccount, orderHistoryCopy, orderSnapshot,
} from './orderHistorySupport';
import { accentColour, encodedForms, syntheticMobile, urlScanText } from './profileSupport';
import { hasFocusRing, word } from './searchSupport';
import { signInFor, storedOrderOf } from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, openStorefront, pageTitle, serverHtml, storefront } from './storefrontSupport';
import { registerThroughApi, signedInAdmin, signedInModerator, signedInSuperAdmin } from './support';
import { apiLogPath, apiUrl, frontendUrl } from './testApi';

/**
 * Guest access to one Order: the optional emailed password (E2E-32-*) and tracking with Tracking Number and password
 * (E2E-30-*). No Tracking Number, password, cookie value, mobile or email is written to a title, log or assertion
 * message: comparisons are booleans. Every option change runs inside `withGuestEmailOption`, and the email cases' test
 * turns the option off afterwards. Lookups stay within five per Tracking Number and client in ten minutes.
 */

/** The SMS capture files whose raw text holds any form of `password` (there must be none). */
function smsFilesHolding(password: string): number {
  const forms = secretForms(password);
  return capturedMessages(captureDirectory()).filter((file) => file.file.startsWith('SMS-'))
    .filter((file) => forms.some((form) => file.text.includes(form))).length;
}

async function inNewContext(browser: Browser, run: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ baseURL: frontendUrl });
  try {
    await run(await context.newPage());
  } finally {
    await context.close();
  }
}

/** The next answered `PUT` of the setting route on the page. */
function settingWriteWhere(page: Page): Promise<Response> {
  return page.waitForResponse((response) => response.request().method() === 'PUT'
    && response.url() === `${apiUrl}${guestEmailRoutes.setting}`, { timeout: 30_000 });
}

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

/** The guest-order API calls in `calls` from index `from` on. */
function trackingCalls(calls: RecordedCall[], from = 0): RecordedCall[] {
  return calls.slice(from).filter((call) => call.path === guestTrackingRoutes.lookup || call.path === guestTrackingRoutes.current);
}

/** The computed outline colour of a focused control. */
function outlineColour(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).outlineColor);
}

/** How many distinct text lines the element's text occupies (by `Range.getClientRects`). */
function textLines(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return new Set(Array.from(range.getClientRects()).map((rect) => Math.round(rect.top))).size;
  });
}

/** Measures the shown tracking state at 320 px and 1280 px (targets and overflow), then returns to 320 px. */
async function measure(page: Page, what: string, targets: () => Locator[]): Promise<void> {
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(trackingUi(page).headerLink, `the header Track order link at ${width} px`)
      .toHaveAttribute('href', guestTrackingRoutes.formPage);
    await expectTargets([trackingUi(page).headerLink, ...targets()]);
    expect(await horizontalOverflow(page), `${what} has no horizontal overflow at ${width} px`).toBe(0);
  }
  await page.setViewportSize({ width: 320, height: 800 });
}

emailTest('E2E-32-01 a guest gives an email, places the Order, sends the shown password once, and tracks with it', {
  tag: ['@t32', '@t32-T5', '@t32-T6', '@smoke', '@regression', '@security', '@cross-25-32', '@cross-26-32', '@cross-30-32'],
}, async ({ page, actors, api, playwright }) => {
  test.setTimeout(300_000);
  const admin = await actors('admin');
  const seeded = await seedGuestEmailProduct(admin);
  const setting = await settingAdmin(playwright);
  try {
    await withGuestEmailOption(setting.session, true, async () => {
      const logOffset = statSync(apiLogPath).size;
      const recorded = recordPage(page);
      const directory = captureDirectory();
      const sends = recordSends(page);
      const users = userCount();
      const recipient = syntheticRecipient({ email: syntheticCheckoutEmail() });
      const email = recipient.email!;
      const placed = await placeGuestOrderInBrowser(page, seeded.categoryId, seeded.product, recipient);
      const orderId = orderIdOf(placed.trackingNumber);
      const ui = passwordEmailUi(page);
      const before = { version: credentialVersion(placed.trackingNumber), verifier: verifierFingerprint(orderId) };
      const storesHold = async (secrets: string[]) =>
        holdsAny(`${await browserStoreText(page)}\n${await page.title()}`, secrets);

      await test.step('the placed view offers Email it to me with no address shown or typed', async () => {
        expect(placed.body.email === email, 'the placement carried the checkout email').toBe(true);
        expect(storedGuestEmail(orderId) === email, 'the Order stores the checkout email').toBe(true);
        await expect(ui.action).toBeVisible();
        await expect(ui.addressInputs, 'no address input on the confirmation').toHaveCount(0);
        expect((await page.getByRole('main').innerText()).includes(email), 'the page shows no address').toBe(false);
        expect(await storesHold([...secretForms(placed.password), email]),
          'no store, URL or title holds the password or email while displayed').toBe(false);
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

      const second = await test.step('a second confirmation: every way back loses the password and the button', async () => {
        const other = syntheticRecipient({ email: syntheticCheckoutEmail() });
        const order = await placeGuestOrderInBrowser(page, seeded.categoryId, seeded.product, other);
        await expect(ui.action, 'the email action is offered').toBeVisible();
        const secrets = [...secretForms(order.password), other.email!];
        const exits: [string, () => Promise<unknown>][] = [
          ['reload', () => page.reload()],
          ['Back then Forward', async () => { await page.goBack(); await page.goForward(); }],
          ['leaving to / and returning', async () => { await page.goto('/'); await page.goBack(); }],
        ];
        for (const [name, exit] of exits) {
          await test.step(`${name}: no password, no action, no send`, async () => {
            await exit();
            await expect(checkoutUi(page).passwordCode).toHaveCount(0);
            await expect(ui.action).toHaveCount(0);
            expect(sends.count(), 'no further send request').toBe(1);
            expect(await storesHold(secrets), 'no store holds the password or email').toBe(false);
          });
        }
        return { ...order, email: other.email!, mobile: other.mobile };
      });

      await test.step('the same password still opens /track; nothing rotated', async () => {
        expect(credentialVersion(placed.trackingNumber), 'the credential version').toBe(before.version);
        expect(verifierFingerprint(orderId) === before.verifier, 'the verifier is unchanged').toBe(true);
        await page.goto(guestTrackingRoutes.formPage);
        await expectTracked(await trackOrder(page, placed.trackingNumber, placed.password),
          storedOrderOf(placed.trackingNumber), placed.placedAt);
      });

      await test.step('tables: the password nowhere, the email only in orders; no account was created', async () => {
        const forms = [...secretForms(placed.password), ...secretForms(second.password)];
        expect(tablesContaining([placed.trackingNumber]).includes('orders'), 'the Tracking Number is found in orders')
          .toBe(true);
        expect(tablesContaining(forms), 'no table holds the password').toEqual([]);
        expect(tablesContaining([email]), 'only orders holds the email').toEqual(['orders']);
        expect(userCount(), 'no account is created').toBe(users);
        expect(smsFilesHolding(second.password), 'no SMS capture holds the second password').toBe(0);
      });

      await test.step('the API log slice and the console hold no password, email, mobile or Tracking Number', async () => {
        const later = await api.get(`${apiUrl}${guestEmailRoutes.options}`);
        const requestId = later.headers()['x-request-id'] ?? '';
        let slice = '';
        await expect.poll(() => {
          slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
          return hasStatusLog(slice, requestId, 200);
        }, { message: 'the later request is logged', timeout: 15_000 }).toBe(true);
        const values = [
          ...secretForms(placed.password), ...secretForms(second.password), email, second.email, recipient.mobile,
          second.mobile, placed.trackingNumber, second.trackingNumber,
        ];
        expect(holdsAny(slice, values), 'the API log holds no private value').toBe(false);
        await recorded.settled();
        expect(recorded.console.some((line) => holdsAny(line, values)), 'no console line holds a private value').toBe(false);
      });
    });
  } finally {
    await setting.session.dispose();
    await setting.http.dispose();
  }
});

emailTest('E2E-32-04 an Admin turns the option on and a Super Admin turns it off; checkout follows and an open confirmation can no longer send', {
  tag: ['@t32', '@t32-T5', '@t32-T6', '@regression', '@security', '@cross-26-32'],
}, async ({ page, browser, actors, playwright }) => {
  test.setTimeout(420_000);
  const admin = await actors('admin');
  const seeded = await seedGuestEmailProduct(admin);
  const setting = await settingAdmin(playwright);
  const directory = captureDirectory();
  const ui = passwordEmailUi(page);

  /** Changes the option on the settings page the staff page is on: saved, disabled again and kept on reload. */
  const toggle = async (staff: Page, enabled: boolean) => {
    const settings = guestEmailSettingsUi(staff);
    await settings.checkbox.setChecked(enabled);
    await expect(settings.save).toBeEnabled();
    const written = settingWriteWhere(staff);
    await settings.save.click();
    expect(await expectSettingAnswer(await written), 'the saved value').toBe(enabled);
    await expect(settings.saved).toBeVisible();
    await expect(settings.save).toBeDisabled();
    expect(await readGuestEmailOption(setting.session), 'the API reads the new value').toBe(enabled);
    await staff.reload();
    await expect(settings.heading).toBeVisible();
    if (enabled) await expect(settings.checkbox).toBeChecked();
    else await expect(settings.checkbox).not.toBeChecked();
  };
  const openSettings = async (staff: Page, checked: boolean) => {
    const settings = guestEmailSettingsUi(staff);
    await settings.staffHomeLink.click();
    await expect(staff).toHaveURL(guestEmailRoutes.settingsPage);
    await expect(settings.heading).toBeVisible();
    if (checked) await expect(settings.checkbox).toBeChecked();
    else await expect(settings.checkbox).not.toBeChecked();
    await expect(settings.save, 'Save is disabled until a change').toBeDisabled();
  };

  try {
    await withGuestEmailOption(setting.session, false, async () => {
      await test.step('an Admin reaches Store settings from Staff home and turns the option on', async () => {
        await inNewContext(browser, async (staff) => {
          await signedInAdmin(staff);
          await openSettings(staff, false);
          const settings = guestEmailSettingsUi(staff);
          await expect(settings.card).toHaveCount(1);
          await expect(settings.cards, 'two settings cards since Ticket 38').toHaveCount(2);
          await expect(settings.cards.first(), 'the cutoff card comes first (Ticket 38)').toContainText(cutoffCopy.title);
          await expect(settings.cards.nth(1), 'the guest-email card comes second').toContainText(guestEmailCopy.cardHeading);
          await expect(settings.help).toBeVisible();
          const text = await settings.card.innerText();
          expect(/\bSMS option\b|cutoff|fee|history/i.test(text.replace(guestEmailCopy.checkboxHelp, '')),
            'the guest-email card holds no password-SMS, cutoff, fee or history control').toBe(false);
          await toggle(staff, true);
        });
      });

      const email = syntheticCheckoutEmail();
      let trackingNumber = '';
      await test.step('checkout now takes an email, and the confirmation offers the send', async () => {
        const placed = await placeGuestOrderInBrowser(page, seeded.categoryId, seeded.product,
          syntheticRecipient({ email }));
        trackingNumber = placed.trackingNumber;
        expect(placed.body.email === email, 'the placement carried the checkout email').toBe(true);
        await expect(ui.action).toBeVisible();
      });

      await test.step('a Super Admin turns the option off', async () => {
        await inNewContext(browser, async (staff) => {
          await signedInSuperAdmin(staff);
          await openSettings(staff, true);
          await toggle(staff, false);
        });
      });

      await test.step('the open confirmation can no longer send: unavailable, no button, no capture', async () => {
        const response = await pressSend(page);
        await expectGuestEmailError(response, 409, 'PASSWORD_EMAIL_UNAVAILABLE');
        await expect(ui.unavailable).toBeVisible();
        await expect(ui.action).toHaveCount(0);
        await expect(ui.tryAgain).toHaveCount(0);
        expect(passwordEmailsTo(directory, email).length, 'nothing captured to the address').toBe(0);
        expect(sendOutcomeRows(orderIdOf(trackingNumber)).count, 'no outcome row').toBe(0);
      });

      await test.step('checkout has no email field, and the placed view has the password and no button', async () => {
        await expectOptionsOff(await openGuestCheckoutAfterOptions(page, seeded));
        await expect(checkoutUi(page).email).toHaveCount(0);
        await fillRecipient(checkoutUi(page), syntheticRecipient());
        const answered = placementResponseWhere(page);
        await checkoutUi(page).placeOrder.click();
        await expectPlacementResponse(await answered, { status: 201, guest: true, passwordEmail: false });
        await expect(checkoutUi(page).passwordCode).toHaveCount(1);
        await expect(ui.action).toHaveCount(0);
      });

      await test.step('a Moderator has no Store settings link and the page refuses like other /admin pages', async () => {
        await inNewContext(browser, async (staff) => {
          await signedInModerator(staff);
          const settings = guestEmailSettingsUi(staff);
          await expect(settings.staffHomeLink).toHaveCount(0);
          await staff.goto(guestEmailRoutes.settingsPage);
          await expect(settings.alerts.filter({ hasText: adminOnlyPattern })).toBeVisible();
          await expect(settings.checkbox).toHaveCount(0);
          await expect(settings.save).toHaveCount(0);
        });
      });
    });
  } finally {
    await setting.session.dispose();
    await setting.http.dispose();
  }
});

emailTest('E2E-32-21 the email field, the email button and the settings page work by keyboard at 375 and 1280 px', {
  tag: ['@t32', '@t32-T7', '@a11y', '@compat'],
}, async ({ page, browser, actors, playwright }) => {
  test.setTimeout(300_000);
  const admin = await actors('admin');
  const seeded = await seedGuestEmailProduct(admin);
  const setting = await settingAdmin(playwright);
  const ui = checkoutUi(page);
  const action = passwordEmailUi(page);
  try {
    for (const width of [375, 1280] as const) {
      await page.setViewportSize({ width, height: 800 });
      await withGuestEmailOption(setting.session, true, async () => {
        await test.step(`checkout at ${width} px: the labelled optional email field, its linked error and focus`, async () => {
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

        await test.step(`placed view at ${width} px: Email it to me follows Copy; outcomes are announced with text`, async () => {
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
        await test.step(`settings at ${width} px: labelled checkbox with help, Save by keyboard, saved announced`, async () => {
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
              // Ticket 38 puts the cutoff card and its Change history first, which moves this card below the 800 px
              // first view: Save cutoff is the first view's primary action, and this card's checkbox and Save still
              // fit in one view.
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
    }
  } finally {
    await setting.session.dispose();
    await setting.http.dispose();
  }
});

test.describe('in a browser outside Asia/Dhaka', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('E2E-30-01 a guest opens one of two Orders with its own pair, reloads, goes Back and Forward, and tracks another', {
    tag: ['@t30', '@t30-T5', '@smoke', '@cross-25-30'],
  }, async ({ page, actors, playwright }) => {
    test.setTimeout(240_000);
    const admin = await actors('admin');
    const category = await createCategory(admin, `Track ${token()}`);
    const p = await seedCartProduct(admin, category.id, `${word()} tracked`, '21.00');
    const q = await seedCartProduct(admin, category.id, `${word()} other`, '13.00');
    const mobile = syntheticMobile();
    const recorded = recordPage(page);
    const checkout = checkoutUi(page);
    const ui = trackingUi(page);
    const titles: string[] = [];
    const keepTitle = async () => { titles.push(await page.title()); };

    await test.step('/track/order without access shows the notice and the form in place, before and after a reload', async () => {
      for (const [load, when] of [[() => page.goto(guestTrackingRoutes.orderPage), 'opened'],
        [() => page.reload(), 'reloaded']] as const) {
        const read = trackingResponseWhere(page, isCurrentRequest);
        await load();
        expect((await read).status(), `the read answers 401 (${when})`).toBe(401);
        await expectAccessNotice(page);
        expect((await ui.main.innerText()).includes(p.name), `no Order data (${when})`).toBe(false);
      }
      expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'the browser runs in Los Angeles')
        .toBe('America/Los_Angeles');
    });

    const a = { trackingNumber: '', password: '', placedAt: '' };
    await test.step('a guest places A with mobile M in the browser; the Order placed view has no tracking link', async () => {
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(p.name), p.name);
      await openCart(page);
      await openCheckoutByLink(page);
      await ready(checkout, { items: '21.00' });
      await fillRecipient(checkout, syntheticRecipient({ mobile }));
      const answered = placementResponseWhere(page);
      await checkout.placeOrder.click();
      const placed = await expectPlacementResponse(await answered, { status: 201, guest: true });
      await expect(checkout.placedHeading).toBeVisible();
      Object.assign(a, { trackingNumber: (await checkout.trackingCode.innerText()).trim(),
        password: (await checkout.passwordCode.innerText()).trim(), placedAt: placed.order.placedAt });
      expect(a.trackingNumber === placed.order.trackingNumber, 'the view shows A\'s Tracking Number').toBe(true);
      expect(a.password === placed.guestPassword, 'the view shows A\'s password').toBe(true);
      await expect(mainTrackingLinks(page), 'no tracking link on the guest Order placed view').toHaveCount(0);
      await keepTitle();
    });

    const b = await test.step('B (Q × 2, mobile M) is placed through the API in another context', () =>
      placeGuestOrderThroughApi(playwright, [{ productId: q.id, quantity: 2 }], syntheticRecipient({ mobile })));
    const [storedA] = storedOrders({ trackingNumbers: [a.trackingNumber] });
    const [storedB] = storedOrders({ trackingNumbers: [b.trackingNumber] });
    const snapshots = orderSnapshot([a.trackingNumber, b.trackingNumber]);
    expect(snapshots.map((order) => order.customerUsername), 'A and B are guest Orders').toEqual([null, null]);

    await test.step('the header Track order link opens an empty /track; placement granted no access', async () => {
      await recorded.settled();
      const callsFrom = recorded.calls.length;
      await ui.headerLink.click();
      await expectEmptyForm(page);
      await expect(page, 'the /track title').toHaveTitle(pageTitle(guestTrackingCopy.title));
      await keepTitle();
      await recorded.settled();
      expect(trackingCalls(recorded.calls, callsFrom), 'no lookup or GET current was sent').toEqual([]);
    });

    let viewText = '';
    await test.step('A with B\'s password fails and leaves nothing behind after a reload', async () => {
      await expectRefusedTrack(await trackOrder(page, a.trackingNumber, b.password), 401);
      await expect(ui.alertWith(guestTrackingCopy.mismatch)).toBeVisible();
      await expect(page).toHaveURL(guestTrackingRoutes.formPage);
      expect(await ui.trackingNumber.inputValue() === a.trackingNumber, 'the Tracking Number is kept').toBe(true);
      await expectEmptyValue(ui.password, 'the password is cleared');
      await expect(ui.lines).toHaveCount(0);
      expect(holdsAny(await ui.main.innerText(), [p.name, q.name]), 'nothing of A or B shows').toBe(false);
      await keepTitle();

      await page.reload();
      await expectEmptyForm(page);
      await expect(ui.alert).toHaveCount(0);
      expect(holdsAny(await browserStoreText(page),
        [a.trackingNumber, ...secretForms(a.password), ...secretForms(b.password)]), 'no form value is stored').toBe(false);
    });

    await test.step('A\'s pair in lower case without hyphens opens A, in Dhaka time', async () => {
      const answer = await trackOrder(page, a.trackingNumber.toLowerCase(), a.password.toLowerCase().replace(/-/g, ''));
      await expectTracked(answer, storedA, a.placedAt);
      // Dhaka is 13–14 hours ahead of Los Angeles, so the Dhaka text cannot equal the Los Angeles one.
      await expectTrackedView(page, storedA, a.placedAt);
      await expect(page, 'the /track/order title').toHaveTitle(pageTitle(guestTrackingCopy.orderTitle));
      await expect(ui.placedTime).toHaveAttribute('datetime', a.placedAt);
      await expect(ui.lines).toHaveCount(1);
      await expect(ui.line(p.name)).toBeVisible();
      expect(await ui.disclosure.evaluate((element) => (element as HTMLDetailsElement).open), 'closed on arrival').toBe(false);
      await ui.disclosureSummary.click();
      await expectTextHolds(ui.disclosure, `${storedA.recipientName} · ${storedA.mobile}`, 'A\'s recipient and mobile');
      await expectTextHolds(ui.disclosure, `${storedA.addressLine}, ${storedA.city}`, 'A\'s address');
      await expect(ui.disclosure).toContainText(formatDateTime(a.placedAt));
      await keepTitle();
      viewText = await ui.main.innerText();
    });

    await test.step('a reload keeps A after a 200 read and no lookup; Back shows the empty form; Forward shows A', async () => {
      await recorded.settled();
      const callsFrom = recorded.calls.length;
      const reread = trackingResponseWhere(page, isCurrentRequest);
      await page.reload();
      expect((await reread).status(), 'the read after the reload').toBe(200);
      await expectTrackedView(page, storedA, a.placedAt);
      await ui.disclosureSummary.click();
      expect(await ui.main.innerText() === viewText, 'A is unchanged after the reload').toBe(true);
      await recorded.settled();
      expect(trackingCalls(recorded.calls, callsFrom).filter((call) => call.path === guestTrackingRoutes.lookup),
        'no lookup on reload').toEqual([]);

      await page.goBack();
      await expectEmptyForm(page);
      const forward = trackingResponseWhere(page, isCurrentRequest);
      await page.goForward();
      expect((await forward).status(), 'the read after Forward').toBe(200);
      await expectTrackedView(page, storedA, a.placedAt);
      await keepTitle();
    });

    await test.step('Track another order ends access; the form in place on /track/order then shows only B', async () => {
      await endTracking(page);
      await keepTitle();
      const read = trackingResponseWhere(page, isCurrentRequest);
      await page.goto(guestTrackingRoutes.orderPage);
      expect((await read).status(), 'no access after Track another order').toBe(401);
      await expectAccessNotice(page);
      await recorded.settled();
      const urlsFrom = recorded.urls.length;
      await expectTracked(await trackOrder(page, b.trackingNumber, b.password), storedB, b.placedAt);
      await expectTrackedView(page, storedB, b.placedAt);
      expect(recorded.urls.slice(urlsFrom).some((url) => new URL(url).pathname === guestTrackingRoutes.formPage),
        'no navigation to /track').toBe(false);
      await expect(ui.line(q.name)).toContainText(orderHistoryCopy.lineMeta(q.saleUnit, 2, '৳'));
      expect((await ui.main.innerText()).includes(p.name), 'no text of A\'s line remains').toBe(false);
      expect(await accessCookie(page.context()) !== null, 'B\'s access is held').toBe(true);
      await keepTitle();
    });

    await test.step('no URL, title or console message holds a Tracking Number or password; A and B are unchanged', async () => {
      await recorded.settled();
      const secrets = [a.trackingNumber, b.trackingNumber, ...secretForms(a.password), ...secretForms(b.password)];
      const scanned = [
        ...recorded.urls.map(urlScanText),
        ...recorded.calls.map((call) => urlScanText(`${apiUrl}${call.path}${call.query}`)),
        ...titles, ...recorded.console,
      ];
      expect(scanned.some((text) => holdsAny(text, secrets)), 'no URL, title or console line holds a credential').toBe(false);
      expectSame(orderSnapshot([a.trackingNumber, b.trackingNumber]), snapshots, 'A and B are unchanged');
    });
  });
});

test('E2E-30-11 crossed, wrong, unknown and account pairs look the same, and so does the sixth attempt', {
  tag: ['@chrome-only', '@t30', '@t30-T6', '@security', '@cross-25-30', '@cross-33-30'],
}, async ({ page, actors, api, playwright }) => {
  test.setTimeout(240_000);
  const admin = await actors('admin');
  const category = await createCategory(admin, `Enumerate ${token()}`);
  const p = await seedCartProduct(admin, category.id, `${word()} enumerate`, '14.00');
  const lines = [{ productId: p.id, quantity: 1 }];
  const mobile = syntheticMobile();
  const a = await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient({ mobile }));
  const b = await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient({ mobile }));
  const k = await registerThroughApi(api);
  const c = (await placeAccountOrderThroughApi(api, k, lines, syntheticRecipient())).order.trackingNumber;
  const u = unknownTrackingNumber();
  const wrongs = Array.from({ length: 9 }, () => otherCode(a.password));
  const [storedB] = storedOrders({ trackingNumbers: [b.trackingNumber] });
  const absent = [a.trackingNumber, b.trackingNumber, c, u, ...secretForms(a.password), ...secretForms(b.password)];
  const ui = trackingUi(page);
  const refusals: Record<string, unknown>[] = [];

  /** One refused lookup through the page: no cookie; its body (without `requestId`) holds no private value. */
  const refused = async (trackingNumber: string, password: string, status: 401 | 429) => {
    const answer = await trackOrder(page, trackingNumber, password);
    await expectRefusedTrack(answer, status);
    const text = await answer.lookup.text();
    expect(absent.some((value) => text.includes(value)), 'the refusal holds no private value').toBe(false);
    const body = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(body).sort(), 'the bounded envelope').toEqual(['code', 'message', 'requestId']);
    expect(body.code, 'the refusal code').toBe(status === 401 ? 'AUTHENTICATION_FAILED' : 'TOO_MANY_ATTEMPTS');
    await expect(ui.alertWith(status === 401 ? guestTrackingCopy.mismatch : guestTrackingCopy.tooManyAttempts))
      .toBeVisible();
    await expect(page).toHaveURL(guestTrackingRoutes.formPage);
    expect(await accessCookie(page.context()) === null, 'no cookie is set').toBe(true);
    delete body.requestId;
    return body;
  };
  /** The sixth attempt's page: the limit alert only, both values kept and no Order. */
  const expectLimitedPage = async (trackingNumber: string, password: string) => {
    await expect(ui.alertWith(guestTrackingCopy.mismatch)).toHaveCount(0);
    await expect(ui.lines, 'no Order shows').toHaveCount(0);
    expect(await ui.trackingNumber.inputValue() === trackingNumber, 'the Tracking Number is kept').toBe(true);
    expect(await ui.password.inputValue() === password, 'the password is kept').toBe(true);
  };

  let limited: Record<string, unknown> = {};
  await test.step('crossed, wrong, unknown and account pairs get one identical answer on the page', async () => {
    await page.goto(guestTrackingRoutes.formPage);
    for (const [index, pair] of [
      [a.trackingNumber, b.password], [b.trackingNumber, a.password], [a.trackingNumber, wrongs[0]],
      [u, a.password], [c, a.password],
    ].entries()) {
      refusals.push(await refused(pair[0], pair[1], 401));
      if (index === 0) await expect(ui.alert, 'the first alert has focus').toBeFocused();
    }
    for (const [index, body] of refusals.entries()) {
      expect(body, `refusal ${index} equals the first apart from requestId`).toEqual(refusals[0]);
    }
  });

  await test.step('A: after five wrong attempts the correct pair is 429', async () => {
    for (const wrong of wrongs.slice(1, lookupAttemptLimit - 1)) await refused(a.trackingNumber, wrong, 401);
    limited = await refused(a.trackingNumber, a.password, 429);
    await expectLimitedPage(a.trackingNumber, a.password);
  });

  await test.step('the unknown Tracking Number is limited the same way (no existence signal)', async () => {
    for (const wrong of wrongs.slice(4, 8)) await refused(u, wrong, 401);
    const unknown = await refused(u, wrongs[8], 429);
    expectSame(unknown, limited, 'the unknown Tracking Number\'s 429 equals A\'s apart from requestId');
    await expectLimitedPage(u, wrongs[8]);
  });

  await test.step('positive control: B still opens, and no wrong password is stored in any table', async () => {
    await expectTracked(await trackOrder(page, b.trackingNumber, b.password), storedB, b.placedAt);
    await expectTrackedView(page, storedB, b.placedAt);
    expect(tablesContaining(wrongs.flatMap(secretForms)), 'no wrong password is stored').toEqual([]);
  });
});

test('E2E-30-16 the Tracking Number and password stay out of URLs, storage, titles, console, cached documents and the log', {
  tag: ['@t30', '@t30-T6', '@security'],
}, async ({ page, browser, actors, playwright }) => {
  test.setTimeout(240_000);
  const logOffset = statSync(apiLogPath).size;
  const recorded = recordPage(page);
  const writes = await watchStorageWrites(page);
  const admin = await actors('admin');
  const category = await createCategory(admin, `Private ${token()}`);
  const p = await seedCartProduct(admin, category.id, `${word()} private`, '12.00');
  const q = await seedCartProduct(admin, category.id, `${word()} hidden`, '8.00');
  const recipient = syntheticRecipient();
  const g = await placeGuestOrderThroughApi(playwright,
    [{ productId: p.id, quantity: 1 }, { productId: q.id, quantity: 3 }], recipient);
  const [stored] = storedOrders({ trackingNumbers: [g.trackingNumber] });
  const orderId = orderIdOf(g.trackingNumber);
  const ui = trackingUi(page);
  const credentials = [g.trackingNumber, orderId, ...secretForms(g.password)];
  const forms = [...credentials, ...secretForms(g.password).flatMap(encodedForms), ...encodedForms(g.trackingNumber)];
  const recipientValues = [recipient.recipientName, recipient.mobile, recipient.addressLine];
  const privateValues = [...new Set([...forms, ...recipientValues, p.name, q.name])];
  const samples: string[] = [];
  const titles: string[] = [];
  const sample = async () => {
    samples.push(await browserStoreText(page));
    titles.push(await page.title());
  };
  const documents: Response[] = [];
  let lookupRequestId = '';
  let cookieValue = '';

  await test.step('a wrong lookup, then G\'s pair; the disclosure, a reload, Back and Forward', async () => {
    documents.push((await page.goto(guestTrackingRoutes.formPage))!);
    await sample();
    await expectRefusedTrack(await trackOrder(page, g.trackingNumber, otherCode(g.password)), 401);
    const answer = await trackOrder(page, g.trackingNumber, g.password);
    await expectTracked(answer, stored, g.placedAt);
    lookupRequestId = answer.lookup.headers()['x-request-id'] ?? '';
    expect((await answer.current!.text()).includes(orderId), 'the GET current body holds no Order id').toBe(false);
    for (const response of [answer.lookup, answer.current!]) {
      expect(response.headers()['cache-control'] ?? '', 'API answers are no-store').toMatch(/(^|[\s,])no-store($|[\s,])/);
    }
    await ui.disclosureSummary.click();
    await expectTextHolds(ui.disclosure, recipient.addressLine, 'the address');
    await sample();
    const cookie = await accessCookie(page.context());
    expect(cookie !== null && cookie.httpOnly && cookie.sameSite === 'Strict', 'the access cookie is HttpOnly, Strict')
      .toBe(true);
    cookieValue = cookie!.value;
    expect(holdsAny(cookieValue, [g.trackingNumber, ...secretForms(g.password), ...recipientValues]),
      'the cookie holds no Tracking Number, password or recipient value').toBe(false);
    expect(await page.evaluate(() => document.cookie).then((text) => text.includes(guestAccessCookieName)),
      'page scripts cannot read the access cookie').toBe(false);
    const reread = trackingResponseWhere(page, isCurrentRequest);
    documents.push((await page.reload())!);
    expect((await reread).status(), 'the read after the reload').toBe(200);
    await page.goBack();
    await expect(page).toHaveURL(guestTrackingRoutes.formPage);
    await sample();
    await page.goForward();
    await expectTrackedView(page, stored, g.placedAt);
  });

  await test.step('Track another order ends access; /track/order then shows the notice', async () => {
    const ended = await endTracking(page);
    expect(ended.headers()['cache-control'] ?? '', 'DELETE current is no-store').toMatch(/(^|[\s,])no-store($|[\s,])/);
    await page.goto(guestTrackingRoutes.orderPage);
    await expectAccessNotice(page);
    await sample();
  });

  await test.step('both HTML documents are no-store; the server HTML and a fresh context hold no G data', async () => {
    for (const document of documents) {
      expect(document.headers()['cache-control'] ?? '', `${new URL(document.url()).pathname} is no-store`)
        .toMatch(/(^|[\s,])no-store($|[\s,])/);
    }
    const html = await serverHtml(browser, guestTrackingRoutes.orderPage);
    expect(holdsAny(html.html, privateValues), 'the server-rendered /track/order holds no G data').toBe(false);
    await inNewContext(browser, async (other) => {
      const read = trackingResponseWhere(other, isCurrentRequest);
      await other.goto(guestTrackingRoutes.orderPage);
      expect((await read).status(), 'a fresh context has no access').toBe(401);
      await expectAccessNotice(other);
      expect(holdsAny(await other.locator('body').innerText(), privateValues), 'no shared cache').toBe(false);
    });
  });

  await test.step('without JavaScript the form posts nothing to a URL and nothing reaches the API', async () => {
    const noScript = await browser.newContext({ baseURL: frontendUrl, javaScriptEnabled: false });
    try {
      const plain = await noScript.newPage();
      const apiRequests: string[] = [];
      plain.on('request', (request) => { if (request.url().startsWith(apiUrl)) apiRequests.push(request.method()); });
      await plain.goto(guestTrackingRoutes.formPage);
      const plainUi = trackingUi(plain);
      await plainUi.trackingNumber.fill(g.trackingNumber);
      await plainUi.password.fill(g.password);
      const posted = plain.waitForRequest((request) => request.method() === 'POST'
        && new URL(request.url()).pathname === guestTrackingRoutes.formPage);
      await plainUi.track.click();
      const request = await posted;
      expect(new URL(request.url()).search, 'the submit URL has no query').toBe('');
      expect(holdsAny(request.postData() ?? '', [g.trackingNumber, ...secretForms(g.password), ...forms]),
        'the submit carries neither value (nameless inputs)').toBe(false);
      await plain.waitForLoadState();
      expect(new URL(plain.url()).search, 'the page lands on no URL with a query').toBe('');
      expect(apiRequests, 'no request from the page reached the API').toEqual([]);
    } finally {
      await noScript.close();
    }
  });

  await test.step('no URL, title, console line, history state, stored value or storage write holds G\'s data', async () => {
    await recorded.settled();
    const scanned = [
      ...recorded.urls.map(urlScanText),
      ...recorded.calls.map((call) => urlScanText(`${apiUrl}${call.path}${call.query}`)),
      ...titles, ...recorded.console, ...writes.map((write) => `${write.key}=${write.value}`),
    ];
    expect(scanned.some((text) => holdsAny(text, privateValues)), 'no URL, title, console line or write holds G data')
      .toBe(false);
    // The access cookie carries the Order UUID inside its signed payload by design; the stored text is scanned for
    // everything else, and for the id in clear.
    expect(samples.some((text) => holdsAny(text, privateValues)), 'no browser store sample holds G data').toBe(false);
  });

  await test.step('the API log slice holds the lookup status line and none of G\'s values', async () => {
    let slice = '';
    await expect.poll(() => {
      const log = readFileSync(apiLogPath);
      slice = completeLogLines(log.subarray(logOffset).toString('utf8'));
      return hasStatusLog(slice, lookupRequestId, 204);
    }, { message: 'the lookup status line is logged', timeout: 15_000 }).toBe(true);
    expect(holdsAny(slice, [...privateValues, cookieValue]), 'the API log holds no G value or cookie').toBe(false);
    expect(tablesContaining(secretForms(g.password)), 'only the verifier is stored').toEqual([]);
  });
});

test('E2E-30-14 a second tab replaces the opened Order, and the first tab shows exactly that one after a reload', {
  tag: ['@chrome-only', '@t30', '@t30-T6', '@security'],
}, async ({ page, actors, playwright }) => {
  test.setTimeout(180_000);
  const admin = await actors('admin');
  const category = await createCategory(admin, `Scope ${token()}`);
  const p = await seedCartProduct(admin, category.id, `${word()} scoped`, '10.00');
  const q = await seedCartProduct(admin, category.id, `${word()} second`, '12.00');
  const a = await placeGuestOrderThroughApi(playwright, [{ productId: p.id, quantity: 1 }], syntheticRecipient());
  const b = await placeGuestOrderThroughApi(playwright, [{ productId: q.id, quantity: 2 }], syntheticRecipient());
  const [storedA] = storedOrders({ trackingNumbers: [a.trackingNumber] });
  const [storedB] = storedOrders({ trackingNumbers: [b.trackingNumber] });
  const tab2 = await page.context().newPage();

  await page.goto(guestTrackingRoutes.formPage);
  await expectTracked(await trackOrder(page, a.trackingNumber, a.password), storedA, a.placedAt);
  await tab2.goto(guestTrackingRoutes.formPage);
  await expectTracked(await trackOrder(tab2, b.trackingNumber, b.password), storedB, b.placedAt);
  await expectTrackedView(page, storedA, a.placedAt);
  const read = trackingResponseWhere(page, isCurrentRequest);
  await page.reload();
  expect((await read).status(), 'tab 1 reads the slot').toBe(200);
  await expectTrackedView(page, storedB, b.placedAt);
  expect((await trackingUi(page).main.innerText()).includes(p.name), 'no A text in tab 1').toBe(false);
  await tab2.close();
});

test('E2E-30-21 tracking works by keyboard with labels and focus at 320 and 1280 px', {
  tag: ['@t30', '@t30-T7', '@a11y', '@compat'],
}, async ({ page, actors, api, playwright }) => {
  test.setTimeout(300_000);
  const admin = await actors('admin');
  const category = await createCategory(admin, `Keys ${token()}`);
  const p = await seedCartProduct(admin, category.id, `${word()} keys`, '18.00');
  const q = await seedCartProduct(admin, category.id, `${word()} more`, '7.00');
  const g = await placeGuestOrderThroughApi(playwright,
    [{ productId: p.id, quantity: 1 }, { productId: q.id, quantity: 2 }], syntheticRecipient());
  const [stored] = storedOrders({ trackingNumbers: [g.trackingNumber] });
  const k = await registerThroughApi(api);
  const ui = trackingUi(page);
  const lookups: string[] = [];
  page.on('request', (request) => {
    if (isLookupRequest(new URL(request.url()), request.method())) lookups.push(request.method());
  });

  await page.setViewportSize({ width: 320, height: 800 });
  const h = await test.step('H is placed through browser checkout at 320 px; its Order placed view has no tracking link',
    async () => {
      const placed = await placeGuestOrderInBrowser(page, category.id, p, syntheticRecipient());
      await expect(mainTrackingLinks(page), 'no tracking link on the guest Order placed view').toHaveCount(0);
      return placed;
    });
  const accent = await accentColour(page);

  await test.step('320 px keyboard: Tab to the header Track order link and press Enter; the h1 has focus', async () => {
    await page.goto('/');
    await tabTo(page, ui.headerLink);
    expect(await outlineColour(ui.headerLink), 'amber focus ring on Track order').toBe(accent);
    await page.keyboard.press('Enter');
    await expectEmptyForm(page);
    await expect(ui.formHeading, 'the /track h1 has focus on arrival').toBeFocused();
  });

  await test.step('the fields are labelled, autocomplete is off, the password is masked; the support line replaces Forgot password',
    async () => {
      for (const [field, label] of [[ui.trackingNumber, guestTrackingCopy.trackingNumberLabel],
        [ui.password, guestTrackingCopy.passwordLabel]] as const) {
        await expect(ui.main.locator('label').filter({ hasText: label }).first(), `the ${label} label is visible`)
          .toBeVisible();
        await expect(field).toHaveAttribute('autocomplete', 'off');
      }
      await expect(ui.password).toHaveAttribute('type', 'password');
      await expect(ui.lostPassword).toBeVisible();
      await expect(ui.forgotPassword, 'no Forgot password? link while Ticket 31 is on hold').toHaveCount(0);
      await tabTo(page, ui.myOrders);
      expect(await outlineColour(ui.myOrders), 'amber focus ring on My orders').toBe(accent);
      await expect(ui.myOrders).toHaveAttribute('href', '/account/orders');
      await measure(page, 'the form', () => [ui.track]);
    });

  await test.step('Enter on the empty form sends nothing, marks both fields and focuses the Tracking Number', async () => {
    await tabTo(page, ui.trackingNumber);
    const before = lookups.length;
    await page.keyboard.press('Enter');
    await expectFieldError(ui.trackingNumber, guestTrackingCopy.trackingNumberInvalid);
    await expectFieldError(ui.password, guestTrackingCopy.passwordInvalid);
    await expect(ui.trackingNumber).toBeFocused();
    await expect(ui.alertWith(guestTrackingCopy.mismatch), 'the mismatch alert is not used for blank input').toHaveCount(0);
    expect(lookups.length, 'no lookup for a blank form').toBe(before);
  });

  await test.step('a wrong password by keyboard shows the mismatch alert', async () => {
    await page.keyboard.type(g.trackingNumber);
    await tabTo(page, ui.password);
    await page.keyboard.type(otherCode(g.password));
    const looked = trackingResponseWhere(page, isLookupRequest);
    await page.keyboard.press('Enter');
    expect((await looked).status(), 'the wrong pair').toBe(401);
    await expect(ui.alertWith(guestTrackingCopy.mismatch)).toBeVisible();
    await measure(page, 'the mismatch state', () => [ui.track]);
  });

  await test.step('the right pair by keyboard opens G with focus on its h1; the disclosure opens by keyboard', async () => {
    await tabTo(page, ui.password);
    await page.keyboard.type(g.password);
    const looked = trackingResponseWhere(page, isLookupRequest);
    const read = trackingResponseWhere(page, isCurrentRequest);
    await page.keyboard.press('Enter');
    await expectOpened(await looked);
    expect((await read).status(), 'the read').toBe(200);
    await expectTrackedView(page, stored, g.placedAt);
    await expectTrackingHeading(page, g.trackingNumber);
    await expect(ui.heading, 'the Order h1 has focus on arrival').toBeFocused();
    await expect(ui.chip, 'status is text, not colour alone').toHaveText(orderHistoryCopy.statusPlaced);
    await tabTo(page, ui.disclosureSummary);
    expect(await outlineColour(ui.disclosureSummary), 'amber focus ring on the disclosure').toBe(accent);
    await page.keyboard.press('Enter');
    expect(await ui.disclosure.evaluate((element) => (element as HTMLDetailsElement).open), 'opened by keyboard').toBe(true);
    await measure(page, 'the Order view with the disclosure open', () => [ui.disclosureSummary, ui.trackAnother]);
    expect(await textLines(ui.heading), 'the Tracking Number on one line at 320 px').toBe(1);
    await tabTo(page, ui.trackAnother);
    expect(await outlineColour(ui.trackAnother), 'amber focus ring on Track another order').toBe(accent);
  });

  await test.step('Track another order by keyboard, then /track/order shows the notice in place', async () => {
    await expect(ui.trackAnother).toBeFocused();
    const ended = trackingResponseWhere(page, isEndRequest);
    await page.keyboard.press('Enter');
    expect((await ended).status(), 'DELETE current').toBe(204);
    await expectEmptyForm(page);
    const read = trackingResponseWhere(page, isCurrentRequest);
    await page.goto(guestTrackingRoutes.orderPage);
    expect((await read).status(), 'no access').toBe(401);
    await expectAccessNotice(page);
    await measure(page, 'the in-place notice', () => [ui.track]);
  });

  await test.step('the attempt after the limit by keyboard shows the limit alert', async () => {
    const http = await playwright.request.newContext({ baseURL: apiUrl });
    try {
      const spend = trackingApi(http);
      for (let attempt = 0; attempt < lookupAttemptLimit; attempt += 1) {
        const response = await spend.lookup({ trackingNumber: h.trackingNumber, password: otherCode(h.password) });
        expect(response.status(), `spent attempt ${attempt + 1}`).toBe(401);
      }
    } finally {
      await http.dispose();
    }
    await page.goto(guestTrackingRoutes.formPage);
    await expect(ui.formHeading).toBeFocused();
    await tabTo(page, ui.trackingNumber);
    await page.keyboard.type(h.trackingNumber);
    await tabTo(page, ui.password);
    await page.keyboard.type(h.password);
    const looked = trackingResponseWhere(page, isLookupRequest);
    await page.keyboard.press('Enter');
    expect((await looked).status(), 'the sixth attempt').toBe(429);
    await expect(ui.alertWith(guestTrackingCopy.tooManyAttempts)).toBeVisible();
    await measure(page, 'the limit state', () => [ui.track]);
  });

  await test.step('My orders\' Track it here link is keyboard-reachable with the amber ring and leads to /track', async () => {
    await signInWithCart(page, k);
    const body = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
    expect(body.totalItems, 'K has no Orders').toBe(0);
    await tabTo(page, guestPromptLink(page));
    expect(await outlineColour(guestPromptLink(page)), 'amber focus ring on Track it here').toBe(accent);
    await expect(guestPromptLink(page)).toHaveAttribute('href', guestTrackingRoutes.formPage);
    expect(await horizontalOverflow(page), 'My orders has no overflow at 320 px').toBe(0);
  });
});
