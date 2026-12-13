import { readFileSync, statSync } from 'node:fs';
import type { BrowserContext } from '@playwright/test';
import { holdNext, loseFirstResponse, recordPage, storedText } from './accountRecoverySupport';
import { apiStaff } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import {
  cancelledOrder, cancellationRow, cancelInPage, cancelUi, countCalls, cutoffAudit, cutoffUi, expectCancelState,
  expectCancelledTracked, expectedOption, isCustomerCancelRequest, isCutoffSaveRequest,
  isGuestCancelRequest, isStaffCancelRequest, openCustomerOrder, openSettings, reloadGuestView, reloadSettings,
  saveCutoffInPage, staffCancelInPage, staffCancelUi, syntheticCancelReason, withCutoff, type Cutoff,
} from './cancellationSupport';
import { syntheticRecipient } from './checkoutSupport';
import { deliveredOrder, outOrder, returnedOrder } from './deliveryOutcomeSupport';
import {
  confirmOrder, deliveryPerson, deliveryUi, openDispatchDetail, pickUpInPage, readyOrder, settledGoto, userContext,
} from './dispatchSupport';
import { regenerateFresh } from './guestPasswordSupport';
import { credentialVersion, expectAccessNotice, guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts, type FixtureOrder } from './manualReviewSupport';
import { detailUi, expectSame, holdsAny } from './orderHistorySupport';
import { encodedForms, ProfileApi } from './profileSupport';
import {
  expectStaffDetailResponse, expectStaffError, orderEventCounts, orderVersion, staffDetailResponseWhere, statusEvents,
  storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, injection, watchForInjection } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, frontendUrl } from './testApi';

/**
 * Ticket 38 T6 regression, security and recovery specs (E2E-38-11…15). The cutoff is global: every change runs inside
 * `withCutoff`, which restores the default. No Tracking Number, id, password, recipient or reason is written to a title
 * or message.
 *
 * Written test-first on 2026-12-13. Before the feature each test fails at its first positive control: the Order page
 * has no cancel state and the settings page has no cutoff card.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t38', '@t38-T6', ...extra] });

/** The Order and cutoff routes whose every answer is `no-store` (implementation plan §4). */
const orderAnswer = /^\/api\/(staff\/orders|user\/me\/orders|guest-orders|admin\/settings\/cancellation-cutoff)(\/|$)/;

/** Records the path and `Cache-Control` of every Order answer any page of `contexts` receives. */
function recordOrderCaching(contexts: BrowserContext[]): { path: string; cacheControl: string | undefined }[] {
  const answers: { path: string; cacheControl: string | undefined }[] = [];
  for (const context of contexts) {
    context.on('response', (response) => {
      const url = new URL(response.url());
      if (response.request().method() === 'OPTIONS' || !orderAnswer.test(url.pathname)) return;
      answers.push({ path: url.pathname, cacheControl: response.headers()['cache-control'] });
    });
  }
  return answers;
}

/** The status rows of `order` with `to_status = CANCELLED`. */
const cancelRows = (order: FixtureOrder) => statusEvents(order.trackingNumber).filter((event) => event.toStatus === 'CANCELLED');

test.describe('E2E-38-11 changing the cutoff never cancels or reopens Orders', () => {
  test('E2E-38-11 three cutoff changes through the UI leave every Order unchanged and move only the §5 cells',
    t6('@regression', '@cross-41-38'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Cutoff regression');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const adm = await apiStaff(api, 'ADMIN');
      const d1 = await deliveryPerson(api);
      const placed = await plainOrder(api, k, products);
      const confirmed = await plainOrder(api, k, products);
      await confirmOrder(mod.session, confirmed);
      const ready = await readyOrder(mod.session, await plainOrder(api, k, products), d1);
      const out = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const delivered = await deliveredOrder(mod.session, await plainOrder(api, k, products), d1);
      const returned = await returnedOrder(mod.session, await plainOrder(api, k, products), d1);
      const cancelled = await cancelledOrder(ProfileApi.forUser(api, k), await plainOrder(api, k, products));
      const orders = [placed, confirmed, ready, out, delivered, returned, cancelled];
      const snapshot = () => orders.map((order) => ({
        version: orderVersion(order.trackingNumber),
        events: statusEvents(order.trackingNumber),
        outbox: orderEventCounts(order.trackingNumber),
      }));
      const before = snapshot();
      const a = await staffContext(browser, 'admin');
      const m = await staffContext(browser, 'moderator');
      const customer = await userContext(browser, k);
      try {
        await withCutoff(adm.session, 'READY_FOR_DELIVERY', async () => {
          await openSettings(a.page);
          for (const cutoff of ['CONFIRMED', 'OUT_FOR_DELIVERY', 'READY_FOR_DELIVERY'] as const satisfies readonly Cutoff[]) {
            await test.step(`the cutoff becomes ${cutoff}; K reloads each Order and sees its §5 cell`, async () => {
              await saveCutoffInPage(a.page, cutoff);
              expect((await reloadSettings(a.page)).cutoff, 'kept on reload').toBe(cutoff);
              await expect(cutoffUi(a.page).radio(cutoff)).toBeChecked();
              for (const order of orders) {
                const detail = await openCustomerOrder(customer.page, order);
                const option = expectedOption(detail.status, cutoff);
                expect(detail.cancellation, `the §5 cell for ${detail.status}`).toBe(option);
                await expectCancelState(customer.page, option);
              }
              expect(snapshot(), 'no Order changed status, version, history or outbox').toEqual(before);
            });
          }
        });

        await test.step('staff detail for Out shows no Cancel control; Ready (positive control) does', async () => {
          await openDispatchDetail(m.page, out);
          await expect(staffCancelUi(m.page).cancelAction).toHaveCount(0);
          await openDispatchDetail(m.page, ready);
          await expect(staffCancelUi(m.page).cancelAction).toBeVisible();
        });
      } finally {
        await customer.context.close();
        await m.context.close();
        await a.context.close();
      }
    });
});

test.describe('E2E-38-12 cancel versus dispatch from two browsers', () => {
  test('E2E-38-12 a pickup before the staff confirm wins (409); a cancel before the pickup wins (404)',
    t6('@regression', '@cross-40-38'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Cancel race');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const p = await readyOrder(mod.session, await plainOrder(api, k, products), d1);
      const p2 = await readyOrder(mod.session, await plainOrder(api, k, products), d1);
      const m = await staffContext(browser, 'moderator');
      const dp = await userContext(browser, d1.user);
      const customer = await userContext(browser, k);
      try {
        const delivery = deliveryUi(dp.page);
        const staff = staffCancelUi(m.page);
        await test.step('(a) M has the dialog open; D1 picks P up; M confirms: 409, reload, Out, no Cancel control', async () => {
          await delivery.open();
          await delivery.selectTab('READY_FOR_DELIVERY');
          await openDispatchDetail(m.page, p);
          const reread = staffDetailResponseWhere(m.page);
          const answer = await staffCancelInPage(m.page, syntheticCancelReason(), async () => {
            expect((await pickUpInPage(dp.page, p.trackingNumber)).status(), 'D1 picked P up').toBe(200);
          });
          await expectStaffError(answer, 409, 'STALE_UPDATE');
          const detail = await expectStaffDetailResponse(await reread, storedOrderOf(p.trackingNumber), { id: p.orderId });
          expect(detail.status).toBe('OUT_FOR_DELIVERY');
          await expect(staff.staleNotice).toBeVisible();
          await expect(staff.statusChip('OUT_FOR_DELIVERY')).toBeVisible();
          await expect(staff.cancelAction).toHaveCount(0);
          await openCustomerOrder(customer.page, p, 'SUPPORT');
          await expectCancelState(customer.page, 'SUPPORT');
          expect(cancelRows(p), 'no cancel row').toHaveLength(0);
          expect(statusEvents(p.trackingNumber).filter((event) => event.toStatus === 'OUT_FOR_DELIVERY'), 'one pickup row')
            .toHaveLength(1);
        });

        await test.step('(b) M cancels Ready P2; D1 presses Picked up on its stale card: 404, "no longer assigned", gone', async () => {
          await delivery.open();
          await delivery.selectTab('READY_FOR_DELIVERY');
          await expect(delivery.card(p2.trackingNumber)).toBeVisible();
          await openDispatchDetail(m.page, p2);
          await expectStaffDetailResponse(await staffCancelInPage(m.page, syntheticCancelReason()),
            storedOrderOf(p2.trackingNumber), { id: p2.orderId });
          expect((await pickUpInPage(dp.page, p2.trackingNumber)).status(), 'the stale pickup').toBe(404);
          await expect(delivery.notAssigned).toBeVisible();
          await delivery.reload();
          const listed = await delivery.selectTab('READY_FOR_DELIVERY');
          expect(listed.items.map((item) => item.trackingNumber), 'P2 is gone').not.toContain(p2.trackingNumber);
          expect(cancelRows(p2), 'one cancel row').toHaveLength(1);
          expect(statusEvents(p2.trackingNumber).filter((event) => event.toStatus === 'OUT_FOR_DELIVERY'), 'no pickup row')
            .toHaveLength(0);
        });
      } finally {
        await customer.context.close();
        await dp.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-38-13 double submit and lost answers', () => {
  test('E2E-38-13 a held cancel sends once; lost guest, staff and settings answers recover without a second write',
    t6('@recovery'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Cancel recovery');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const adm = await apiStaff(api, 'ADMIN');
      const d1 = await deliveryPerson(api);
      const p = await plainOrder(api, k, products);
      const g = await guestReviewOrder(playwright, 'plain', products);
      const s = await readyOrder(mod.session, await plainOrder(api, k, products), d1);
      const customer = await userContext(browser, k);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      const m = await staffContext(browser, 'moderator');
      const a = await staffContext(browser, 'admin');
      try {
        await test.step('(a) a held customer cancel: the confirm is disabled, a double press sends one request, one row', async () => {
          const kPage = customer.page;
          const recorded = recordPage(kPage);
          const ui = cancelUi(kPage);
          await openCustomerOrder(kPage, p, 'SELF_SERVICE');
          const release = await holdNext(kPage, isCustomerCancelRequest);
          await ui.action.click();
          await expect(ui.dialogHeading).toBeVisible();
          const sent = kPage.waitForRequest((request) => isCustomerCancelRequest(new URL(request.url()), request.method()));
          await ui.confirm.dblclick();
          await sent;
          await expect(ui.confirm, 'disabled while held').toBeDisabled();
          release();
          await expect(ui.cancelled).toBeVisible();
          await recorded.settled();
          expect(countCalls(recorded, isCustomerCancelRequest), 'one cancel request').toBe(1);
          expect(cancelRows(p), 'one cancel row').toHaveLength(1);
        });

        await test.step('(b) a lost guest answer: the view reloads showing Cancelled and "Order cancelled."; one row', async () => {
          const gPage = await guest.newPage();
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          await trackOrder(gPage, g.trackingNumber, g.password);
          const answers = await loseFirstResponse(gPage, isGuestCancelRequest);
          const ui = cancelUi(gPage);
          await ui.action.click();
          await ui.confirm.click();
          await expect(ui.cancelled).toBeVisible();
          await expect(ui.chip('CANCELLED')).toBeVisible();
          expect(answers.map((answer) => answer.status), 'the server answered once').toEqual([200]);
          expect(cancelRows(g), 'one cancel row').toHaveLength(1);
          await gPage.unrouteAll({ behavior: 'ignoreErrors' });
        });

        await test.step('(c) a lost staff answer: the page reloads showing Cancelled and "Your cancellation went through."', async () => {
          await openDispatchDetail(m.page, s);
          const answers = await loseFirstResponse(m.page, isStaffCancelRequest);
          const staff = staffCancelUi(m.page);
          const reread = staffDetailResponseWhere(m.page);
          await staff.cancelAction.click();
          await staff.reason.fill(syntheticCancelReason());
          await staff.confirmCancel.click();
          const detail = await expectStaffDetailResponse(await reread, storedOrderOf(s.trackingNumber), { id: s.orderId });
          expect(detail.status).toBe('CANCELLED');
          await expect(staff.cancelWentThrough).toBeVisible();
          await expect(staff.statusChip('CANCELLED')).toBeVisible();
          expect(answers.map((answer) => answer.status), 'the server answered once').toEqual([200]);
          expect(cancelRows(s), 'one cancel row').toHaveLength(1);
          await m.page.unrouteAll({ behavior: 'ignoreErrors' });
        });

        await test.step('(d) a lost settings answer: an error alert without a reload; after a reload the saved value; one audit row', async () => {
          await withCutoff(adm.session, 'READY_FOR_DELIVERY', async () => {
            const audit = cutoffAudit().length;
            await openSettings(a.page);
            const ui = cutoffUi(a.page);
            const answers = await loseFirstResponse(a.page, isCutoffSaveRequest);
            const navigations: string[] = [];
            a.page.on('framenavigated', (frame) => { if (frame === a.page.mainFrame()) navigations.push(frame.url()); });
            await ui.radio('OUT_FOR_DELIVERY').check();
            await ui.save.click();
            await expect(ui.alert).toBeVisible();
            expect(navigations, 'the card does not reload the page').toEqual([]);
            expect(answers.map((answer) => answer.status), 'the server answered once').toEqual([200]);
            await a.page.unrouteAll({ behavior: 'ignoreErrors' });
            expect((await reloadSettings(a.page)).cutoff, 'the saved value').toBe('OUT_FOR_DELIVERY');
            await expect(ui.radio('OUT_FOR_DELIVERY')).toBeChecked();
            expect(cutoffAudit().length, 'one audit row').toBe(audit + 1);
          });
        });
      } finally {
        await a.context.close();
        await m.context.close();
        await guest.close();
        await customer.context.close();
      }
    });
});

test.describe('E2E-38-14 the reason and private data stay private', () => {
  test('E2E-38-14 a markup reason shows as text to staff only; no value in URLs, titles, storage, console or the log',
    t6('@security'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const logOffset = statSync(apiLogPath).size;
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Cancel privacy');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const [rk, rg] = [syntheticRecipient(), syntheticRecipient()];
      const reason = `${injection.categoryName} ${syntheticCancelReason()}`;
      const p = await readyOrder(mod.session, await plainOrder(api, k, products, rk), d1);
      const g = await guestReviewOrder(playwright, 'plain', products, rg);
      await readyOrder(mod.session, g, d1);
      const m = await staffContext(browser, 'moderator');
      const customer = await userContext(browser, k, null);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      const staffRecorded = recordPage(m.page);
      const customerRecorded = recordPage(customer.page);
      const watch = watchForInjection(m.page);
      const caching = recordOrderCaching([m.context, customer.context, guest]);
      const titles: string[] = [];
      const stored: string[] = [];
      try {
        let requestId = '';
        const gPage = await guest.newPage();
        const guestRecorded = recordPage(gPage);
        await test.step('M cancels P and G with the markup reason; the History shows it as literal text', async () => {
          for (const order of [p, g]) {
            await openDispatchDetail(m.page, order);
            const answer = await staffCancelInPage(m.page, reason);
            requestId = answer.headers()['x-request-id'] ?? requestId;
            expect(answer.headers()['cache-control'], 'the cancel answer is no-store').toBe('no-store');
            await expectStaffDetailResponse(answer, storedOrderOf(order.trackingNumber), { id: order.orderId });
            const staff = staffCancelUi(m.page);
            await openDispatchDetail(m.page, order);
            await staff.open(staff.history);
            await expect(staff.history).toContainText(reason);
            titles.push(await m.page.title());
            stored.push(await storedText(m.page));
          }
          await watch.assertInert();
        });

        await test.step('the Customer and the guest see Cancelled but never the reason', async () => {
          await openCustomerOrder(customer.page, p, 'NONE');
          expect(holdsAny(await detailUi(customer.page).main.innerText(), [reason]), 'no reason for K').toBe(false);
          titles.push(await customer.page.title());
          stored.push(await storedText(customer.page));
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          await trackOrder(gPage, g.trackingNumber, g.password);
          await expect(cancelUi(gPage).chip('CANCELLED')).toBeVisible();
          expect(holdsAny(await gPage.locator('main').innerText(), [reason]), 'no reason for the guest').toBe(false);
          titles.push(await gPage.title());
          stored.push(await storedText(gPage));
          await customerRecorded.settled();
          await guestRecorded.settled();
          for (const recorded of [customerRecorded, guestRecorded]) {
            expect(holdsAny(recorded.calls.map((call) => call.text).join('\n'), encodedForms(reason)),
              'no customer or guest answer holds the reason').toBe(false);
          }
        });

        const values = [p.trackingNumber, g.trackingNumber, rk.recipientName, rk.mobile, rk.addressLine, rg.recipientName,
          rg.mobile, rg.addressLine, g.password, reason].flatMap(encodedForms);
        await test.step('no value in a URL, title, stored text or console line; every answer no-store', async () => {
          await staffRecorded.settled();
          const all = [staffRecorded, customerRecorded, guestRecorded];
          expect(holdsAny(all.flatMap((recorded) => recorded.urls).join('\n'), values), 'no value in a URL').toBe(false);
          expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
          expect(holdsAny(stored.join('\n'), values), 'no value in storage or cookies').toBe(false);
          expect(holdsAny(all.flatMap((recorded) => recorded.console).join('\n'), values), 'no value in the console').toBe(false);
          expect(caching.length > 0, 'positive control: Order answers were recorded').toBe(true);
          for (const answer of caching) expect(answer.cacheControl, 'every Order and settings answer is no-store').toBe('no-store');
        });

        await test.step('the API log holds the status line and none of the values', async () => {
          let slice = '';
          await expect.poll(() => {
            slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
            return hasStatusLog(slice, requestId, 200);
          }, { message: 'the API log has the cancel status line', timeout: 10_000 }).toBe(true);
          expect(holdsAny(slice, values), 'the log holds no Order value, password or reason').toBe(false);
        });
      } finally {
        await guest.close();
        await customer.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-38-15 guest access ends before a cancel', () => {
  test('E2E-38-15 after a password regeneration the open view\'s cancel is 401 with the sign-in notice; the new password works',
    t6('@security', '@cross-30-38', '@cross-45-38'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Cancel after regeneration');
      const mod = await apiStaff(api, 'MODERATOR');
      const g1 = await guestReviewOrder(playwright, 'plain', products);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      try {
        const page = await guest.newPage();
        await test.step('the guest has G1\'s view open; staff regenerate its password', async () => {
          await settledGoto(page, guestTrackingRoutes.formPage);
          await trackOrder(page, g1.trackingNumber, g1.password);
          await expectCancelState(page, 'SELF_SERVICE');
        });
        const { password } = await regenerateFresh(mod.session, g1.orderId, credentialVersion(g1.trackingNumber));
        const version = orderVersion(g1.trackingNumber);
        const events = statusEvents(g1.trackingNumber);

        await test.step('the guest presses Cancel order: 401, "Enter your Tracking Number and password again.", nothing written', async () => {
          expect((await cancelInPage(page, isGuestCancelRequest)).status(), 'the cancel').toBe(401);
          await expectAccessNotice(page);
          expect(orderVersion(g1.trackingNumber), 'the version is unchanged').toBe(version);
          expectSame(statusEvents(g1.trackingNumber), events, 'no status row was written');
        });

        await test.step('the guest signs in with the new password and cancels', async () => {
          await trackOrder(page, g1.trackingNumber, password);
          await expectCancelledTracked(await cancelInPage(page, isGuestCancelRequest), g1);
          expect((await reloadGuestView(page)).status()).toBe(200);
          await expectCancelState(page, 'NONE');
          expect(cancellationRow(g1.trackingNumber), 'one customer row').toMatchObject({ byCustomer: true, actor: null });
        });
      } finally {
        await guest.close();
      }
    });
});
