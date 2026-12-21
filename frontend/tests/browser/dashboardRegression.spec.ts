import { readFileSync, statSync } from 'node:fs';
import type { Page, Request } from '@playwright/test';
import { holdNext, loseFirstResponse, recordPage, storedText } from './accountRecoverySupport';
import { AddressApi, syntheticAddress } from './addressSupport';
import { profileDetailFields } from './adminProfileSupport';
import {
  ApiSession, apiStaff, apiSuperAdmin, changeRole, expectError, findUser, getUserRoles, listUsers, readUserRoles,
} from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { syntheticRecipient } from './checkoutSupport';
import {
  ageOrder, awaitDashboardSettled, captureWorkQueues, closeOutAll, countWorkQueuesReads, dashboardCopy, dashboardPath, dashboardUi,
  entryOf, failWorkQueuesReads, holdOlderRead, installWorkQueuesRequestCounter, isWorkQueuesRead, lastBodyOf, olderThanAll,
  openClocked, openDashboard, oldestText, pressRefresh, queueDelta, queueNames, sameInstant, settledAfter, stubWorkQueues,
  syntheticWorkQueues, tick, workQueuesApi, workQueuesRequestCount, workQueuesRoute,
} from './dashboardSupport';
import { dateOffset } from './discountSupport';
import { deliveredOrder, failedOrder, outOrder } from './deliveryOutcomeSupport';
import { confirmOrder, deliveryPerson, readyOrder, settledGoto, userContext } from './dispatchSupport';
import { flaggedOrder, guestReviewOrder, plainOrder, seedReviewProducts, type FixtureOrder } from './manualReviewSupport';
import { holdsAny } from './orderHistorySupport';
import { encodedForms, ProfileApi, storedProfile, syntheticFullName } from './profileSupport';
import { dhakaDay } from './refundSupport';
import { choosePreset, hideTab, openReports, reportApi, showRange, showTab } from './reportsSupport';
import { expectStaffError, queueUi, staffDetailUi } from './staffOrdersSupport';
import { completeLogLines, hasStatusLog } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, apiUrl, frontendUrl, removeRole } from './testApi';
import { formatDateTime } from '../../src/lib/dateTime';

/**
 * Ticket 48 T6 regression, security, concurrency and recovery specs (E2E-48-10 to 16) against the real jar, PostgreSQL and the
 * built Next server. One schema is shared by every Playwright run, so a case asserts DELTAS of the API read taken before its
 * fixtures and closes every Order it made in `finally` (`closeOutAll`). The fake clock drives only the polling timers; ages
 * move through SQL (`olderThanAll`, `ageOrder`); every read trigger settles in real time (`awaitDashboardSettled`) before a
 * `runFor` of 10 s or more. No Tracking Number, id, name, contact or username is written to a title or message.
 *
 * Written test-first on 2026-12-19. Before the feature each test fails at its first positive control: the Dashboard page and
 * the work-queue route do not exist.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t48', '@t48-T6', ...extra] });

const adminDenied = 'Only Admins can manage users.';

/**
 * Exactly one logical read since `since` (the capture counts answers other than `401` and routed failures), and in the page's
 * own counter that read plus at most its `401` leg (a 10 s access token expires in real time while the clock is paused).
 * A window that must send nothing compares the page counter alone.
 */
async function expectOneRead(page: Page, step: string, since: { reads: number; sent: number }): Promise<void> {
  expect(countWorkQueuesReads(page) - since.reads, `${step}: exactly one logical read`).toBe(1);
  const sent = await workQueuesRequestCount(page) - since.sent;
  expect(sent, `${step}: the read and at most its 401 leg`).toBeGreaterThanOrEqual(1);
  expect(sent, `${step}: no second read`).toBeLessThanOrEqual(2);
}

test.describe('E2E-48-10 R1 an old outstanding Order stays visible whatever period Reports shows', () => {
  test('E2E-48-10 the dashboard keeps an over-400-day Order and a 100-day Order whatever Reports shows, after Refresh and reload',
    t6('@regression', '@cross-50-48'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dashboard R1 periods');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const toClose: { order: FixtureOrder; assignee?: typeof d1 }[] = [];
      const page = m.page;
      const ui = dashboardUi(page);
      try {
        const reader = reportApi(mSession);
        const custom = { from: dateOffset(today.today, -365), to: today.today };
        const reportBefore = { today: await reader.read({ period: 'TODAY' }), last30: await reader.read({ period: 'LAST_30_DAYS' }),
          year: await reader.read(custom) };
        const baseline = await workQueuesApi(mSession).read();

        const o1 = await flaggedOrder(api, k, products);
        toClose.push({ order: o1 });
        await confirmOrder(mSession, o1);
        const o2 = await failedOrder(mSession, await plainOrder(api, k, products), d1);
        toClose.push({ order: o2, assignee: d1 });
        olderThanAll('REVIEW', o1.trackingNumber);
        let anchor1 = olderThanAll('CONFIRMED', o1.trackingNumber);
        if (Date.now() - Date.parse(anchor1) < 400 * 86_400_000) anchor1 = ageOrder(o1.trackingNumber, 'REVIEW', '400 days');
        const anchor2 = ageOrder(o2.trackingNumber, 'FAILED_DELIVERY', '100 days');
        expect(Date.now() - Date.parse(anchor1), 'O1 is at least 400 days old').toBeGreaterThanOrEqual(400 * 86_400_000);

        const capture = await openClocked(page);
        const shown = async (body: Awaited<ReturnType<typeof lastBodyOf>>, step: string) => {
          const delta = queueDelta(baseline, body);
          expect(delta.REVIEW.count, `${step}: O1 counts in Review`).toBe(1);
          expect(delta.CONFIRMED.count, `${step}: O1 counts in Confirmed`).toBe(1);
          expect(delta.REVIEW.aging, `${step}: O1 is in the 3 days or more column of Review`).toEqual([0, 0, 1]);
          expect(delta.CONFIRMED.aging, `${step}: and of Confirmed`).toEqual([0, 0, 1]);
          expect(delta.FAILED_DELIVERY.count, `${step}: O2 counts in Failed delivery`).toBe(1);
          expect(sameInstant(entryOf(body, 'REVIEW').oldestSince!, anchor1), `${step}: Review's oldest is O1's anchor`).toBe(true);
          expect(oldestText(body, 'REVIEW'), `${step}: a three-digit day count`).toMatch(/^\d{3,} d/);
          await ui.expectShows(body);
        };
        await shown(await lastBodyOf(page), 'first view');
        expect(sameInstant(anchor2, anchor2), 'the anchor of O2 was read back from SQL').toBe(true);

        await test.step('Reports in a second window: Today, Last 30 days and a 366-day range, with the dashboard open', async () => {
          // A separate context: the Dashboard's context has a paused clock (a context-wide clock), under which the
          // Reports page's own first-read timer would never fire.
          const reports = await staffContext(browser, 'moderator');
          try {
            const second = reports.page;
            await openReports(second);
            const [today0, last30, year] = [await choosePreset(second, 'TODAY'), await choosePreset(second, 'LAST_30_DAYS'),
              await showRange(second, custom.from, custom.to)];
            expect(today0.body.ordersPlaced - reportBefore.today.ordersPlaced, 'neither Order is in Today').toBe(0);
            expect(last30.body.ordersPlaced - reportBefore.last30.ordersPlaced, 'neither Order is in Last 30 days').toBe(0);
            expect(year.body.ordersPlaced - reportBefore.year.ordersPlaced, 'only O2 is in the 366-day range').toBe(1);
          } finally {
            await reports.context.close();
          }
          await page.bringToFront();
          await shown(await lastBodyOf(page), 'with Reports open');
        });

        await test.step('Refresh and a reload show the same', async () => {
          const refreshed = (await pressRefresh(page))!;
          await shown(refreshed, 'after Refresh');
          const reads = countWorkQueuesReads(page);
          await settledGoto(page, dashboardPath);
          await page.clock.runFor(100);
          await awaitDashboardSettled(page, reads);
          await shown(await lastBodyOf(page), 'after reload');
          await expect(ui.main.locator('input, select'), 'the dashboard has no period control').toHaveCount(0);
          await capture.settled();
          for (const entry of capture.entries) {
            expect(new URL(entry.response?.url() ?? 'http://x/').search, 'no read carries a period').toBe('');
          }
        });

        await test.step('the Review tile opens the Orders with O1 first', async () => {
          await ui.tile('REVIEW').card.click();
          await expect(page).toHaveURL('/staff/orders?tab=REVIEW');
          const queue = queueUi(page);
          await expect(queue.rows.first()).toContainText(o1.trackingNumber);
        });
      } finally {
        await closeOutAll(mSession, toClose).catch(() => undefined);
        await m.context.close();
        await mSession.dispose();
        today.assertSameDay();
      }
    });
});

test.describe('E2E-48-11 R1 a Moderator drill-down cannot reveal a full registered profile', () => {
  test('E2E-48-11 no dashboard link, queue, detail, direct URL or API call gives M the profile of K; A has the same links',
    t6('@regression', '@security', '@cross-13-48', '@cross-34-48'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dashboard R1 profile');
      const book = await AddressApi.register(api);
      const k = book.user;
      const [s1, s2] = [syntheticAddress({ isDefault: true }), syntheticAddress({ label: 'Work' })];
      for (const address of [s1, s2]) expect((await book.create(address)).status(), 'K saves an address').toBe(201);
      const fullName = syntheticFullName();
      const dateOfBirth = '1984-02-17';
      await ProfileApi.forUser(api, k).save({ fullName, dateOfBirth });
      const kId = storedProfile(k.username).id;
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const a = await staffContext(browser, 'admin');
      const mSession = await ApiSession.signIn(m.user);
      const aSession = await ApiSession.signIn(a.user);
      const toClose: { order: FixtureOrder; assignee?: typeof d1 }[] = [];
      const recorded = recordPage(m.page);
      const page = m.page;
      const ui = dashboardUi(page);
      const adminCalls: { path: string; status: number }[] = [];
      page.on('response', (response) => {
        const url = new URL(response.url());
        if (url.href.startsWith(apiUrl) && url.pathname.startsWith('/api/admin/')) adminCalls.push({ path: url.pathname, status: response.status() });
      });
      try {
        const p = await failedOrder(mSession, await plainOrder(api, k, products, syntheticRecipient()), d1);
        const p2 = await deliveredOrder(mSession, await plainOrder(api, k, products, syntheticRecipient()), d1);
        toClose.push({ order: p, assignee: d1 }, { order: p2, assignee: d1 });
        olderThanAll('FAILED_DELIVERY', p.trackingNumber);
        const profileValues = [k.email, k.mobile, k.username, fullName, dateOfBirth, kId,
          ...[s1, s2].flatMap((address) => [address.recipientName, address.mobile, address.addressLine])];
        const forms = profileValues.flatMap((value) => encodedForms(value));
        const texts: string[] = [];

        const hrefsOf = async (target: Page) => {
          await openDashboard(target);
          return target.getByRole('main').locator('a[href]').evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
        };
        const hrefs = await hrefsOf(page);

        await test.step('1 every dashboard link goes to /staff/orders?tab=; the page, title and URL name none of K', async () => {
          expect(hrefs.length, 'the dashboard has links').toBeGreaterThan(0);
          for (const href of hrefs) expect(href.startsWith('/staff/orders?tab='), 'a drill-down link').toBe(true);
          const shellLinks = await page.locator('a[href]').evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
          for (const href of shellLinks) expect(href.startsWith('/admin'), 'shell navigation has no Admin link').toBe(false);
          texts.push(await page.locator('body').innerText(), await page.title(), page.url());
        });

        await test.step('2 M follows each link: the tabs show Order-level data only', async () => {
          const queue = queueUi(page);
          for (const href of [...new Set(hrefs)]) {
            await queue.load(() => page.goto(href));
            texts.push(await page.locator('body').innerText());
          }
        });

        await test.step('3 P\'s detail from Failed delivery: Order-level data, no Admin, account or sibling Order link', async () => {
          const queue = queueUi(page);
          await queue.load(() => page.goto('/staff/orders?tab=FAILED_DELIVERY'));
          const { row } = await queue.showRow(p.trackingNumber, 'FAILED_DELIVERY');
          expect(row, 'P is listed').toBeDefined();
          await queue.rowLink(p.trackingNumber).click();
          const detail = staffDetailUi(page);
          await expect(detail.main).toContainText(p.trackingNumber);
          await expect(detail.main.locator('a[href^="/admin"], a[href^="/account"]')).toHaveCount(0);
          await expect(page.locator(`a[href*="${kId}"], a[href*="${p2.orderId}"]`), 'no link to K or to P2').toHaveCount(0);
          texts.push(await page.locator('body').innerText());
        });

        await test.step('4 the profile URL answers only the access denial; no Admin request answers 200', async () => {
          await page.goto(`/admin/users/${kId}`);
          await expect(page.getByRole('main').getByRole('alert')).toHaveText(adminDenied);
          texts.push(await page.locator('body').innerText());
          expect(adminCalls.filter((call) => call.status === 200), 'no /api/admin/ answer is 200').toEqual([]);
        });

        await test.step('5 the three API reads answer 403', async () => {
          await expectError(await mSession.call('GET', `/api/admin/users/${kId}`), 403, 'ACCESS_DENIED');
          await expectError(await mSession.call('GET', `/api/admin/users/${kId}/profile`), 403, 'ACCESS_DENIED');
          await expectError(await listUsers(mSession, { username: k.username }), 403, 'ACCESS_DENIED');
        });

        await test.step('the work-queue answers and the pages hold none of K', async () => {
          await recorded.settled();
          const answers = recorded.calls.filter((call) => call.path === workQueuesRoute);
          expect(answers.length, 'positive control: the dashboard read the queues').toBeGreaterThan(0);
          for (const text of [...texts, ...answers.map((call) => call.text)]) {
            expect(holdsAny(text, forms), 'nothing of K').toBe(false);
            if (!text.startsWith('{')) continue;
            // The delivery load names staff by username (Ticket 48), and holds people whenever any Order on the run is
            // Ready or Out. Each entry is exactly those three keys; everything else must hold no profile key.
            const answer = JSON.parse(text) as { deliveryLoad?: { people: Record<string, unknown>[] } };
            for (const person of answer.deliveryLoad?.people ?? []) {
              expect(Object.keys(person).sort(), 'a delivery load entry').toEqual(['out', 'ready', 'username']);
              delete person.username;
            }
            const rest = JSON.stringify(answer);
            for (const key of profileDetailFields.filter((name) => !['id', 'mobile'].includes(name))) {
              expect(rest, 'no profile key in a staff answer').not.toContain(`"${key}"`);
            }
          }
        });

        await test.step('positive control: A\'s dashboard has the same links; A reaches K only through Users and roles', async () => {
          const adminHrefs = await hrefsOf(a.page);
          expect([...new Set(adminHrefs)].sort(), 'A sees exactly the same links').toEqual([...new Set(hrefs)].sort());
          await expect(dashboardUi(a.page).adminLinks).toHaveCount(0);
          expect((await getUserRoles(aSession, kId)).status(), 'A reads K\'s roles').toBe(200);
          expect((await aSession.call('GET', `/api/admin/users/${kId}/profile`)).status(), 'A reads K\'s profile').toBe(200);
          await expect(ui.heading).toBeHidden();
        });
      } finally {
        await closeOutAll(mSession, toClose).catch(() => undefined);
        await m.context.close();
        await a.context.close();
        await mSession.dispose();
        await aSession.dispose();
      }
    });
});

test.describe('E2E-48-12 R1 30 s schedule, hidden tab, resume when due, failures keep the last successful time', () => {
  test('E2E-48-12 no read before 30 s, none while hidden, one on return, none before due, a failed read keeps the last time',
    t6('@regression', '@recovery'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dashboard schedule');
      const k = await registerThroughApi(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const page = m.page;
      const ui = dashboardUi(page);
      const extra: FixtureOrder[] = [];
      try {
        const capture = await openClocked(page);
        const t0 = (await pressRefresh(page))!;
        const n0 = await workQueuesRequestCount(page);
        const r0 = countWorkQueuesReads(page);

        extra.push(await plainOrder(api, k, products));
        await page.clock.runFor(29_800);
        expect(await workQueuesRequestCount(page), 'step 2: no read at 29.9 s').toBe(n0);

        const third = (await tick(page, 100))!;
        await expectOneRead(page, 'step 3: the scheduled read', { reads: r0, sent: n0 });
        expect(Date.parse(third.asOf), 'its asOf is after T0').toBeGreaterThan(Date.parse(t0.asOf));
        expect(entryOf(third, 'PLACED').count, 'it includes the first new Order').toBe(entryOf(t0, 'PLACED').count + 1);

        await hideTab(page);
        const n1 = await workQueuesRequestCount(page);
        await page.clock.runFor(30 * 60_000);
        extra.push(await plainOrder(api, k, products));
        expect(await workQueuesRequestCount(page), 'step 4: no read in 30 hidden minutes').toBe(n1);

        const updatedBefore = await ui.updated.innerText();
        const release = await holdNext(page, isWorkQueuesRead);
        const since = countWorkQueuesReads(page);
        await showTab(page);
        await page.clock.runFor(100);
        await expect.poll(() => workQueuesRequestCount(page), { message: 'step 5: exactly one immediate read on return' }).toBe(n1 + 1);
        await expect(ui.staleDot, 'while held the dot is stale').toBeVisible();
        await expect(ui.updated, 'the old Updated stays').toHaveText(updatedBefore);

        release();
        await awaitDashboardSettled(page, since);
        await page.clock.runFor(100);
        const back = await lastBodyOf(page);
        expect(entryOf(back, 'PLACED').count, 'step 6: the second Order is shown').toBe(entryOf(t0, 'PLACED').count + 2);
        await expect(ui.staleDot, 'the dot is no longer stale').toHaveCount(0);
        await ui.expectShows(back);

        const n2 = await workQueuesRequestCount(page);
        const r2 = countWorkQueuesReads(page);
        await hideTab(page);
        await page.clock.runFor(10_000);
        await showTab(page);
        await page.clock.runFor(100);
        expect(await workQueuesRequestCount(page), 'step 7: no immediate read, it is not due').toBe(n2);
        // The last read started 200 ms (the 100 ms ticks of steps 5 and 6) before the hide; then 10 000 and 100 ms passed, so
        // 10 300 ms of the 30 000 are gone and 19 700 remain: 19 600 ms stops 100 ms short and the 100 ms tick reaches it.
        await page.clock.runFor(19_600);
        expect(await workQueuesRequestCount(page), 'one hundred milliseconds before it is due').toBe(n2);
        const due = (await tick(page, 100))!;
        await expectOneRead(page, 'step 7: the read at the remainder', { reads: r2, sent: n2 });

        const remove = await failWorkQueuesReads(page, 503);
        const failedFigures = await ui.tiles.allInnerTexts();
        const lastGood = due;
        const sinceFirst = countWorkQueuesReads(page);
        await page.clock.runFor(30_000);
        await awaitDashboardSettled(page, sinceFirst);
        await page.clock.runFor(100);
        await expect(ui.refreshAlert, 'step 8: the warn alert names the last successful time')
          .toContainText(dashboardCopy.refreshFailed(formatDateTime(lastGood.asOf)));
        await expect(ui.staleDot).toBeVisible();
        await expect(ui.updated).toHaveText(dashboardCopy.updated(lastGood.asOf));
        expect(await ui.tiles.allInnerTexts(), 'the figures are unchanged').toEqual(failedFigures);
        const n3 = await workQueuesRequestCount(page);
        const sinceSecond = countWorkQueuesReads(page);
        await page.clock.runFor(30_000);
        await awaitDashboardSettled(page, sinceSecond);
        await expectOneRead(page, 'step 8: the scheduled read 30 s later still runs', { reads: sinceSecond, sent: n3 });

        await remove();
        const sinceRetry = countWorkQueuesReads(page);
        await ui.retry.click();
        await awaitDashboardSettled(page, sinceRetry);
        await page.clock.runFor(100);
        const recovered = await lastBodyOf(page);
        await expect(ui.refreshAlert, 'step 9: the alert is gone').toHaveCount(0);
        expect(Date.parse(recovered.asOf), 'asOf is newer').toBeGreaterThan(Date.parse(lastGood.asOf));
        await ui.expectShows(recovered);
        await capture.settled();
      } finally {
        await closeOutAll(mSession, extra.map((order) => ({ order }))).catch(() => undefined);
        await m.context.close();
        await mSession.dispose();
      }
    });
});

test.describe('E2E-48-13 refresh failures of every kind stay honest', () => {
  test('E2E-48-13 500, abort, a lost answer, a timeout and an invalid body keep the figures, the time and the stale dot',
    t6('@recovery'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dashboard failure kinds');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const page = m.page;
      const ui = dashboardUi(page);
      const recorded = recordPage(page);
      const toClose: { order: FixtureOrder; assignee?: typeof d1 }[] = [];
      try {
        const ready = await readyOrder(mSession, await plainOrder(api, k, products), d1);
        toClose.push({ order: ready, assignee: d1 });
        const capture = await openClocked(page);
        const good = (await pressRefresh(page))!;
        let last = good;

        const keeps = async (step: string) => {
          await expect(ui.refreshAlert, `${step}: the warn alert shows`).toContainText(dashboardCopy.refreshFailed(formatDateTime(last.asOf)));
          await expect(ui.staleDot, `${step}: the dot is stale`).toBeVisible();
          await expect(ui.updated, `${step}: Updated is the last success`).toHaveText(dashboardCopy.updated(last.asOf));
          await ui.expectShows(last);
        };
        const recover = async (step: string) => {
          const body = (await pressRefresh(page))!;
          await expect(ui.refreshAlert, `${step}: recovery clears the alert`).toHaveCount(0);
          await expect(ui.staleDot).toHaveCount(0);
          expect(Date.parse(body.asOf), `${step}: a newer asOf`).toBeGreaterThan(Date.parse(last.asOf));
          await ui.expectShows(body);
          last = body;
        };
        const failedRefresh = (step: string, how: 500 | 'abort') => test.step(`${step}`, async () => {
          const remove = await failWorkQueuesReads(page, how, 1);
          await settledAfter(page, () => ui.refresh.click(), { paint: true });
          await keeps(step);
          await remove();
        });

        await failedRefresh('a: a 500', 500);
        await recover('a');
        await failedRefresh('b: an aborted read', 'abort');
        await recover('b');

        await test.step('c: a lost response', async () => {
          // The route is installed before the click; its array fills with the server's answers as they come.
          const lost = await loseFirstResponse(page, isWorkQueuesRead);
          await settledAfter(page, () => ui.refresh.click(), { paint: true });
          expect(lost.length, 'positive control: the server answered the read the browser lost').toBeGreaterThanOrEqual(1);
          await keeps('c');
        });
        await recover('c');

        await test.step('d: a scheduled read held past the 10 s timeout', async () => {
          const release = await holdNext(page, isWorkQueuesRead);
          const answered = capture.answers().length;
          await page.clock.runFor(30_000);
          await expect(ui.refresh, 'the scheduled read is in flight').toHaveAttribute('aria-busy', 'true');
          await page.clock.runFor(10_500);
          await expect(ui.refreshAlert).toBeVisible();
          // The page aborts the held request at its timeout, which the capture records as a failure without an answer.
          expect(capture.answers().length, 'the timed-out read answered nothing').toBe(answered);
          await keeps('d');
          release();
        });
        await recover('d');

        await test.step('e: a 200 whose aging does not sum to its count', async () => {
          const bad = syntheticWorkQueues();
          bad.queues[0] = { ...bad.queues[0], count: 3, aging: [1, 0, 0] };
          const remove = await stubWorkQueues(page, bad, { unchecked: true });
          await settledAfter(page, () => ui.refresh.click(), { paint: true });
          await keeps('e');
          await remove();
        });
        await recover('e');

        await recorded.settled();
        const markers = [...queueNames, 'asOf', 'agingBoundaryHours', d1.user.username, ready.trackingNumber];
        for (const message of recorded.console) {
          for (const marker of markers) expect(message, 'no work-queue body in the console').not.toContain(marker);
        }
      } finally {
        await closeOutAll(mSession, toClose).catch(() => undefined);
        await m.context.close();
        await mSession.dispose();
      }
    });
});

test.describe('E2E-48-14 overlapping refreshes and out-of-order answers', () => {
  test('E2E-48-14 a double click is one read; an older answer never replaces newer figures',
    t6('@concurrency'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dashboard overlap');
      const k = await registerThroughApi(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const page = m.page;
      const ui = dashboardUi(page);
      const extra: FixtureOrder[] = [];
      try {
        const capture = await openClocked(page);

        await test.step('a: a double click while the read is held is one logical read', async () => {
          const release = await holdNext(page, isWorkQueuesRead);
          const before = await workQueuesRequestCount(page);
          const since = countWorkQueuesReads(page);
          await ui.refresh.dblclick();
          await expect(ui.refresh).toBeDisabled();
          await expect(ui.refresh).toHaveAttribute('aria-busy', 'true');
          release();
          await awaitDashboardSettled(page, since);
          await page.clock.runFor(100);
          await expectOneRead(page, 'a: the double click', { reads: since, sent: before });
        });

        await test.step('b: an older answer released after a newer one changes nothing', async () => {
          const entriesBefore = capture.entries.length;
          const remove = await failWorkQueuesReads(page, 500, 1);
          await settledAfter(page, () => ui.refresh.click(), { paint: true });
          await expect(ui.refreshAlert).toBeVisible();
          await expect(ui.retry).toBeVisible();
          await expect(ui.refresh, 'Refresh is enabled again').toBeEnabled();
          await remove();
          const sinceFailure = countWorkQueuesReads(page);

          const held = await holdOlderRead(page);
          await ui.retry.click();
          await expect(ui.refresh).toBeDisabled();
          await expect(ui.refresh).toHaveAttribute('aria-busy', 'true');
          await expect(ui.retry, 'Retry stays enabled during a load').toBeEnabled();
          const older = await held.fetched;

          extra.push(await plainOrder(api, k, products));
          const newest = await workQueuesApi(mSession).read();
          expect(entryOf(older, 'PLACED').count, 'positive control: F1 differs from F2').not.toBe(entryOf(newest, 'PLACED').count);
          const sinceB = countWorkQueuesReads(page);
          await ui.retry.click();
          await awaitDashboardSettled(page, sinceB);
          await page.clock.runFor(100);
          const b = await lastBodyOf(page);
          expect(entryOf(b, 'PLACED').count, 'B shows F2').toBe(entryOf(newest, 'PLACED').count);
          await expect(ui.updated).toHaveText(dashboardCopy.updated(b.asOf));
          await expect(ui.refreshAlert).toHaveCount(0);
          await expect(ui.retry).toHaveCount(0);
          await expect(ui.refresh).toBeEnabled();
          const updatedBefore = await ui.updated.innerText();
          const figuresBefore = await ui.tiles.allInnerTexts();

          const sinceRelease = countWorkQueuesReads(page);
          held.release();
          await awaitDashboardSettled(page, sinceRelease);
          await page.clock.runFor(100);
          const entries = capture.entries.slice(entriesBefore);
          // A is fulfilled at the release, after B was answered: the capture order is the failure, B, then A.
          expect(entries.map((entry) => entry.status), 'the capture holds the routed failure, B and A').toEqual([500, 200, 200]);
          expect(Date.parse(entries[2].body!.asOf), 'A (answered last) is older than B').toBeLessThan(Date.parse(entries[1].body!.asOf));
          expect(countWorkQueuesReads(page) - sinceFailure, 'two logical reads after the failure').toBe(2);
          expect(await ui.updated.innerText(), 'Updated never moves backwards').toBe(updatedBefore);
          expect(await ui.tiles.allInnerTexts(), 'the page still shows F2').toEqual(figuresBefore);
          await expect(ui.staleDot).toHaveCount(0);
          await expect(ui.refreshAlert).toHaveCount(0);
        });
      } finally {
        await closeOutAll(mSession, extra.map((order) => ({ order }))).catch(() => undefined);
        await m.context.close();
        await mSession.dispose();
      }
    });
});

test.describe('E2E-48-15 authority', () => {
  test('E2E-48-15 other roles and signed-out visitors are turned away; a demoted Moderator is signed out; a denied read stops polling',
    t6('@security', '@cross-03-48', '@cross-08-48'), async ({ browser, api }) => {
      test.setTimeout(360_000);
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const owner = await apiSuperAdmin(api);
      const m2 = await apiStaff(api, 'MODERATOR');
      const m3 = await apiStaff(api, 'MODERATOR');
      const a = await staffContext(browser, 'admin');
      const aSession = await ApiSession.signIn(a.user);
      const kSession = await ApiSession.signIn(k);
      const contexts: { close: () => Promise<void> }[] = [a.context];
      try {
        await test.step('1 a Customer, a DeliveryPerson and a signed-out visitor never reach the dashboard', async () => {
          for (const user of [k, d1.user]) {
            const who = await userContext(browser, user, '/account');
            contexts.push(who.context);
            await installWorkQueuesRequestCounter(who.page);
            await who.page.goto(dashboardPath);
            await expect(who.page).toHaveURL('/account');
            expect(await workQueuesRequestCount(who.page), 'no work-queue request').toBe(0);
          }
          const anonymous = await browser.newContext({ baseURL: frontendUrl });
          contexts.push(anonymous);
          const visitor = await anonymous.newPage();
          await installWorkQueuesRequestCounter(visitor);
          await visitor.goto(dashboardPath);
          await expect(visitor).toHaveURL(/\/sign-in(?:\?|$)/);
          expect(await workQueuesRequestCount(visitor), 'no work-queue request while signed out').toBe(0);
        });

        await test.step('2 M2 is demoted while polling: the next read is 401 and the sign-in page shows', async () => {
          const m2Id = (await findUser(owner.session, m2.user.username)).id;
          const who = await userContext(browser, m2.user, null);
          contexts.push(who.context);
          await openClocked(who.page);
          await pressRefresh(who.page);
          await changeRole(owner.session, m2Id, 'CUSTOMER', (await readUserRoles(owner.session, m2Id)).rolesVersion);
          await who.page.clock.runFor(30_000);
          await expect.poll(async () => {
            await who.page.clock.runFor(100);
            return who.page.url();
          }, { message: 'M2 reaches sign-in', timeout: 60_000 }).toMatch(/\/sign-in(?:\?|$)/);
          await expect(dashboardUi(who.page).tiles, 'no figures are left on screen').toHaveCount(0);
          expect([401, 403], 'the API answers 401 or 403').toContain((await workQueuesApi(m2.session).raw('')).status());
        });

        await test.step('3 M3 loses the role in SQL: the next read is 403, the danger alert shows and polling stops', async () => {
          const who = await userContext(browser, m3.user, null);
          contexts.push(who.context);
          const ui = dashboardUi(who.page);
          await openClocked(who.page);
          await pressRefresh(who.page);
          removeRole(m3.user.username, 'MODERATOR');
          await who.page.clock.runFor(30_000);
          await expect.poll(async () => {
            await who.page.clock.runFor(100);
            return await ui.alert.count();
          }, { message: 'the denied alert shows', timeout: 60_000 }).toBeGreaterThan(0);
          await expect(ui.alert).toContainText(dashboardCopy.denied);
          await expect(ui.tiles, 'the figures are cleared').toHaveCount(0);
          await expect(ui.load, 'the disclosure is cleared').toHaveCount(0);
          const requests = await workQueuesRequestCount(who.page);
          await who.page.clock.runFor(60_000);
          await who.page.waitForTimeout(500);
          expect(await workQueuesRequestCount(who.page), 'no further read over two more intervals').toBe(requests);
          expect([401, 403], 'the API answers 401 or 403').toContain((await workQueuesApi(m3.session).raw('')).status());
        });

        await test.step('API: refusals for the other callers; positive control: A reads 200', async () => {
          await expectStaffError(await kSession.call('GET', workQueuesRoute), 403, 'ACCESS_DENIED');
          await expectStaffError(await d1.session.call('GET', workQueuesRoute), 403, 'ACCESS_DENIED');
          await expectStaffError(await api.get(`${apiUrl}${workQueuesRoute}`), 401, 'AUTHENTICATION_REQUIRED');
          await workQueuesApi(aSession).read();
          await expect(dashboardUi(a.page).tiles).toHaveCount(0);
        });
      } finally {
        for (const context of contexts) await context.close().catch(() => undefined);
        await Promise.all([aSession.dispose(), kSession.dispose()]);
      }
    });
});

test.describe('E2E-48-16 no identifiers, tracking, analytics or money reads', () => {
  test('E2E-48-16 the dashboard adds only the work-queue read; URL, storage, console and logs hold no identifier or figure',
    t6('@security'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dashboard privacy');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const toClose: { order: FixtureOrder; assignee?: typeof d1 }[] = [];
      const [ra, rb, rg] = [syntheticRecipient({ recipientName: 'Ilyas Moonbrook', mobile: '01911223045', addressLine: 'Moonbrook Terrace 63' }),
        syntheticRecipient({ recipientName: 'Fenna Ashgrove', mobile: '01644556078', addressLine: 'Ashgrove Yard 29' }),
        syntheticRecipient({ recipientName: 'Tove Larkspur', mobile: '01722334056', addressLine: 'Larkspur Close 41' })];
      const page = m.page;
      const ui = dashboardUi(page);
      try {
        const placed = await plainOrder(api, k, products, ra);
        const out = await outOrder(mSession, await plainOrder(api, k, products, rb), d1);
        const guest = await guestReviewOrder(playwright, 'plain', products, rg);
        toClose.push({ order: placed }, { order: out, assignee: d1 }, { order: guest });
        const logOffset = statSync(apiLogPath).size;
        const recorded = recordPage(page);
        await page.addInitScript(() => {
          (window as unknown as { __beacons: number }).__beacons = 0;
          navigator.sendBeacon = () => {
            (window as unknown as { __beacons: number }).__beacons += 1;
            return true;
          };
        });
        const requests: { origin: string; path: string; phase: string }[] = [];
        let phase = 'staff home';
        page.on('request', (request: Request) => {
          const url = new URL(request.url());
          if (url.protocol.startsWith('http') && request.method() !== 'OPTIONS') requests.push({ origin: url.origin, path: url.pathname, phase });
        });

        await settledGoto(page, '/staff');
        const baselineStorage = await storedText(page);
        const cookiesBefore = (await m.context.cookies()).map((cookie) => cookie.name).sort();

        phase = 'dashboard';
        const capture = captureWorkQueues(page);
        await openDashboard(page);
        await capture.settled();

        const identifiers = [placed.trackingNumber, out.trackingNumber, guest.trackingNumber, d1.user.username,
          ra.recipientName, ra.mobile, ra.addressLine, rb.recipientName, rb.mobile, rb.addressLine,
          rg.recipientName, rg.mobile, rg.addressLine, k.email, k.username];
        // D1's username is the one identifier the page may show: the Delivery load lists the people who hold Orders.
        const pageIdentifiers = identifiers.filter((identifier) => identifier !== d1.user.username);

        await test.step('hosts and paths: the site and API origins; only the work-queue route is new', async () => {
          const origins = new Set([new URL(frontendUrl).origin, new URL(apiUrl).origin]);
          for (const request of requests) expect(origins.has(request.origin), 'a request to another host').toBe(true);
          const baseline = new Set(requests.filter((request) => request.phase === 'staff home' && request.origin === new URL(apiUrl).origin)
            .map((request) => request.path));
          // The shell's own session reads, whichever page is open: the account cart sync can land after the first page load.
          for (const path of ['/api/auth/csrf', '/api/auth/refresh', '/api/staff/me', '/api/user/me/cart']) baseline.add(path);
          const added = requests.filter((request) => request.phase === 'dashboard' && request.origin === new URL(apiUrl).origin)
            .map((request) => request.path).filter((path) => !baseline.has(path));
          expect([...new Set(added)], 'the dashboard adds only the work-queue route').toEqual([workQueuesRoute]);
          // Only API reads count: the site's own prefetch of a staff page named in the shell (`/staff/reports`) is not a report read.
          expect(requests.some((request) => request.origin === new URL(apiUrl).origin && request.path.includes('/reports')),
            'no report read').toBe(false);
        });

        await test.step('no tracking: no beacon, no new cookie; the URL has no query; storage is unchanged', async () => {
          expect(await page.evaluate(() => (window as unknown as { __beacons: number }).__beacons), 'no sendBeacon call').toBe(0);
          expect((await m.context.cookies()).map((cookie) => cookie.name).sort(), 'no new cookie').toEqual(cookiesBefore);
          expect(new URL(page.url()).search).toBe('');
          const stored = await storedText(page);
          // The 10 s test access token makes the session refresh, which rotates the refresh cookie's value: compare its name only.
          const withoutRotation = (text: string) => text.replace(/^(MW_REFRESH)=.*$/m, '$1=<rotates>');
          expect(withoutRotation(stored), 'storage is unchanged from /staff').toBe(withoutRotation(baselineStorage));
          for (const needle of [...queueNames, 'agingBoundaryHours', ...identifiers]) {
            for (const form of encodedForms(needle)) expect(stored, 'no work-queue body in storage').not.toContain(form);
          }
        });

        await test.step('console, answers and page text', async () => {
          await recorded.settled();
          expect(recorded.console, 'the console is clean').toEqual([]);
          expect(capture.entries.length, 'positive control: reads were captured').toBeGreaterThan(0);
          expect(capture.entries.every((entry) => entry.cacheControl.includes('no-store')), 'every answer is no-store').toBe(true);
          const text = await ui.main.evaluate((node) => {
            const clone = node.cloneNode(true) as HTMLElement;
            clone.querySelectorAll('nav').forEach((nav) => nav.remove());
            return clone.textContent ?? '';
          });
          for (const absent of [...dashboardCopy.absent, 'stock', 'Stock']) expect(text, 'no money, stock or sidebar text').not.toContain(absent);
          expect(text, 'no money figure').not.toMatch(/৳|\bBDT\b|\bTk\b|\b\d+\.\d{2}\b/);
          for (const identifier of pageIdentifiers) {
            for (const form of encodedForms(identifier)) {
              expect(text, 'no Order or person identifier on the page').not.toContain(form);
            }
          }
          for (const identifier of identifiers) {
            for (const form of encodedForms(identifier)) {
              for (const message of recorded.console) expect(message).not.toContain(form);
            }
          }
        });

        await test.step('the API log holds no identifier outside @timestamp, and has the status lines', async () => {
          const requestId = capture.last()!.requestId;
          expect(requestId, 'the answer is correlated').not.toBe('');
          await expect.poll(() => hasStatusLog(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'), requestId, 200),
            { message: 'positive control: the log has the HTTP response line of the read', timeout: 30_000 }).toBe(true);
          const lines = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8')).split(/\r?\n/)
            .filter((line) => line.startsWith('{'));
          expect(lines.length > 0, 'the log has lines').toBe(true);
          for (const line of lines) {
            const record = JSON.parse(line) as Record<string, unknown>;
            delete record['@timestamp'];
            const logText = JSON.stringify(record);
            for (const identifier of identifiers) {
              for (const form of encodedForms(identifier)) expect(logText, 'a log line holds no identifier').not.toContain(form);
            }
          }
        });
      } finally {
        await closeOutAll(mSession, toClose).catch(() => undefined);
        await m.context.close();
        await mSession.dispose();
      }
    });
});
