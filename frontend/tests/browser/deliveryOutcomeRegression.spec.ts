import { readFileSync, statSync } from 'node:fs';
import type { BrowserContext } from '@playwright/test';
import { formatDateTime, holdNext, loseFirstResponse, recordPage, storedText } from './accountRecoverySupport';
import { ApiSession, apiStaff, apiSuperAdmin, changeRole, findUser, readUserRoles } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { syntheticRecipient } from './checkoutSupport';
import {
  deliveredResponseWhere, expectCustomerOrder, expectGuestView, expectOutcomeResponse, failedOrder,
  isDeliveredRequest, isFailedRequest, isRetryRequest, outcomeApi, outcomeCopy, outcomeKinds, outcomeUi, outOrder,
  retryInPage, staffFailInPage, staffOutcomeUi, syntheticNote,
} from './deliveryOutcomeSupport';
import {
  assignmentRows, countDispatchCommands, deliveryItems, deliveryOrdersResponseWhere, deliveryPerson, dispatchCopy,
  openDispatchDetail, settledGoto, userContext,
} from './dispatchSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { holdsAny } from './orderHistorySupport';
import { encodedForms } from './profileSupport';
import {
  expectStaffDetailResponse, expectStaleAnswer, orderEventCounts, orderVersion, staffDetailResponseWhere, statusEvents,
  storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, injection, watchForInjection } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, frontendUrl } from './testApi';

/**
 * Ticket 41 T6 regression, security and recovery specs (E2E-41-11, 13, 14, 15). Each DeliveryPerson is fresh, so its list
 * is asserted exactly; staff queues are global and searched by Tracking Number. No Tracking Number, id, password,
 * recipient or note is written to a title or message. No bare `page.reload()` or `page.goto()` (e2e plan §4).
 *
 * Written test-first on 2026-12-10. Before the feature each test fails at its first positive control: the delivery
 * card has no **Delivered** and the outcome routes answer 404 (or 403 through CSRF).
 */
const t6 = (...extra: string[]) => ({ tag: ['@t41', '@t41-T6', ...extra] });

/** The Order routes whose every answer is `no-store` (implementation plan §4: delivery, staff, account and guest reads). */
const orderAnswer = /^\/api\/(delivery\/orders|staff\/orders|user\/me\/orders|guest-orders)(\/|$)/;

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

test.describe('E2E-41-11 stale pages after a competing outcome', () => {
  test('E2E-41-11 a second outcome is 409 "already updated", a stale retry is 409, a reassigned stale Delivered is 404',
    t6('@regression'), async ({ browser, actors, api }) => {
      test.setTimeout(480_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Outcome stale');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const d2 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const adm = await apiStaff(api, 'ADMIN');
      const p1 = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const p2 = await failedOrder(mSession, await plainOrder(api, k, products), d1);
      const p3 = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const first = await userContext(browser, d1.user);
      const second = await userContext(browser, d1.user);
      try {
        await test.step('(a) D1 records P1 delivered in page 1; the stale page 2\'s Couldn\'t deliver is 409 "already updated"', async () => {
          const one = outcomeUi(first.page);
          const two = outcomeUi(second.page);
          expect((await one.openFromAccount()).items.map((item) => item.id).sort(), 'page 1 lists P1 and P3')
            .toEqual([p1.orderId, p3.orderId].sort());
          expect((await two.openFromAccount()).items.map((item) => item.id).sort(), 'page 2 lists P1 and P3')
            .toEqual([p1.orderId, p3.orderId].sort());
          await expectOutcomeResponse((await one.deliver(p1.trackingNumber)).answer,
            { id: p1.orderId, status: 'DELIVERED', version: orderVersion(p1.trackingNumber) });
          const stale = await two.fail(p1.trackingNumber, syntheticNote());
          await expectStaleAnswer(stale.answer);
          expect(stale.list.items.map((item) => item.id), 'P1 left page 2').toEqual([p3.orderId]);
          await expect(two.alreadyUpdated).toBeVisible();
          await expect(two.card(p1.trackingNumber)).toHaveCount(0);
          await expect(two.heading).toBeFocused();
          expect((await two.reload()).items.map((item) => item.id), 'P1 is on no tab after reload').toEqual([p3.orderId]);
          expect(statusEvents(p1.trackingNumber).map((event) => event.toStatus), 'one Delivered row and no Failed row')
            .toEqual(['CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'DELIVERED']);
        });

        await test.step('(b) M opens failed P2; A records Returned through the API; M\'s stale Arrange retry is 409 with the latest detail', async () => {
          const staff = staffOutcomeUi(m.page);
          await openDispatchDetail(m.page, p2);
          await expect(staff.arrangeRetry).toBeVisible();
          await expectStaffDetailResponse(await outcomeApi(adm.session).returned(p2.orderId, orderVersion(p2.trackingNumber)),
            storedOrderOf(p2.trackingNumber), { id: p2.orderId, version: orderVersion(p2.trackingNumber) });
          const reread = staffDetailResponseWhere(m.page);
          await expectStaleAnswer(await retryInPage(m.page, { keep: d1.user.username }));
          await reread;
          await expect(staff.stale).toBeVisible();
          await expect(staff.statusChip('RETURNED')).toBeVisible();
          await expect(staff.arrangeRetry, 'no retry control on a Returned Order').toHaveCount(0);
          await expect(staff.recordReturn).toHaveCount(0);
          const statuses = statusEvents(p2.trackingNumber).map((event) => event.toStatus);
          expect(statuses.filter((status) => status === 'RETURNED'), 'one Returned row').toHaveLength(1);
          expect(statuses.filter((status) => status === 'OUT_FOR_DELIVERY'), 'no retry row').toHaveLength(1);
          expect(statuses.filter((status) => status === 'FAILED_DELIVERY'), 'one Failed row').toHaveLength(1);
        });

        await test.step('(c) P3 is failed and retried to D2 behind D1\'s page: the stale Delivered is 404 "no longer assigned"', async () => {
          const one = outcomeUi(first.page);
          expect((await one.reload()).items.map((item) => item.id), 'D1 still lists P3').toEqual([p3.orderId]);
          await expectOutcomeResponse(await outcomeApi(d1.session).failed(p3.orderId, orderVersion(p3.trackingNumber),
            syntheticNote()), { id: p3.orderId, status: 'FAILED_DELIVERY' });
          await expectStaffDetailResponse(await outcomeApi(mSession).retry(p3.orderId, orderVersion(p3.trackingNumber), d2.id),
            storedOrderOf(p3.trackingNumber), { id: p3.orderId, version: orderVersion(p3.trackingNumber) });
          const written = statusEvents(p3.trackingNumber).length;
          const version = orderVersion(p3.trackingNumber);
          await one.openDelivered(p3.trackingNumber);
          const answered = deliveredResponseWhere(first.page);
          await one.confirmDelivered.click();
          expect((await answered).status(), 'not visible to D1 any more').toBe(404);
          await expect(one.notAssigned).toBeVisible();
          await expect(one.card(p3.trackingNumber)).toHaveCount(0);
          await expect(one.heading).toBeFocused();
          expect((await one.reload()).items, 'P3 is gone from D1 after reload').toEqual([]);
          expect(statusEvents(p3.trackingNumber), 'nothing was written').toHaveLength(written);
          expect(orderVersion(p3.trackingNumber), 'the version is unchanged').toBe(version);
          expect((await deliveryItems(d2.session, 'OUT_FOR_DELIVERY')).map((item) => item.id), 'D2 has P3')
            .toEqual([p3.orderId]);
        });
      } finally {
        await second.context.close();
        await first.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-41-13 double submit and lost answers', () => {
  test('E2E-41-13 one request per press, a lost failed answer resolves state-first, a lost retry answer says it went through',
    t6('@recovery'), async ({ browser, actors, api }) => {
      test.setTimeout(480_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Outcome recovery');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const p1 = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const p2 = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const p3 = await failedOrder(mSession, await plainOrder(api, k, products), d1);
      const dp = await userContext(browser, d1.user);
      const commands = countDispatchCommands(dp.page, outcomeKinds);
      const staffCommands = countDispatchCommands(m.page, outcomeKinds);
      try {
        const delivery = outcomeUi(dp.page);
        await delivery.openFromAccount();

        await test.step('(a) a held Delivered disables the control; a double press sends one request and one row', async () => {
          const release = await holdNext(dp.page, isDeliveredRequest);
          await delivery.openDelivered(p1.trackingNumber);
          const sent = dp.page.waitForRequest((request) => isDeliveredRequest(new URL(request.url()), request.method()));
          const relisted = deliveryOrdersResponseWhere(dp.page);
          await delivery.confirmDelivered.dblclick();
          await sent;
          await expect(delivery.confirmDelivered, 'disabled while held').toBeDisabled();
          release();
          await expect(delivery.markedDelivered).toBeVisible();
          await delivery.settle(await relisted);
          await expect.poll(() => commands.outcomes('delivered'), 'one delivered request').toBe(1);
          expect(statusEvents(p1.trackingNumber).filter((event) => event.toStatus === 'DELIVERED'), 'one status row')
            .toHaveLength(1);
          expect(orderEventCounts(p1.trackingNumber).ORDER_DELIVERED, 'one delivered notice').toBe(1);
        });

        await test.step('(b) a lost failed answer: the page reloads, P2 is absent, "already updated", no second POST', async () => {
          await delivery.reload();
          const answers = await loseFirstResponse(dp.page, isFailedRequest);
          const note = syntheticNote();
          await delivery.openFailed(p2.trackingNumber);
          await delivery.note.fill(note);
          const reloaded = deliveryOrdersResponseWhere(dp.page);
          await delivery.recordFailed.click();
          await delivery.settle(await reloaded);
          await expect(delivery.alreadyUpdated).toBeVisible();
          await expect(delivery.card(p2.trackingNumber)).toHaveCount(0);
          expect(answers.map((answer) => answer.status), 'the server answered once').toEqual([200]);
          await expect.poll(() => commands.outcomes('failed'), 'no second POST').toBe(1);
          expect(statusEvents(p2.trackingNumber).filter((event) => event.toStatus === 'FAILED_DELIVERY'), 'one Failed row')
            .toHaveLength(1);
          await dp.page.unrouteAll({ behavior: 'ignoreErrors' });
        });

        await test.step('(c) a lost retry answer: the page reloads, shows Out, one retry row, "Your change went through."', async () => {
          const staff = staffOutcomeUi(m.page);
          await openDispatchDetail(m.page, p3);
          const answers = await loseFirstResponse(m.page, isRetryRequest);
          await staff.arrangeRetry.click();
          await expect(staff.retryHeading).toBeVisible();
          await expect(staff.retryPicker.locator('option:checked'), 'the current assignee is preselected')
            .toHaveText(staff.exactText(d1.user.username));
          const reread = staffDetailResponseWhere(m.page);
          await staff.sendOut.click();
          const detail = await expectStaffDetailResponse(await reread, storedOrderOf(p3.trackingNumber),
            { id: p3.orderId, version: orderVersion(p3.trackingNumber) });
          expect(detail.status, 'Out for delivery after the reload').toBe('OUT_FOR_DELIVERY');
          await expect(staff.statusChip('OUT_FOR_DELIVERY')).toBeVisible();
          await expect(staff.wentThrough).toBeVisible();
          expect(answers.map((answer) => answer.status), 'the server answered once').toEqual([200]);
          expect(staffCommands.sent('retry'), 'exactly one retry request').toBe(1);
          const retries = statusEvents(p3.trackingNumber).filter((event) => event.toStatus === 'OUT_FOR_DELIVERY');
          expect(retries.map((event) => event.actor), 'pickup by D1, one retry by M')
            .toEqual([d1.user.username, m.user.username]);
          await staff.open(staff.history);
          const at = detail.history.filter((entry) => entry.status === 'OUT_FOR_DELIVERY').at(-1)!.at;
          await expect(staff.history).toContainText(dispatchCopy.outEntry(formatDateTime(at), m.user.username));
          expect(orderEventCounts(p3.trackingNumber).ORDER_OUT_FOR_DELIVERY, 'two out-for-delivery notices').toBe(2);
          await m.page.unrouteAll({ behavior: 'ignoreErrors' });
        });
      } finally {
        await dp.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-41-14 an ineligible assignee', () => {
  test('E2E-41-14 a demoted assignee is signed out; staff record the failed attempt and arrange the retry to someone else',
    t6('@security', '@cross-08-41'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Outcome demotion');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const d2 = await deliveryPerson(api);
      const d3 = await deliveryPerson(api);
      const owner = await apiSuperAdmin(api);
      const d3Id = (await findUser(owner.session, d3.user.username)).id;
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const p = await outOrder(mSession, await plainOrder(api, k, products), d3);
      const control = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const note = syntheticNote();
      const dp = await userContext(browser, d3.user);
      try {
        const delivery = outcomeUi(dp.page);
        await test.step('D3 opens P; the Super Admin demotes D3; D3\'s Delivered goes to sign-in and writes nothing', async () => {
          expect((await delivery.openFromAccount()).items.map((item) => item.id), 'D3 lists P').toEqual([p.orderId]);
          await changeRole(owner.session, d3Id, 'CUSTOMER', (await readUserRoles(owner.session, d3Id)).rolesVersion);
          await delivery.openDelivered(p.trackingNumber);
          await delivery.confirmDelivered.click();
          await expect(dp.page, 'the revoked session goes to sign-in').toHaveURL(/\/sign-in(?:\?|$)/);
          expect(statusEvents(p.trackingNumber).map((event) => event.toStatus), 'nothing written by D3')
            .toEqual(['CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY']);
        });

        const staff = staffOutcomeUi(m.page);
        await test.step('M sees P Out with the ineligible warning and Record failed attempt, and records it with a note', async () => {
          const detail = await openDispatchDetail(m.page, p);
          expect(detail.deliveryPerson, 'D3, no longer eligible').toEqual({ username: d3.user.username, eligible: false });
          await expect(staff.statusChip('OUT_FOR_DELIVERY')).toBeVisible();
          await expect(staff.ineligibleOut).toBeVisible();
          await expect(staff.recordFailed).toBeVisible();
          await staff.recordFailed.click();
          await expect(staff.failedHint, 'the next person sees this note').toBeVisible();
          await staff.failedBack.click();
          await expect(staff.failedDialog).toBeHidden();
          const failed = await expectStaffDetailResponse(await staffFailInPage(m.page, note), storedOrderOf(p.trackingNumber),
            { id: p.orderId, version: orderVersion(p.trackingNumber) });
          expect(failed.status, 'Failed delivery').toBe('FAILED_DELIVERY');
          await expect(staff.failedRecorded).toBeVisible();
          const reloaded = await openDispatchDetail(m.page, p);
          await expect(staff.statusChip('FAILED_DELIVERY')).toBeVisible();
          await expect(staff.ineligible, 'the Failed warning names the next step').toBeVisible();
          await expect(staff.ineligibleOut).toHaveCount(0);
          await staff.open(staff.history);
          const at = reloaded.history.find((entry) => entry.status === 'FAILED_DELIVERY')!.at;
          await expect(staff.history).toContainText(outcomeCopy.failedEntry(formatDateTime(at), m.user.username, note));
          expect(statusEvents(p.trackingNumber).at(-1), 'the failed row is M\'s')
            .toMatchObject({ toStatus: 'FAILED_DELIVERY', actor: m.user.username });
        });

        const d2Page = await userContext(browser, d2.user);
        try {
          await test.step('M arranges the retry to D2: History shows the change, one assignment row more, D2 sees the Retry chip', async () => {
            const rows = assignmentRows(p.trackingNumber).length;
            const detail = await expectStaffDetailResponse(await retryInPage(m.page, { choose: d2.user.username }),
              storedOrderOf(p.trackingNumber), { id: p.orderId, version: orderVersion(p.trackingNumber) });
            expect(detail.status, 'Out for delivery again').toBe('OUT_FOR_DELIVERY');
            await expect(staff.retrySent).toBeVisible();
            const reloaded = await openDispatchDetail(m.page, p);
            await staff.open(staff.history);
            await expect(staff.history).toContainText(dispatchCopy.changedEntry(d2.user.username,
              formatDateTime(reloaded.assignments.at(-1)!.at), m.user.username));
            expect(assignmentRows(p.trackingNumber), 'exactly one assignment row more').toHaveLength(rows + 1);

            const listed = await outcomeUi(d2Page.page).openFromAccount();
            expect(listed.items.map((item) => item.id), 'D2 sees P').toEqual([p.orderId]);
            await expect(outcomeUi(d2Page.page).retryChip(p.trackingNumber)).toBeVisible();
            await expect(outcomeUi(d2Page.page).previousAttempt(p.trackingNumber)).toHaveText(
              outcomeCopy.previousAttempt(formatDateTime(listed.items[0].previousAttempt!.at), note));
          });
        } finally {
          await d2Page.context.close();
        }

        await test.step('control: an Order out for an eligible D1 has no warning, no Record failed attempt and no Delivered', async () => {
          await openDispatchDetail(m.page, control);
          await expect(staff.statusChip('OUT_FOR_DELIVERY')).toBeVisible();
          await expect(staff.ineligibleOut).toHaveCount(0);
          await expect(staff.ineligible).toHaveCount(0);
          await expect(staff.recordFailed).toHaveCount(0);
          await expect(staff.outcomeControls).toHaveCount(0);
        });
      } finally {
        await changeRole(owner.session, d3Id, 'DELIVERY_PERSON', (await readUserRoles(owner.session, d3Id)).rolesVersion);
        await dp.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-41-15 private data stays private', () => {
  test('E2E-41-15 the note, recipients, contacts and Tracking Numbers stay out of URLs, titles, storage, console and logs',
    t6('@security'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const logOffset = statSync(apiLogPath).size;
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Outcome privacy');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const [ra, rg] = [syntheticRecipient({ addressLine: `${injection.categoryName} Road 7` }), syntheticRecipient()];
      const note = `${injection.categoryName} ${syntheticNote()}`;
      const a = await outOrder(mSession, await plainOrder(api, k, products, ra), d1);
      const gPlaced = await guestReviewOrder(playwright, 'plain', products, rg);
      const g = await failedOrder(mSession, gPlaced, d1, { note });
      const dp = await userContext(browser, d1.user);
      const kPage = await userContext(browser, k, null);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      const recorded = recordPage(dp.page);
      const staffRecorded = recordPage(m.page);
      const customerRecorded = recordPage(kPage.page);
      const caching = recordOrderCaching([dp.context, m.context, kPage.context, guest]);
      const watch = watchForInjection(dp.page);
      const staffWatch = watchForInjection(m.page);
      const titles: string[] = [];
      const stored: string[] = [];
      try {
        let requestId = '';
        await test.step('D1 records A failed with a markup note; M shows it as text; D1 sees it after the retry', async () => {
          const delivery = outcomeUi(dp.page);
          await delivery.openFromAccount();
          const outcome = await delivery.fail(a.trackingNumber, note);
          requestId = outcome.answer.headers()['x-request-id'] ?? '';
          expect(outcome.answer.headers()['cache-control'], 'the failed answer is no-store').toBe('no-store');
          await expectOutcomeResponse(outcome.answer, { id: a.orderId, status: 'FAILED_DELIVERY', previousAttempt: { note } });
          titles.push(await dp.page.title());
          stored.push(await storedText(dp.page));

          const staff = staffOutcomeUi(m.page);
          await openDispatchDetail(m.page, a);
          await expect(staff.lastAttempt).toContainText(note);
          await staff.open(staff.history);
          await expect(staff.history).toContainText(note);
          const retry = await retryInPage(m.page, { keep: d1.user.username });
          expect(retry.headers()['cache-control'], 'the retry answer is no-store').toBe('no-store');
          await expectStaffDetailResponse(retry, storedOrderOf(a.trackingNumber),
            { id: a.orderId, version: orderVersion(a.trackingNumber) });
          titles.push(await m.page.title());
          stored.push(await storedText(m.page));

          await delivery.reload();
          await expect(delivery.previousAttempt(a.trackingNumber)).toContainText(note);
          await watch.assertInert();
          await staffWatch.assertInert();
        });

        await test.step('the Customer and the guest see the failed state but never the note', async () => {
          await expectCustomerOrder(kPage.page, a, 'OUT_FOR_DELIVERY', [note, d1.user.username]);
          const gPage = await guest.newPage();
          const guestRecorded = recordPage(gPage);
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          await trackOrder(gPage, g.trackingNumber, gPlaced.password);
          await expectGuestView(gPage, 'FAILED_DELIVERY', [note, d1.user.username, rg.recipientName]);
          await customerRecorded.settled();
          await guestRecorded.settled();
          expect(holdsAny(customerRecorded.calls.map((call) => call.text).join('\n'), encodedForms(note)),
            'no answer K read holds the note').toBe(false);
          expect(guestRecorded.calls.some((call) => call.path === guestTrackingRoutes.current && call.status === 200),
            'positive control: the guest read its Order').toBe(true);
          expect(holdsAny(guestRecorded.calls.map((call) => call.text).join('\n'), encodedForms(note)),
            'no answer the guest read holds the note').toBe(false);
        });

        const values = [a.trackingNumber, g.trackingNumber, ra.recipientName, ra.mobile, ra.addressLine, rg.recipientName,
          rg.mobile, rg.addressLine, gPlaced.password, k.email, note].flatMap(encodedForms);
        await test.step('no value in a URL, title, stored text or console line', async () => {
          await recorded.settled();
          await staffRecorded.settled();
          expect(holdsAny([...recorded.urls, ...staffRecorded.urls, ...customerRecorded.urls].join('\n'), values),
            'no value in a URL').toBe(false);
          expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
          expect(holdsAny(stored.join('\n'), values), 'no value in storage or cookies').toBe(false);
          expect(holdsAny([...recorded.console, ...staffRecorded.console, ...customerRecorded.console].join('\n'), values),
            'no value in the console').toBe(false);
        });

        await test.step('every outcome and staff answer is no-store; the API log holds the status line and none of the values', async () => {
          const answers = [...recorded.calls, ...staffRecorded.calls].filter((call) =>
            call.method === 'POST' && /\/(failed|retry|delivered|returned)$/.test(call.path));
          expect(answers.length > 0, 'positive control: outcome answers were recorded').toBe(true);
          for (const call of answers) expect(call.status, 'the outcome commands were accepted').toBe(200);
          expect(caching.length > answers.length, 'positive control: Order reads were recorded').toBe(true);
          for (const answer of caching) {
            expect(answer.cacheControl, `an ${answer.path.match(orderAnswer)?.[1]} answer is no-store`).toBe('no-store');
          }
          let slice = '';
          await expect.poll(() => {
            const log = readFileSync(apiLogPath);
            slice = completeLogLines(log.subarray(logOffset).toString('utf8'));
            return hasStatusLog(slice, requestId, 200);
          }, { message: 'the API log has the failed status line', timeout: 10_000 }).toBe(true);
          expect(holdsAny(slice, values), 'the log holds no Order value, password or note').toBe(false);
        });
      } finally {
        await guest.close();
        await kPage.context.close();
        await dp.context.close();
        await m.context.close();
      }
    });
});
