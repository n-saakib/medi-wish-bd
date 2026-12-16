import { readFileSync, statSync } from 'node:fs';
import type { BrowserContext, Page } from '@playwright/test';
import { holdNext, loseFirstResponse, recordPage, storedText } from './accountRecoverySupport';
import { ApiSession, apiStaff, apiSuperAdmin, changeRole, expectError, findUser, readUserRoles } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { syntheticRecipient } from './checkoutSupport';
import {
  collectionApi, deliveredAt, minuteFloor, moneyTimes, recordBody, voidBody,
} from './codCollectionSupport';
import { deliveredOrder, outOrder, returnedOrder } from './deliveryOutcomeSupport';
import { answeredWhere, deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { guestReviewOrder, plainOrder } from './manualReviewSupport';
import { encodedForms } from './profileSupport';
import {
  accountSender, approvedRefund, dhakaDay, logExcess, recordOrderTotal, refundableOrder, seedRecordProducts,
} from './refundSupport';
import { orderVersion } from './staffOrdersSupport';
import { completeLogLines, hasStatusLog } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, frontendUrl, removeRole } from './testApi';
import { formatDateTime } from '../../src/lib/dateTime';
import {
  awaitReportSettled, captureReports, choosePreset, collectedOn, countReportReads, dhakaInstant, emptyReportDays,
  expectedDelta, failReads, figuresOf, hideTab, installReportRequestCounter, isReportRead, lastFullWeek, loosely,
  openReports, pressRefresh, reportApi, reportCopy, reportDelta, reportRequestCount, reportRoutes, reportUi, shiftOrderTo,
  showRange, showTab, textOf, tileTexts, type ReportBody,
} from './reportsSupport';

/**
 * Ticket 50 T6 regression, security and recovery specs (E2E-50-10 to 16). Reports aggregate the whole shared schema, so each
 * case asserts deltas of the API figures read before and after its fixtures (or absolute figures on days `emptyReportDays`
 * found empty). Clock-driven cases install the fake clock before Reports opens, wait for every read in real time
 * (`awaitReportSettled`, because the page's 10 s timeout is a faked timer) and tick `runFor(100)` before a paint-dependent
 * assertion. No Tracking Number, id, password, recipient, amount or reference is written to a title or message.
 *
 * Written test-first on 2026-12-16. Before the feature each test fails at its first positive control: the Reports page and
 * the report route do not exist.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t50', '@t50-T6', ...extra] });

const P = recordOrderTotal;
const periods = ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS'] as const;

/** `text` of the first Data-as-of line of `page`. */
const dataAsOf = (page: Page) => textOf(reportUi(page).dataAsOf);

/** The last `200` read of `capture`. */
const lastOk = (capture: ReturnType<typeof captureReports>) => capture.answered().filter((entry) => entry.status === 200).at(-1)!;

test.describe('E2E-50-10 approved refunds and unpaid Orders do not inflate totals', () => {
  test('E2E-50-10 six Orders move Orders placed and Original order value; only the two collected ones move Collected',
    t6('@regression', '@cross-35-50', '@cross-41-50'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Report inflation');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      const reader = reportApi(mSession);
      try {
        const before = new Map<string, ReportBody>();
        for (const period of periods) before.set(period, await reader.read({ period }));

        await test.step('P1 delivered unpaid, P2 out, P3 returned, P4 collected with an approval, P5 collected with a pending request, P6 collected then voided', async () => {
          await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
          await outOrder(mSession, await plainOrder(api, k, products), d1);
          await returnedOrder(mSession, await plainOrder(api, k, products), d1);
          const p4 = await plainOrder(api, k, products);
          const p4c = await refundableOrder(mSession, p4, d1);
          await approvedRefund(mSession, m.user.username, accountSender(kSession), p4, p4c, { amount: '200.00' });
          const p5 = await plainOrder(api, k, products);
          const p5c = await refundableOrder(mSession, p5, d1);
          const reason = 'Synthetic: the item arrived damaged';
          await accountSender(kSession)(p5, reason, { paid: p5c.amount, refunded: '0.00', canRequestRefund: false, refund: { state: 'REQUESTED', reason } });
          const p6 = await plainOrder(api, k, products);
          await refundableOrder(mSession, p6, d1);
          const voided = await collectionApi(mSession).void(p6.orderId,
            voidBody({ version: orderVersion(p6.trackingNumber), reason: 'Synthetic: recorded on the wrong Order' }));
          expect(voided.status(), 'P6 is voided').toBe(200);
        });

        const expected = expectedDelta({ orders: 6, original: moneyTimes(P, 6), collected: moneyTimes(P, 2) });
        const after = new Map<string, ReportBody>();
        for (const period of periods) {
          after.set(period, await reader.read({ period }));
          expect(reportDelta(figuresOf(before.get(period)!), figuresOf(after.get(period)!)),
            `${period}: Orders placed and values count; money counts only the two collected Orders; refunds stay 0`).toEqual(expected);
        }

        const ui = reportUi(m.page);
        await openReports(m.page);
        await choosePreset(m.page, 'TODAY');
        const refreshed = await pressRefresh(m.page, { period: 'TODAY' });
        expect(figuresOf(refreshed.body)).toEqual(figuresOf(after.get('TODAY')!));
        await ui.expectShows(figuresOf(after.get('TODAY')!), { from: today.today, to: today.today });
      } finally {
        await m.context.close();
        await mSession.dispose();
        await kSession.dispose();
        today.assertSameDay();
      }
    });
});

test.describe('E2E-50-11 polling, hidden tabs and failures', () => {
  test('E2E-50-11 no read at 239 s, one at 240 s with the new collection, none while hidden, one on return, a 503 keeps the data',
    t6('@regression', '@recovery'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Report polling');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const page = m.page;
      const ui = reportUi(page);
      try {
        const p = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
        await installReportRequestCounter(page);
        await page.clock.install();
        const capture = captureReports(page);
        await openReports(page);
        await awaitReportSettled(page, capture);
        await page.clock.pauseAt(new Date(Date.now() + 1000));

        let seen = capture.answered().length;
        await ui.refresh.click();
        await awaitReportSettled(page, capture, seen);
        await page.clock.runFor(100);
        const t0 = lastOk(capture).body!;
        const figures0 = await tileTexts(page);
        const n0 = await reportRequestCount(page);

        const recorded = await collectionApi(mSession).record(p.orderId, recordBody({
          version: orderVersion(p.trackingNumber), amount: P, collectedAt: minuteFloor(deliveredAt(p.trackingNumber)),
        }));
        expect(recorded.status(), 'P is collected while the page waits').toBe(200);

        await test.step('239 s after the attempt start no request is sent', async () => {
          await page.clock.runFor(238_900);
          expect(await reportRequestCount(page), 'no read before the interval').toBe(n0);
          expect(await tileTexts(page)).toEqual(figures0);
        });

        await test.step('at 240 s exactly one scheduled read runs, with the collection and a later asOf', async () => {
          seen = capture.answered().length;
          const entries = capture.entries.length;
          await page.clock.runFor(1_000);
          await awaitReportSettled(page, capture, seen);
          await page.clock.runFor(100);
          expect(countReportReads(capture.entries, entries), 'one scheduled read').toBe(1);
          const next = lastOk(capture).body!;
          expect(Date.parse(next.asOf), 'asOf is strictly later than T0').toBeGreaterThan(Date.parse(t0.asOf));
          expect(reportDelta(figuresOf(t0), figuresOf(next)), 'the new collection is in the figures').toEqual(expectedDelta({ collected: P }));
          await ui.expectShows(figuresOf(next));
        });

        await test.step('30 hidden minutes send nothing; on return one read runs at once', async () => {
          await hideTab(page);
          const n1 = await reportRequestCount(page);
          await page.clock.runFor(30 * 60 * 1000);
          expect(await reportRequestCount(page), 'no request while hidden').toBe(n1);
          seen = capture.answered().length;
          const entries = capture.entries.length;
          await showTab(page);
          await page.clock.runFor(100); // the return read is a 0 ms timer and the clock is paused
          await awaitReportSettled(page, capture, seen);
          await page.clock.runFor(100);
          expect(countReportReads(capture.entries, entries), 'one read on return').toBe(1);
          expect(await reportRequestCount(page) - n1, 'at most the read and its 401 leg').toBeLessThanOrEqual(2);
        });

        await test.step('a 503 on the next scheduled read keeps the figures and the last successful time, with the warn alert', async () => {
          const okAsOf = lastOk(capture).body!.asOf;
          const figures = await tileTexts(page);
          const shownAsOf = await dataAsOf(page);
          const stop = await failReads(page, 503);
          seen = capture.answered().length;
          await page.clock.runFor(240_000);
          await awaitReportSettled(page, capture, seen);
          await page.clock.runFor(100);
          await expect(ui.refreshAlert).toBeVisible();
          await expect(ui.refreshAlert).toContainText(loosely(reportCopy.refreshFailed(formatDateTime(okAsOf))));
          expect(await tileTexts(page), 'the figures stay').toEqual(figures);
          expect(await dataAsOf(page), 'Data as of is still the last successful time').toBe(shownAsOf);
          await expect(ui.main.getByText(/updated/i), 'a failed read claims no update').toHaveCount(0);
          await stop();

          seen = capture.answered().length;
          await ui.retry.click();
          await awaitReportSettled(page, capture, seen);
          await page.clock.runFor(100);
          await expect(ui.refreshAlert, 'the alert is gone').toHaveCount(0);
          expect(Date.parse(lastOk(capture).body!.asOf), 'the new answer is later').toBeGreaterThan(Date.parse(okAsOf));
        });
      } finally {
        await m.context.close();
        await mSession.dispose();
        today.assertSameDay();
      }
    });
});

test.describe('E2E-50-12 failures are honest', () => {
  test('E2E-50-12 a failed first load, a 500, an abort and a lost response each show the right alert and recover',
    t6('@recovery'), async ({ browser }) => {
      test.setTimeout(360_000);
      const m = await staffContext(browser, 'moderator');
      const page = m.page;
      const ui = reportUi(page);
      const recorded = recordPage(page);
      try {
        await test.step('(a) the first load answered 503: the danger alert with Retry, no zeros, no Data as of', async () => {
          const stop = await failReads(page, 503);
          await settledGoto(page, reportRoutes.page);
          await expect(ui.alert).toContainText(loosely(reportCopy.loadFailed));
          await expect(ui.retry).toBeVisible();
          await expect(ui.totals, 'no zero totals shown as data').toHaveCount(0);
          await expect(ui.dataAsOf).toHaveCount(0);
          await stop();
          const answered = answeredWhere(page, isReportRead);
          await ui.retry.click();
          expect((await answered).status()).toBe(200);
          await expect(ui.tiles.orders.value).toBeVisible();
          await expect(ui.alert).toHaveCount(0);
        });

        const refreshOutcome = async (stop: () => Promise<void>) => {
          const figures = await tileTexts(page);
          const shownAsOf = await dataAsOf(page);
          await ui.refresh.click();
          await expect(ui.refreshAlert).toBeVisible();
          expect(await tileTexts(page), 'the figures stay').toEqual(figures);
          expect(await dataAsOf(page), 'Data as of stays').toBe(shownAsOf);
          await stop();
          const answered = answeredWhere(page, isReportRead);
          await ui.refresh.click();
          expect((await answered).status()).toBe(200);
          await expect(ui.refreshAlert, 'a success clears the alert').toHaveCount(0);
        };

        await test.step('(b) a Refresh answered 500 keeps the figures and shows the warn alert; the next Refresh clears it', async () => {
          await refreshOutcome(await failReads(page, 500));
        });
        await test.step('(c) a network abort behaves the same', async () => {
          await refreshOutcome(await failReads(page, 'abort'));
        });
        await test.step('(c) a lost response behaves the same: the server answered, the page never received it', async () => {
          const answers = await loseFirstResponse(page, isReportRead);
          await refreshOutcome(async () => { /* the first answer is lost once; the second is delivered */ });
          expect(answers[0]?.status, 'the server did answer the lost read').toBe(200);
        });

        await recorded.settled();
        const figures = (await tileTexts(page));
        for (const message of recorded.console) {
          for (const text of Object.values(figures)) {
            if (/\d{3}/.test(text)) expect(message, 'the console shows no figure').not.toContain(text);
          }
        }
      } finally {
        await m.context.close();
      }
    });
});

test.describe('E2E-50-13 overlapping reads', () => {
  test('E2E-50-13 a double press is one logical read; a late Last 7 days answer never replaces Today',
    t6('@concurrency'), async ({ browser }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const page = m.page;
      const ui = reportUi(page);
      try {
        await installReportRequestCounter(page);
        const capture = captureReports(page);
        await openReports(page);
        await awaitReportSettled(page, capture);

        await test.step('(a) a double press while the read is held sends one logical read and Refresh is disabled and busy', async () => {
          const release = await holdNext(page, isReportRead);
          const entries = capture.entries.length;
          const calls = await reportRequestCount(page);
          await ui.refresh.dblclick();
          await expect(ui.refresh).toBeDisabled();
          await expect(ui.refresh).toHaveAttribute('aria-busy', 'true');
          const seen = capture.answered().length;
          release();
          await awaitReportSettled(page, capture, seen);
          expect(countReportReads(capture.entries, entries), 'one logical read').toBe(1);
          expect(await reportRequestCount(page) - calls, 'the read and at most its 401 leg').toBeLessThanOrEqual(2);
        });

        await test.step('(b) Today is pressed while the Last 7 days read is held: the late answer never replaces it', async () => {
          const release = await holdNext(page, isReportRead);
          await ui.preset('LAST_7_DAYS').click();
          const todayShown = await choosePreset(page, 'TODAY');
          await ui.expectShows(figuresOf(todayShown.body), { from: today.today, to: today.today });
          const todayAsOf = await dataAsOf(page);
          release();
          await expect.poll(() => capture.answered().some((entry) => entry.query === '?period=LAST_7_DAYS' && entry.status === 200),
            { message: 'positive control: the held answer was delivered', timeout: 30_000 }).toBe(true);
          await capture.settled();
          const delivered = capture.answered().map((entry) => entry.query);
          expect(delivered.lastIndexOf('?period=LAST_7_DAYS') > delivered.lastIndexOf('?period=TODAY'), 'the 7-day answer came after Today\'s').toBe(true);
          await expect(ui.preset('TODAY')).toHaveAttribute('aria-pressed', 'true');
          await ui.expectShows(figuresOf(todayShown.body), { from: today.today, to: today.today });
          expect(await dataAsOf(page), 'Data as of belongs to the shown answer').toBe(todayAsOf);
          expect(figuresOf(todayShown.body)).toEqual(figuresOf(await reportApi(mSession).read({ period: 'TODAY' })));
        });
      } finally {
        await m.context.close();
        await mSession.dispose();
        today.assertSameDay();
      }
    });
});

test.describe('E2E-50-14 authority', () => {
  test('E2E-50-14 other roles are redirected, a demoted Moderator goes to sign-in and a defensive 403 stops the reads',
    t6('@security', '@cross-03-50', '@cross-08-50'), async ({ browser, api }) => {
      test.setTimeout(360_000);
      const k = await registerThroughApi(api);
      const kSession = await ApiSession.signIn(k);
      const d1 = await deliveryPerson(api);
      const owner = await apiSuperAdmin(api);
      const a = await apiStaff(api, 'ADMIN');
      const m2 = await apiStaff(api, 'MODERATOR');
      const m3 = await apiStaff(api, 'MODERATOR');
      const contexts: BrowserContext[] = [];
      try {
        await test.step('positive control: an Admin reads 200; a Customer and a DeliveryPerson are 403; no Bearer is 401', async () => {
          await reportApi(a.session).read({ period: 'TODAY' });
          await expectError(await reportApi(kSession).raw('period=TODAY'), 403, 'ACCESS_DENIED');
          await expectError(await reportApi(d1.session).raw('period=TODAY'), 403, 'ACCESS_DENIED');
          await expectError(await reportApi(a.session).raw('period=TODAY', null), 401, 'AUTHENTICATION_REQUIRED');
        });

        for (const [name, user] of [['Customer', k], ['DeliveryPerson', d1.user]] as const) {
          await test.step(`${name} is redirected to the account page and no report request is sent`, async () => {
            const staff = await userContext(browser, user);
            contexts.push(staff.context);
            await installReportRequestCounter(staff.page);
            const capture = captureReports(staff.page);
            await settledGoto(staff.page, reportRoutes.page);
            await expect(staff.page).toHaveURL(/\/account(\?|$)/);
            expect(await reportRequestCount(staff.page), 'no report request').toBe(0);
            expect(capture.entries.filter((entry) => entry.status === 200), 'none answered 200').toEqual([]);
            await expect(reportUi(staff.page).totals).toHaveCount(0);
          });
        }

        await test.step('a signed-out visitor goes to sign-in', async () => {
          const context = await browser.newContext({ baseURL: frontendUrl });
          contexts.push(context);
          const page = await context.newPage();
          await installReportRequestCounter(page);
          await settledGoto(page, reportRoutes.page);
          await expect(page).toHaveURL(/\/sign-in(\?|$)/);
          expect(await reportRequestCount(page), 'no report request').toBe(0);
        });

        await test.step('M2 is demoted while Reports is open: Refresh answers 401 and the page goes to sign-in with no totals', async () => {
          const staff = await userContext(browser, m2.user, '/staff');
          contexts.push(staff.context);
          await openReports(staff.page);
          const m2Id = (await findUser(owner.session, m2.user.username)).id;
          await changeRole(owner.session, m2Id, 'CUSTOMER', (await readUserRoles(owner.session, m2Id)).rolesVersion);
          const capture = captureReports(staff.page);
          await reportUi(staff.page).refresh.click();
          await expect(staff.page).toHaveURL(/\/sign-in(\?|$)/);
          expect(capture.entries.some((entry) => entry.status === 401), 'the Refresh was answered 401').toBe(true);
          expect(capture.entries.filter((entry) => entry.status === 200), 'and never 200').toEqual([]);
          await expect(reportUi(staff.page).totals, 'no totals stay on screen').toHaveCount(0);
          await expectError(await reportApi(m2.session).raw('period=TODAY', m2.session.accessToken), 401, 'AUTHENTICATION_REQUIRED');
        });

        await test.step('M3 loses the role in SQL while the session lives: the scheduled read gets 403, the alert shows, totals clear and no read follows', async () => {
          const staff = await userContext(browser, m3.user, '/staff');
          contexts.push(staff.context);
          const page = staff.page;
          const ui = reportUi(page);
          await installReportRequestCounter(page);
          await page.clock.install();
          const capture = captureReports(page);
          await openReports(page);
          await awaitReportSettled(page, capture);
          await page.clock.pauseAt(new Date(Date.now() + 1000));
          const seen = capture.answered().length;
          await ui.refresh.click();
          await awaitReportSettled(page, capture, seen);
          await page.clock.runFor(100);

          removeRole(m3.user.username, 'MODERATOR');
          const answered = capture.answered().length;
          await page.clock.runFor(240_000);
          await awaitReportSettled(page, capture, answered);
          await page.clock.runFor(100);
          await expect(ui.alert).toContainText(loosely(reportCopy.denied));
          await expect(ui.totals, 'the totals are cleared').toHaveCount(0);
          expect(capture.entries.some((entry) => entry.status === 403), 'the server answered 403').toBe(true);
          await expectError(await reportApi(m3.session).raw('period=TODAY'), 403, 'ACCESS_DENIED');

          const requests = await reportRequestCount(page);
          await page.clock.runFor(240_000);
          await page.waitForTimeout(1_000);
          expect(await reportRequestCount(page), 'no further report request after the second interval').toBe(requests);
        });
      } finally {
        for (const context of contexts) await context.close();
        for (const session of [kSession, d1.session, owner.session, a.session, m2.session, m3.session]) await session.dispose();
      }
    });
});

test.describe('E2E-50-15 no leaks', () => {
  test('E2E-50-15 no figure or customer detail reaches the URL, storage, console or the API log',
    t6('@security'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const logOffset = statSync(apiLogPath).size;
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Report leaks');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const recipient = syntheticRecipient({ recipientName: 'Ilyas Moonbrook', mobile: '01911223045', addressLine: 'Moonbrook Terrace 63' });
      const guestRecipient = syntheticRecipient({ recipientName: 'Fenna Ashgrove', mobile: '01644556078', addressLine: 'Ashgrove Yard 29' });
      const recorded = recordPage(m.page);
      try {
        const [empty] = await emptyReportDays(mSession, 1);
        const order = await plainOrder(api, k, products, recipient);
        const guest = await guestReviewOrder(playwright, 'plain', products, guestRecipient);
        await collectedOn(mSession, order, d1,
          { placed: dhakaInstant(empty, '10:00'), delivered: dhakaInstant(empty, '13:00'), collected: dhakaInstant(empty, '14:00') },
          { amount: logExcess, note: 'Synthetic: the customer overpaid', actor: m.user.username });
        const ui = reportUi(m.page);
        const capture = captureReports(m.page);
        await openReports(m.page);
        const shown = await showRange(m.page, empty, empty);
        await capture.settled();
        expect(shown.body.collected, 'the day holds only the fixture\'s own money').toBe(logExcess);
        expect(shown.body.netCollections).toBe(logExcess);

        const strings = new Set<string>();
        for (const entry of capture.entries) {
          for (const value of [entry.body?.originalOrderValue, entry.body?.collected, entry.body?.refunded, entry.body?.netCollections]) {
            if (value !== undefined && /^\d{3,}\./.test(value)) {
              strings.add(value);
              strings.add(value.replace(/\B(?=(\d{3})+(?!\d))/g, ','));
              strings.add(`৳${value.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`);
            }
          }
        }
        expect(strings.has(logExcess), 'the log-secret amount is among the searched strings').toBe(true);
        const identifiers = [order.trackingNumber, guest.trackingNumber, recipient.recipientName, recipient.mobile,
          recipient.addressLine, guestRecipient.recipientName, guestRecipient.mobile, guestRecipient.addressLine];

        await test.step('the URL has no query; storage and console hold no figure or identifier', async () => {
          expect(new URL(m.page.url()).search).toBe('');
          const stored = await storedText(m.page);
          const pageText = await m.page.evaluate(() => `${document.title}\n${document.body.innerText}\n${location.href}`);
          await recorded.settled();
          for (const needle of strings) {
            expect(stored, 'storage holds no figure').not.toContain(needle);
            for (const message of recorded.console) expect(message, 'the console holds no figure').not.toContain(needle);
          }
          for (const identifier of identifiers) {
            for (const form of encodedForms(identifier)) {
              expect(pageText, 'the page names no customer or Order').not.toContain(form);
              expect(stored).not.toContain(form);
              for (const message of recorded.console) expect(message).not.toContain(form);
            }
          }
          await expect(ui.heading).toBeVisible();
        });

        await test.step('every report answer is no-store; the log holds no identifier, amount or figure outside @timestamp', async () => {
          expect(capture.entries.every((entry) => entry.cacheControl.includes('no-store')), 'every answer is no-store').toBe(true);
          const requestId = lastOk(capture).requestId;
          expect(requestId, 'the answer is correlated').not.toBe('');
          await expect.poll(() => hasStatusLog(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'), requestId, 200),
            { message: 'positive control: the log has the HTTP response line of the read', timeout: 30_000 }).toBe(true);
          const lines = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8')).split(/\r?\n/).filter((line) => line.startsWith('{'));
          expect(lines.length > 0, 'the log has lines').toBe(true);
          for (const line of lines) {
            const record = JSON.parse(line) as Record<string, unknown>;
            delete record['@timestamp'];
            const text = JSON.stringify(record);
            for (const needle of [...strings, ...identifiers.flatMap((identifier) => encodedForms(identifier))]) {
              expect(text, 'a log line holds no identifier or figure').not.toContain(needle);
            }
          }
        });
      } finally {
        await m.context.close();
        await mSession.dispose();
        today.assertSameDay();
      }
    });
});

for (const timezoneId of ['America/Los_Angeles', 'Pacific/Kiritimati']) {
  for (const clockDay of ['Monday', 'Tuesday'] as const) {
    test.describe(`E2E-50-16 Dhaka dates in ${timezoneId} (${clockDay} clock)`, () => {
      test.use({ timezoneId });

      test(`E2E-50-16 the date limit and the time shown are Dhaka's, not the browser's (${timezoneId}, clock on Dhaka ${clockDay})`,
        t6('@compat'), async ({ browser, actors, api }) => {
          test.setTimeout(360_000);
          const today = dhakaDay();
          const week = lastFullWeek(today.today);
          const admin = await actors('admin');
          const products = await seedRecordProducts(admin, 'Report zones');
          const k = await registerThroughApi(api);
          const m = await staffContext(browser, 'moderator');
          const mSession = await ApiSession.signIn(m.user);
          const reader = reportApi(mSession);
          const ui = reportUi(m.page);
          try {
            expect(await m.page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'the browser zone').toBe(timezoneId);
            const ranges = { mon: { from: week.mon, to: week.mon }, tue: { from: week.tue, to: week.tue }, both: { from: week.mon, to: week.tue } };
            const before = { mon: await reader.read(ranges.mon), tue: await reader.read(ranges.tue), both: await reader.read(ranges.both) };
            const late = await plainOrder(api, k, products);
            const early = await plainOrder(api, k, products);
            shiftOrderTo(late.trackingNumber, dhakaInstant(week.mon, '23:59'));
            shiftOrderTo(early.trackingNumber, dhakaInstant(week.tue, '00:01'));

            const fixed = clockDay === 'Monday' ? `${week.mon}T17:59:30Z` : `${week.mon}T18:00:30Z`;
            const limit = clockDay === 'Monday' ? week.mon : week.tue;
            await m.page.clock.setFixedTime(new Date(fixed));
            await installReportRequestCounter(m.page);
            const capture = captureReports(m.page);
            await openReports(m.page);
            await ui.preset('custom').click();
            await expect(ui.from).toHaveAttribute('max', limit);
            await expect(ui.to).toHaveAttribute('max', limit);

            const check = async (name: 'mon' | 'tue' | 'both', orders: number) => {
              const range = ranges[name];
              const shown = await showRange(m.page, range.from, range.to);
              const api = await reader.read(range);
              expect(figuresOf(shown.body), `${name} equals the API`).toEqual(figuresOf(api));
              expect(reportDelta(figuresOf(before[name]), figuresOf(api)).ordersPlaced, `${name} moved by its Orders`).toBe(orders);
              await ui.expectShows(figuresOf(api), range);
              await expect(ui.dataAsOf, 'the time is shown in Asia/Dhaka').toHaveText(reportCopy.dataAsOf(shown.body.asOf));
            };

            if (clockDay === 'Monday') {
              const requests = await reportRequestCount(m.page);
              await ui.from.fill(week.mon);
              await ui.to.fill(week.tue);
              await ui.show.click();
              await expect(ui.problem(reportCopy.problems.future), 'Tuesday is after Dhaka today').toBeVisible();
              expect(await reportRequestCount(m.page), 'nothing was sent').toBe(requests);
              await check('mon', 1);
            } else {
              await check('both', 2);
              await check('mon', 1);
              await check('tue', 1);
            }
            await capture.settled();
          } finally {
            await m.context.close();
            await mSession.dispose();
            today.assertSameDay();
          }
        });
    });
  }
}
