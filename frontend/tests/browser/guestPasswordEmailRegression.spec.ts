import { readFileSync, statSync } from 'node:fs';
import type { Browser, Page } from '@playwright/test';
import { holdNext, loseFirstResponse, recordPage } from './accountRecoverySupport';
import { apiStaff, apiSuperAdmin, changeRole, findUser } from './apiSession';
import { expect } from './catalogSupport';
import {
  checkoutCopy, checkoutUi, fillRecipient, isPlacementRequest, loseCheckoutAnswer, orderIdOf, placementResponseWhere,
  secretForms, stubClipboard, syntheticRecipient, tablesContaining,
} from './checkoutSupport';
import { regenerateFresh } from './guestPasswordSupport';
import {
  adminOnlyPattern, captureDirectory, expectGuestEmailError, expectSendResult, fulfillSendOutcome, guestEmailRoutes,
  guestEmailSettingsUi, isPasswordEmailRequest, openGuestCheckout, passwordEmailsTo, passwordEmailUi, pressSend,
  readGuestEmailOption, recordSends, seedGuestEmailProduct, sendOutcomeRows, settingAdmin, syntheticCheckoutEmail, test,
  verifierFingerprint, withGuestEmailOption, type GuestEmailProduct,
} from './guestPasswordEmailSupport';
import {
  browserStoreText, credentialVersion, expectRefusedTrack, expectTracked, guestTrackingRoutes, placeGuestOrderInBrowser,
  trackOrder, type BrowserPlacement,
} from './guestTrackingSupport';
import { capturedMessages, parseCapturedMessage } from './notificationStatus';
import { holdsAny } from './orderHistorySupport';
import { storedOrderOf } from './staffOrdersSupport';
import { completeLogLines, hasStatusLog } from './storefrontSupport';
import { registerThroughApi, signedInAdmin, signedInModerator, signIn } from './support';
import { apiLogPath, apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 32 T6 regression, security and recovery specs (E2E-32-10 to 15, browser halves; the API halves of 10, 14 and
 * 15 are in `guestPasswordEmailApi.spec.ts`) against the real jar, PostgreSQL, the `capture` provider and the built Next
 * server. Each test places its own guest Orders with fresh synthetic mobiles and `example.test` emails, runs every
 * option change inside `withGuestEmailOption`, and the file's `test` turns the option off afterwards. No password,
 * Tracking Number, mobile or email is written to a title, log or assertion message: comparisons are booleans.
 *
 * Written test-first on 2026-12-09. Before the feature each test fails at its first positive control: the setting route
 * does not answer `200`.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t32', '@t32-T6', ...extra] });
const expiredStatus = 'Your session has expired. Please sign in again.';

/** A guest Order with a fresh checkout email placed in the browser; the page ends on the placed view. */
async function placeEmailOrder(page: Page, seeded: GuestEmailProduct):
  Promise<BrowserPlacement & { email: string; mobile: string; orderId: string }> {
  const recipient = syntheticRecipient({ email: syntheticCheckoutEmail() });
  const placed = await placeGuestOrderInBrowser(page, seeded.categoryId, seeded.product, recipient);
  await expect(passwordEmailUi(page).action, 'the email action is offered').toBeVisible();
  return { ...placed, email: recipient.email!, mobile: recipient.mobile, orderId: orderIdOf(placed.trackingNumber) };
}

/** Routes the page's sends (CORS preflights pass) to `handle`; returns the unroute call. */
async function routeSends(page: Page, handle: Parameters<Page['route']>[1]): Promise<() => Promise<void>> {
  const matches = (url: URL) => isPasswordEmailRequest(url, 'POST');
  await page.route(matches, async (route, request) => {
    if (request.method() !== 'POST') return route.fallback();
    return handle(route, request);
  });
  return () => page.unroute(matches);
}

/** The page's next send that fails in the browser (aborted or lost); start it before the press. */
function sendFailedWhere(page: Page): Promise<unknown> {
  return page.waitForEvent('requestfailed',
    { predicate: (request) => isPasswordEmailRequest(new URL(request.url()), request.method()), timeout: 30_000 });
}

/**
 * After a send failed in the browser: Try again is enabled and not busy again (the component has settled), and only the
 * uncertain warn shows.
 */
async function expectSettledUncertain(ui: ReturnType<typeof passwordEmailUi>): Promise<void> {
  await expect(ui.tryAgain).toBeEnabled();
  await expect(ui.tryAgain).not.toHaveAttribute('aria-busy', 'true');
  await expect(ui.unknown).toBeVisible();
  for (const other of [ui.failed, ui.unavailable, ui.sent]) await expect(other).toHaveCount(0);
}

/** Runs `check` on a page of a fresh browser context, then closes the context. */
async function inFreshContext(browser: Browser, check: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ baseURL: frontendUrl });
  try {
    await check(await context.newPage());
  } finally {
    await context.close();
  }
}

test.describe('E2E-32-10 a credential replaced by Ticket 45 refuses the send (browser half)', () => {
  test('E2E-32-10 after a staff regeneration the displayed password cannot be emailed; nothing rotates further',
    t6('@security', '@cross-45-32', '@cross-30-32'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const seeded = await seedGuestEmailProduct(admin);
      const setting = await settingAdmin(playwright);
      const moderator = await apiStaff(api, 'MODERATOR');
      try {
        await withGuestEmailOption(setting.session, true, async () => {
          const g = await placeEmailOrder(page, seeded);
          expect(credentialVersion(g.trackingNumber), 'version 1 at placement').toBe(1);
          const { password: p1 } = await regenerateFresh(moderator.session, g.orderId, 1);
          expect(credentialVersion(g.trackingNumber), 'version 2 after the regeneration').toBe(2);

          await test.step('pressing Email it to me with the old password: 401, the unavailable warn, no button', async () => {
            const ui = passwordEmailUi(page);
            await expectGuestEmailError(await pressSend(page), 401, 'AUTHENTICATION_FAILED', [g.password, g.email]);
            await expect(ui.unavailable).toBeVisible();
            await expect(ui.tryAgain).toHaveCount(0);
            await expect(ui.action).toHaveCount(0);
            expect(passwordEmailsTo(captureDirectory(), g.email).length, 'nothing captured').toBe(0);
            expect(sendOutcomeRows(g.orderId).count, 'no outcome row').toBe(0);
            expect(credentialVersion(g.trackingNumber), 'no further rotation').toBe(2);
          });

          await test.step('/track refuses the old password and opens with the staff-issued one', async () => {
            await page.goto(guestTrackingRoutes.formPage);
            await expectRefusedTrack(await trackOrder(page, g.trackingNumber, g.password), 401);
            await expectTracked(await trackOrder(page, g.trackingNumber, p1), storedOrderOf(g.trackingNumber), g.placedAt);
          });
        });
      } finally {
        await moderator.session.dispose();
        await setting.session.dispose();
        await setting.http.dispose();
      }
    });
});

test.describe('E2E-32-11 lost answers, failure and uncertainty are honest and never rotate the password', () => {
  test('E2E-32-11 FAILED, UNKNOWN, an abort and a lost answer each offer Try again; the replay reports sent once',
    t6('@regression', '@cross-30-32'), async ({ page, actors, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const seeded = await seedGuestEmailProduct(admin);
      const setting = await settingAdmin(playwright);
      const clipboard = await stubClipboard(page);
      try {
        await withGuestEmailOption(setting.session, true, async () => {
          const sends = recordSends(page);
          const g = await placeEmailOrder(page, seeded);
          const ui = passwordEmailUi(page);
          const placedUi = checkoutUi(page);
          const directory = captureDirectory();
          const before = { version: credentialVersion(g.trackingNumber), verifier: verifierFingerprint(g.orderId) };
          const unchanged = (step: string) => {
            expect(credentialVersion(g.trackingNumber), `${step}: the version`).toBe(before.version);
            expect(verifierFingerprint(g.orderId) === before.verifier, `${step}: the verifier`).toBe(true);
          };
          const ids = () => sends.bodies().map((body) => body.commandId.toLowerCase());

          let unroute = await routeSends(page, (route) => fulfillSendOutcome(route, 'FAILED', frontendUrl));
          await test.step('1: a FAILED answer shows the failed warn with Try again', async () => {
            await ui.action.click();
            await expect(ui.failed).toBeVisible();
            await expect(ui.tryAgain).toBeVisible();
            await expect(ui.sent).toHaveCount(0);
            unchanged('step 1');
          });

          await unroute();
          unroute = await routeSends(page, (route) => fulfillSendOutcome(route, 'UNKNOWN', frontendUrl));
          await test.step('2: Try again sends a new id; UNKNOWN shows the uncertain warn with Try again', async () => {
            await ui.tryAgain.click();
            await expect(ui.unknown).toBeVisible();
            await expect(ui.tryAgain).toBeVisible();
            expect(ids().length === 2 && ids()[1] !== ids()[0], 'a new command id after FAILED').toBe(true);
            unchanged('step 2');
          });

          await unroute();
          unroute = await routeSends(page, (route) => route.abort('failed'));
          await test.step('3: an aborted send after UNKNOWN uses a new id and shows the uncertain warn, not sent', async () => {
            const failed = sendFailedWhere(page);
            await ui.tryAgain.click();
            await failed;
            expect(sends.count(), 'the third send was made').toBe(3);
            await expectSettledUncertain(ui);
            expect(ids()[2] !== ids()[1], 'a new command id after UNKNOWN').toBe(true);
            unchanged('step 3');
          });

          await unroute();
          const answers = await loseFirstResponse(page, isPasswordEmailRequest);
          await test.step('4: Try again resends the same id; the server sends, the answer is lost: still uncertain', async () => {
            const lost = sendFailedWhere(page);
            await ui.tryAgain.click();
            await lost;
            expect(answers.length, 'the server answered the resend').toBe(1);
            expect(answers[0].status, 'the server status').toBe(200);
            expect(ids()[3] === ids()[2], 'the same command id after a lost answer').toBe(true);
            await expectSettledUncertain(ui);
            await expect(placedUi.passwordCode).toHaveCount(1);
            await placedUi.copyPassword.click();
            await expect.poll(() => clipboard.writes.includes(g.password), { message: 'the password is still copyable' }).toBe(true);
            await expect.poll(() => passwordEmailsTo(directory, g.email).length, { message: 'one capture' }).toBe(1);
            await page.waitForTimeout(3_000);
            expect(sends.count(), 'no automatic retry').toBe(4);
            unchanged('step 4');
          });

          await test.step('5: Try again replays the same id: sent, replayed, no button, still one capture and one row', async () => {
            const response = await pressSend(page, ui.tryAgain);
            await expectSendResult(response, { outcome: 'SENT', replayed: true, commandId: ids()[2] }, [g.password, g.email]);
            expect(ids()[4] === ids()[2], 'the same command id').toBe(true);
            await expect(ui.sent).toBeVisible();
            await expect(ui.tryAgain).toHaveCount(0);
            await expect(ui.action).toHaveCount(0);
            expect(passwordEmailsTo(directory, g.email).length, 'still one capture').toBe(1);
            expect(sendOutcomeRows(g.orderId), 'one SENT row').toEqual({ count: 1, states: ['SENT'] });
            unchanged('step 5');
          });

          await test.step('the password still opens /track', async () => {
            await page.unrouteAll({ behavior: 'ignoreErrors' });
            await page.goto(guestTrackingRoutes.formPage);
            await expectTracked(await trackOrder(page, g.trackingNumber, g.password), storedOrderOf(g.trackingNumber), g.placedAt);
          });
        });
      } finally {
        await setting.session.dispose();
        await setting.http.dispose();
      }
    });
});

test.describe('E2E-32-12 after reload, Back or a replayed placement there is nothing to send', () => {
  test('E2E-32-12 every way back to the page loses the password and the action; no store holds the password or email',
    t6('@regression', '@cross-25-32'), async ({ page, actors, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const seeded = await seedGuestEmailProduct(admin);
      const setting = await settingAdmin(playwright);
      try {
        await withGuestEmailOption(setting.session, true, async () => {
          const sends = recordSends(page);
          const g = await placeEmailOrder(page, seeded);
          const ui = passwordEmailUi(page);
          const placedUi = checkoutUi(page);
          const secrets = [...secretForms(g.password), g.email];
          const storesHoldSecret = async () => holdsAny(`${await browserStoreText(page)}\n${await page.title()}`, secrets);

          expect(await storesHoldSecret(), 'no store, URL or title holds the password or email while displayed').toBe(false);

          const exits: [string, () => Promise<unknown>][] = [
            ['reload', () => page.reload()],
            ['Back then Forward', async () => { await page.goBack(); await page.goForward(); }],
            ['leaving to / and returning', async () => { await page.goto('/'); await page.goBack(); }],
          ];
          for (const [name, exit] of exits) {
            await test.step(`${name}: no password, no action, no send`, async () => {
              await exit();
              await expect(placedUi.passwordCode).toHaveCount(0);
              await expect(ui.action).toHaveCount(0);
              expect(sends.count(), 'no send request').toBe(0);
              expect(await storesHoldSecret(), 'no store holds the password or email').toBe(false);
            });
          }

          await test.step('a lost placement answer then Try again shows already placed with no password or action', async () => {
            await openGuestCheckout(page, seeded);
            const email = syntheticCheckoutEmail();
            const lose = await loseCheckoutAnswer(page, isPlacementRequest);
            await fillRecipient(placedUi, syntheticRecipient({ email }));
            await placedUi.placeOrder.click();
            await lose.arrived();
            await lose.stop();
            const answered = placementResponseWhere(page);
            await placedUi.tryAgain.click();
            const response = await answered;
            expect(response.status(), 'the retry replays the Order').toBe(200);
            const lostTracking = (JSON.parse(lose.answers[0].text) as { order: { trackingNumber: string } }).order.trackingNumber;
            await expect(placedUi.text(checkoutCopy.alreadyPlaced(lostTracking))).toBeVisible();
            await expect(placedUi.passwordCode).toHaveCount(0);
            await expect(ui.action).toHaveCount(0);
            expect(sends.count(), 'no send request').toBe(0);
            expect(holdsAny(await browserStoreText(page), [email]), 'no store holds the checkout email').toBe(false);
          });
        });
      } finally {
        await setting.session.dispose();
        await setting.http.dispose();
      }
    });
});

test.describe('E2E-32-13 privacy of the password and the email', () => {
  test('E2E-32-13 after a send no table, log, console line, SMS or outbox payload holds the password; the email is in orders only',
    t6('@security'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const seeded = await seedGuestEmailProduct(admin);
      const setting = await settingAdmin(playwright);
      try {
        await withGuestEmailOption(setting.session, true, async () => {
          const logOffset = statSync(apiLogPath).size;
          const recorded = recordPage(page);
          const g = await placeEmailOrder(page, seeded);
          await expectSendResult(await pressSend(page), { outcome: 'SENT', replayed: false });
          await expect(passwordEmailUi(page).sent).toBeVisible();
          const forms = secretForms(g.password);

          await test.step('tables: the password nowhere, the email only in orders (positive control: the Tracking Number)', async () => {
            expect(tablesContaining([g.trackingNumber]).includes('orders'), 'the Tracking Number is found in orders').toBe(true);
            expect(tablesContaining(forms), 'no table holds the password').toEqual([]);
            expect(tablesContaining([g.email]), 'only orders holds the email').toEqual(['orders']);
          });

          await test.step('no SMS capture holds the password', async () => {
            const sms = capturedMessages(captureDirectory()).filter((file) => parseCapturedMessage(file).channel === 'SMS');
            expect(sms.some((file) => holdsAny(file.text, forms)), 'no SMS holds the password').toBe(false);
          });

          await test.step('the API log slice and the console hold no password, email, mobile or Tracking Number', async () => {
            const later = await api.get(`${apiUrl}${guestEmailRoutes.options}`);
            const requestId = later.headers()['x-request-id'] ?? '';
            let slice = '';
            await expect.poll(() => {
              slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
              return hasStatusLog(slice, requestId, 200);
            }, { message: 'the later request is logged', timeout: 15_000 }).toBe(true);
            const values = [...forms, g.email, g.mobile, g.trackingNumber];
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
});

test.describe('E2E-32-14 only Admins change the setting (browser half)', () => {
  test('E2E-32-14 no link or page for a Moderator or Customer; a demoted Admin cannot save', t6('@security', '@cross-08-32'),
    async ({ browser, api, playwright }) => {
      test.setTimeout(300_000);
      const setting = await settingAdmin(playwright);
      const owner = await apiSuperAdmin(api);
      try {
        await withGuestEmailOption(setting.session, false, async () => {
          await test.step('a Moderator has no Store settings link and the page refuses like other /admin pages', async () => {
            await inFreshContext(browser, async (page) => {
              await signedInModerator(page);
              const ui = guestEmailSettingsUi(page);
              await expect(ui.staffHomeLink).toHaveCount(0);
              await page.goto(guestEmailRoutes.settingsPage);
              await expect(ui.alerts.filter({ hasText: adminOnlyPattern })).toBeVisible();
              await expect(ui.checkbox).toHaveCount(0);
              await expect(ui.save).toHaveCount(0);
            });
          });

          await test.step('a Customer opening the page is sent to their account', async () => {
            await inFreshContext(browser, async (page) => {
              const customer = await registerThroughApi(api);
              await signIn(page, customer.username, customer.password);
              await expect(page).not.toHaveURL(/\/sign-in$/);
              await page.goto(guestEmailRoutes.settingsPage);
              await expect(page).toHaveURL('/account');
              await expect(guestEmailSettingsUi(page).checkbox).toHaveCount(0);
            });
          });

          await test.step('an Admin demoted after loading the page gets the expired session or a refusal on Save', async () => {
            await inFreshContext(browser, async (page) => {
              const demoted = await signedInAdmin(page);
              const ui = guestEmailSettingsUi(page);
              await page.goto(guestEmailRoutes.settingsPage);
              await expect(ui.checkbox).not.toBeChecked();
              await changeRole(owner.session, (await findUser(owner.session, demoted.username)).id, 'CUSTOMER', 0);
              await ui.checkbox.check();
              await ui.save.click();
              await expect(page.getByRole('status').filter({ hasText: expiredStatus })
                .or(ui.alerts.filter({ hasText: adminOnlyPattern }))).toBeVisible();
              expect(await readGuestEmailOption(setting.session), 'the value is unchanged').toBe(false);
            });
          });
        });
      } finally {
        await owner.session.dispose();
        await setting.session.dispose();
        await setting.http.dispose();
      }
    });
});

test.describe('E2E-32-15 double submits (browser half)', () => {
  test('E2E-32-15 a double click sends one request; the button is disabled and busy while held; none remains after sent',
    t6('@security'), async ({ page, actors, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const seeded = await seedGuestEmailProduct(admin);
      const setting = await settingAdmin(playwright);
      try {
        await withGuestEmailOption(setting.session, true, async () => {
          const sends = recordSends(page);
          const g = await placeEmailOrder(page, seeded);
          const ui = passwordEmailUi(page);
          const release = await holdNext(page, isPasswordEmailRequest);
          const answered = page.waitForResponse((response) => isPasswordEmailRequest(new URL(response.url()),
            response.request().method()));
          await ui.action.dblclick();
          await expect(ui.action).toBeDisabled();
          await expect(ui.action).toHaveAttribute('aria-busy', 'true');
          release();
          await expectSendResult(await answered, { outcome: 'SENT', replayed: false }, [g.password, g.email]);
          await expect(ui.sent).toBeVisible();
          await expect(ui.action).toHaveCount(0);
          await expect(ui.tryAgain).toHaveCount(0);
          expect(sends.count(), 'one send request').toBe(1);
          expect(passwordEmailsTo(captureDirectory(), g.email).length, 'one capture').toBe(1);
        });
      } finally {
        await setting.session.dispose();
        await setting.http.dispose();
      }
    });
});
