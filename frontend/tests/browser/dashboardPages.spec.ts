import type { Page } from '@playwright/test';
import { storedText } from './accountRecoverySupport';
import { ApiSession } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { accountCartApi, loadWithAccountCart, signInWithCart, test } from './cartSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placementResponseWhere, ready, syntheticRecipient,
} from './checkoutSupport';
import {
  agedQueues, ageBy, openClocked, pressRefresh, tick, awaitDashboardSettled, bucketOf, captureWorkQueues, closeOutAll, countWorkQueuesReads,
  dashboardCopy, dashboardPath, dashboardUi, entryOf, failWorkQueuesReads, fiftiethLoad, installWorkQueuesRequestCounter,
  lastBodyOf, loadOf, oldestText, olderThanAll, openDashboard, queueDelta, queueHrefFor, queueNames, raiseLoad,
  sameInstant, settledAfter, stubWorkQueues, syntheticWorkQueues, workQueuesApi, workQueuesRequestCount, type QueueName,
  type WorkQueuesBody,
} from './dashboardSupport';
import { deliveredOrder, failedOrder, outOrder, outcomeApi } from './deliveryOutcomeSupport';
import { answeredWhere, confirmOrder, deliveryPerson, readyOrder, settledGoto } from './dispatchSupport';
import {
  approveInPage, flaggedOrder, plainOrder, reviewUi, seedReviewProducts, type FixtureOrder,
} from './manualReviewSupport';
import { seedDeliveryOutcome } from './notificationFailureSeeds';
import { awaitSent } from './notificationFailuresSupport';
import { accountSender, approvedRefund, refundableOrder, seedRecordProducts } from './refundSupport';
import { readOnlyExclusions } from './reportsSupport';
import {
  expectQueueQuery, expectQueueResponse, findInQueue, isQueueRequest, orderVersion, queueUi, signInFor,
  type QueueFilter,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { tableFingerprints } from './testApi';
import { formatDateTime } from '../../src/lib/dateTime';

/**
 * Ticket 48 T5 page specs (E2E-48-01 to 06): a Moderator and an Admin watch the staff Dashboard against the real jar,
 * PostgreSQL and the built Next server. One schema is shared by every Playwright run, so a case asserts DELTAS of the API
 * read taken before and after its fixtures (e2e plan section 4); ages are moved by SQL (`ageOrder`, `olderThanAll`), the fake
 * clock drives only the polling timers, and every read trigger is followed by the real-time settle wait of section 3.1
 * (`awaitDashboardSettled`) before any `runFor` of 10 s or more. Aged and extra Orders are closed in `finally` by the
 * close-out paths (`closeOut`). No Tracking Number, id, password or username is written to a title or message.
 *
 * Written test-first on 2026-12-19. Before the feature each test fails at its first positive control: the Dashboard page and
 * the work-queue route do not exist.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t48', '@t48-T5', ...extra] });

const fixtureRecipient = () => syntheticRecipient();

/** K places a flagged Order in the browser (cart seeded through the API) and returns the fixture. */
async function placeInBrowser(page: Page, api: Parameters<typeof accountCartApi>[0], k: Awaited<ReturnType<typeof registerThroughApi>>,
  productId: string): Promise<FixtureOrder> {
  const ui = checkoutUi(page);
  await accountCartApi(api, k).seed([{ productId, quantity: 1 }]);
  await signInWithCart(page, k);
  await loadWithAccountCart(page, () => settledGoto(page, checkoutPath));
  await ready(ui, { account: true });
  await fillRecipient(ui, fixtureRecipient());
  const answered = placementResponseWhere(page);
  await ui.placeOrder.click();
  const placed = await expectPlacementResponse(await answered, { status: 201, guest: false });
  await expect(ui.placedHeading).toBeVisible();
  return { trackingNumber: placed.order.trackingNumber, orderId: orderIdOf(placed.order.trackingNumber), placedAt: placed.order.placedAt };
}

test.describe('E2E-48-01 I1 in the browser', () => {
  test('E2E-48-01 Orders change through the API and the UI; both dashboards follow on the next 30 s read; the reload agrees',
    t5('@regression', '@cross-37-48', '@cross-40-48', '@cross-41-48'), async ({ page, browser, actors, api }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dashboard journey');
      const k = await registerThroughApi(api);
      const m = await staffContext(browser, 'moderator');
      const a = await staffContext(browser, 'admin');
      const mSession = await ApiSession.signIn(m.user);
      const aSession = await ApiSession.signIn(a.user);
      const raised: FixtureOrder[] = [];
      let p: FixtureOrder | null = null;
      let d1: Awaited<ReturnType<typeof deliveryPerson>> | null = null;
      try {
        // The baseline is read before D1 exists, so A's totalPeople at step 7 is baseline + 1.
        const baseline = await workQueuesApi(mSession).read();
        d1 = await deliveryPerson(api);
        const person = d1;
        const raise = baseline.deliveryLoad.totalPeople >= 50 ? fiftiethLoad(baseline) : 0;
        raised.push(...await raiseLoad(mSession, () => plainOrder(api, k, products), person, raise));
        const raisedBaseline = await workQueuesApi(mSession).read();

        captureWorkQueues(m.page);
        captureWorkQueues(a.page);
        await Promise.all([installWorkQueuesRequestCounter(m.page), installWorkQueuesRequestCounter(a.page)]);
        await Promise.all([m.page.clock.install(), a.page.clock.install()]);

        await test.step('1 both open the staff home, find Dashboard first and follow it', async () => {
          for (const who of [m, a]) {
            await settledGoto(who.page, '/staff');
            await expect(who.page.getByRole('navigation', { name: 'Staff pages' }).getByRole('link').first()).toHaveText(dashboardCopy.link);
            await openDashboard(who.page);
            await expect(who.page).toHaveURL(new RegExp(`${dashboardPath}$`));
          }
        });

        await test.step('2 both clocks are paused and Refresh starts each schedule at the paused time', async () => {
          for (const who of [m, a]) {
            await who.page.clock.pauseAt(new Date(Date.now() + 1000));
            await pressRefresh(who.page);
          }
        });
        const before = { m: await lastBodyOf(m.page), a: await lastBodyOf(a.page) };

        await test.step('3 K places the flagged Order P in the browser', async () => {
          p = await placeInBrowser(page, api, k, products.flagged.id);
        });
        const placed = p!;
        const afterPlacing = await workQueuesApi(mSession).read();
        const expectedPlacing = queueDelta(raisedBaseline, afterPlacing);
        expect(expectedPlacing.PLACED.count, 'the API delta: Placed +1').toBe(1);
        expect(expectedPlacing.REVIEW.count, 'the API delta: Review +1').toBe(1);

        await test.step('4 no read at 29.9 s, one at 30 s with no Refresh pressed; both follow', async () => {
          for (const who of [m, a]) {
            // Refresh (step 2) started the schedule and `pressRefresh` then ticked 100 ms, so 29.8 s more is 29.9 s since it;
            // the page's own counter sees a read that has been sent but not answered yet.
            const reads = countWorkQueuesReads(who.page);
            const sent = await workQueuesRequestCount(who.page);
            await who.page.clock.runFor(29_800);
            expect(await workQueuesRequestCount(who.page), 'no read sent at 29.9 s').toBe(sent);
            expect(countWorkQueuesReads(who.page), 'no read answered at 29.9 s').toBe(reads);
            await settledAfter(who.page, () => who.page.clock.runFor(100), { paint: true });
            expect(countWorkQueuesReads(who.page), 'one read at 30 s').toBe(reads + 1);
            const body = await lastBodyOf(who.page);
            const delta = queueDelta(before[who === m ? 'm' : 'a'], body);
            expect(delta.PLACED.count, 'Placed +1 against the baseline').toBe(1);
            expect(delta.REVIEW.count, 'Review +1 against the baseline').toBe(1);
            expect(entryOf(body, 'PLACED').count, 'the page equals the API').toBe(entryOf(afterPlacing, 'PLACED').count);
            await dashboardUi(who.page).expectShows(body);
            expect(Date.parse(body.asOf), 'Updated moved forward').toBeGreaterThan(Date.parse(before[who === m ? 'm' : 'a'].asOf));
          }
        });

        await test.step('5 M opens the Review tile, approves P in the browser, goes back; Review is -1', async () => {
          const ui = dashboardUi(m.page);
          await ui.tile('REVIEW').card.click();
          await expect(m.page).toHaveURL('/staff/orders?tab=REVIEW');
          const queue = queueUi(m.page);
          await expect(queue.tab('REVIEW')).toHaveAttribute('aria-pressed', 'true');
          // The tab is pressed before its first page arrives; P is in Review, so the table has rows once it has loaded.
          await expect(queue.rows.first()).toBeVisible();
          const { row } = await queue.showRow(placed.trackingNumber, 'REVIEW');
          await row.getByRole('link', { name: placed.trackingNumber, exact: true }).click();
          await expect(reviewUi(m.page).approve).toBeVisible();
          expect((await approveInPage(m.page)).status(), 'P is approved in the browser').toBe(200);
          const reads = countWorkQueuesReads(m.page);
          await m.page.goBack();
          await m.page.goBack();
          await expect(m.page).toHaveURL(new RegExp(`${dashboardPath}$`));
          await m.page.clock.runFor(100);
          await awaitDashboardSettled(m.page, reads);
          const body = await lastBodyOf(m.page);
          expect(queueDelta(before.m, body).REVIEW.count, 'Review is back at the baseline').toBe(0);
          await ui.expectShows(body);
        });

        await test.step('6 through the API P is confirmed, readied with D1 and picked up', async () => {
          await outOrder(mSession, placed, person, { alreadyApproved: true });
        });

        await test.step('7 A reads again: totalPeople is baseline + 1 and D1\'s row shows the built figures', async () => {
          const body = (await tick(a.page, 30_000))!;
          expect(body.deliveryLoad.totalPeople, 'a read taken while P is Out').toBe(baseline.deliveryLoad.totalPeople + 1);
          const ui = dashboardUi(a.page);
          await ui.loadSummary.click();
          await expect(ui.loadSummary).toHaveText(dashboardCopy.loadSummary(body.deliveryLoad.totalPeople));
          const figures = loadOf(body, person.user.username);
          expect(figures, 'D1 ranks among the people shown').not.toBeNull();
          expect(figures).toEqual({ ready: raised.length, out: 1 });
          await expect(ui.loadRow(person.user.username).locator('td, th')).toHaveText([person.user.username, raised.length.toLocaleString('en-US'), '1']);
        });

        let anchor = '';
        await test.step('8 D1 fails the attempt; D1\'s raise Orders are cancelled; P becomes the oldest Failed delivery', async () => {
          const failed = await outcomeApi(person.session).failed(placed.orderId, orderVersion(placed.trackingNumber), 'Synthetic: nobody at the door');
          expect(failed.status(), 'D1 fails the attempt').toBe(200);
          await closeOutAll(mSession, raised.map((order) => ({ order })));
          raised.length = 0;
          anchor = olderThanAll('FAILED_DELIVERY', placed.trackingNumber);
        });

        const aBefore9 = await lastBodyOf(a.page);
        const mFigures = { updated: await dashboardUi(m.page).updated.innerText(), body: await lastBodyOf(m.page) };
        let aBody: WorkQueuesBody;
        await test.step('9 A reads: Failed delivery +1 in the column derived from the anchor; M stays as it was', async () => {
          aBody = (await tick(a.page, 30_000))!;
          const ui = dashboardUi(a.page);
          const delta = queueDelta(aBefore9, aBody);
          expect(delta.FAILED_DELIVERY.count, 'Failed delivery +1').toBe(1);
          expect(sameInstant(entryOf(aBody, 'FAILED_DELIVERY').oldestSince!, anchor), 'oldestSince is P\'s anchor').toBe(true);
          const column = bucketOf(aBody.asOf, anchor, aBody.agingBoundaryHours);
          expect(delta.FAILED_DELIVERY.aging, 'only the anchor\'s column moves').toEqual([0, 1, 2].map((index) => (index === column ? 1 : 0)));
          await expect(ui.tile('FAILED_DELIVERY').oldest).toHaveText(dashboardCopy.oldest(oldestText(aBody, 'FAILED_DELIVERY')!));
          await ui.expectShows(aBody);
          await expect(dashboardUi(m.page).updated, 'M (not ticked) keeps its previous time').toHaveText(mFigures.updated);
          await dashboardUi(m.page).expectShows(mFigures.body);
        });

        await test.step('10 M reloads; its figures equal A\'s last read; nothing is restored from storage', async () => {
          const reads = countWorkQueuesReads(m.page);
          await settledGoto(m.page, dashboardPath);
          await m.page.clock.runFor(100);
          await awaitDashboardSettled(m.page, reads);
          const body = await lastBodyOf(m.page);
          expect(body.queues.map((entry) => [entry.count, entry.aging]), 'counts and Waiting time cells equal A\'s').toEqual(
            aBody.queues.map((entry) => [entry.count, entry.aging]));
          expect(body.deliveryLoad.totalPeople).toBe(aBody.deliveryLoad.totalPeople);
          expect(Date.parse(body.asOf), 'M shows a new Updated').toBeGreaterThan(Date.parse(mFigures.body.asOf));
          await dashboardUi(m.page).expectShows(body);
          await expect(m.page).toHaveURL(new RegExp(`${dashboardPath}$`));
          const stored = await storedText(m.page);
          for (const name of queueNames) expect(stored, 'no work-queue body is stored').not.toContain(name);
          expect(stored).not.toContain('agingBoundaryHours');
        });

        await test.step('11 A reads the disclosure again: totalPeople is back at the baseline and D1 is gone', async () => {
          const fingerprints = tableFingerprints(readOnlyExclusions);
          const body = (await tick(a.page, 30_000))!;
          expect(tableFingerprints(readOnlyExclusions), 'the dashboard reads wrote nothing').toEqual(fingerprints);
          expect(body.deliveryLoad.totalPeople, 'back at the baseline').toBe(baseline.deliveryLoad.totalPeople);
          expect(loadOf(body, person.user.username), 'D1 is gone from the body').toBeNull();
          await expect(dashboardUi(a.page).loadRow(person.user.username)).toHaveCount(0);
          await dashboardUi(a.page).expectShows(body);
        });
      } finally {
        const leftovers = [...(p ? [{ order: p, assignee: d1 ?? undefined }] : []), ...raised.map((order) => ({ order }))];
        await closeOutAll(mSession, leftovers).catch(() => undefined);
        await m.context.close();
        await a.context.close();
        await mSession.dispose();
        await aSession.dispose();
      }
    });
});

/** The oldest-first tabs list the fixture on page 0 (it is the oldest of its queue); the others need a search. */
const oldestFirst = new Set<QueueFilter>(['PLACED', 'REVIEW', 'FAILED_DELIVERY', 'CASH_TO_RECORD', 'REFUNDS', 'REFUNDS_TO_SEND']);

test.describe('E2E-48-02 drill-down', () => {
  test('E2E-48-02 every linked tile opens the same Orders; the tab parameter is honoured only for an exact name',
    t5('@cross-34-48', '@cross-35-48', '@cross-36-48', '@cross-42-48', '@cross-52-48'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Dashboard drill-down');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      const fixtures = new Map<QueueName, FixtureOrder>();
      const toClose: { order: FixtureOrder; assignee?: typeof d1 }[] = [];
      const page = m.page;
      try {
        const baseline = await workQueuesApi(mSession).read();
        const build = async (queue: QueueName, make: () => Promise<FixtureOrder>) => {
          const order = await make();
          fixtures.set(queue, order);
          toClose.push({ order, assignee: d1 });
        };
        await build('PLACED', () => plainOrder(api, k, products));
        await build('CONFIRMED', async () => { const o = await plainOrder(api, k, products); await confirmOrder(mSession, o); return o; });
        await build('READY_FOR_DELIVERY', async () => { const o = await plainOrder(api, k, products); await readyOrder(mSession, o, d1); return o; });
        await build('OUT_FOR_DELIVERY', async () => outOrder(mSession, await plainOrder(api, k, products), d1));
        await build('FAILED_DELIVERY', async () => failedOrder(mSession, await plainOrder(api, k, products), d1));
        await build('REVIEW', () => flaggedOrder(api, k, products));
        await build('CASH_TO_RECORD', async () => deliveredOrder(mSession, await plainOrder(api, k, products), d1));
        await build('REFUNDS', async () => {
          const o = await plainOrder(api, k, products);
          const collected = await refundableOrder(mSession, o, d1);
          const reason = 'Synthetic: the item arrived damaged';
          await accountSender(kSession)(o, reason, { paid: collected.amount, refunded: '0.00', canRequestRefund: false, refund: { state: 'REQUESTED', reason } });
          return o;
        });
        await build('REFUNDS_TO_SEND', async () => {
          const o = await plainOrder(api, k, products);
          const collected = await refundableOrder(mSession, o, d1);
          await approvedRefund(mSession, m.user.username, accountSender(kSession), o, collected, { amount: '200.00' });
          return o;
        });
        await build('MESSAGES', async () => {
          const o = await plainOrder(api, k, products);
          await awaitSent(signInFor(m.user), o, 'ORDER_PLACED', ['SMS', 'EMAIL']);
          await seedDeliveryOutcome(o.trackingNumber, 'ORDER_PLACED', 'SMS', 'REJECTED');
          return o;
        });
        for (const queue of agedQueues) olderThanAll(queue, fixtures.get(queue)!.trackingNumber);
        const after = await workQueuesApi(mSession).read();
        const delta = queueDelta(baseline, after);
        for (const queue of queueNames) expect(delta[queue].count, `${queue}: the fixture is in its queue`).toBeGreaterThanOrEqual(1);

        const ui = dashboardUi(page);
        const capture = captureWorkQueues(page);
        await openDashboard(page);
        await capture.settled();

        await test.step('1 each linked tile opens its tab, the first request uses its filter, the count is the list total', async () => {
          for (const queue of queueNames.filter((name) => queueHrefFor(name) !== null)) {
            const href = queueHrefFor(queue)!;
            const filter = queue as QueueFilter;
            const body = await lastBodyOf(page);
            const answered = answeredWhere(page, isQueueRequest);
            await ui.tile(queue).card.click();
            const response = await answered;
            const asked = expectQueueQuery(new URL(response.url()).search);
            expect(asked.status, `${queue}: the matching filter`).toBe(filter);
            const queuePage = await expectQueueResponse(response, asked);
            await expect(page).toHaveURL(href);
            await expect(queueUi(page).tab(filter)).toHaveAttribute('aria-pressed', 'true');
            expect(queuePage.totalItems, `${queue}: the tile count equals the list total`).toBe(entryOf(body, queue).count);
            const tracking = fixtures.get(queue)!.trackingNumber;
            if (oldestFirst.has(filter)) {
              expect(queuePage.items.some((item) => item.trackingNumber === tracking), `${queue}: the oldest fixture is on the first page`).toBe(true);
            } else {
              expect(await findInQueue(mSession, tracking, filter), `${queue}: the fixture is found in the tab`).not.toBeNull();
            }
            await page.goBack();
            await expect(ui.tile(queue).value).toBeVisible();
          }
          const out = ui.tile('OUT_FOR_DELIVERY').card;
          await expect(out, 'Out for delivery is not a link').not.toHaveAttribute('href', /.+/);
          await expect(out.locator('a')).toHaveCount(0);
        });

        await test.step('2 the Waiting time queue links go to the same targets as the tiles; Out for delivery is plain text', async () => {
          for (const queue of agedQueues) {
            const link = ui.waitingRow(queue).getByRole('link');
            const href = queueHrefFor(queue);
            if (href === null) await expect(link, `${queue}: plain text`).toHaveCount(0);
            else await expect(link).toHaveAttribute('href', href);
          }
        });

        const queue = queueUi(page);
        await test.step('3 a tab change replaces the URL with the bare list; the reload lands on Placed', async () => {
          // Wait for the Refunds list itself: the URL changes before its answer arrives, which the next tab press would take.
          await queue.load(() => ui.tile('REFUNDS').card.click());
          await expect(page).toHaveURL('/staff/orders?tab=REFUNDS');
          await queue.selectTab('PLACED');
          await expect(page).toHaveURL(/\/staff\/orders$/);
          await queue.reload();
          await expect(queue.tab('PLACED')).toHaveAttribute('aria-pressed', 'true');
        });

        await test.step('4 /staff/orders?tab=REFUNDS directly and after a reload keeps Refunds', async () => {
          await queue.load(() => page.goto('/staff/orders?tab=REFUNDS'));
          await expect(queue.tab('REFUNDS')).toHaveAttribute('aria-pressed', 'true');
          await queue.reload();
          await expect(queue.tab('REFUNDS')).toHaveAttribute('aria-pressed', 'true');
        });

        await test.step('5 a lower-case, unlisted, empty or repeated tab opens Placed', async () => {
          for (const search of ['?tab=refunds', '?tab=OUT_FOR_DELIVERY', '?tab=', '?tab=REVIEW&tab=MESSAGES']) {
            await queue.load(() => page.goto(`/staff/orders${search}`));
            await expect(queue.tab('PLACED'), search).toHaveAttribute('aria-pressed', 'true');
          }
        });

        await test.step('the whole dashboard links only to /staff/orders?tab=...', async () => {
          await settledGoto(page, dashboardPath);
          await expect(ui.tile('PLACED').value).toBeVisible();
          const hrefs = await ui.links.evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
          expect(hrefs.length).toBeGreaterThan(0);
          for (const href of hrefs) expect(href, 'an Orders drill-down link').toMatch(/^\/staff\/orders\?tab=[A-Z_]+$/);
          await expect(ui.adminLinks).toHaveCount(0);
        });
      } finally {
        await closeOutAll(mSession, toClose).catch(() => undefined);
        await m.context.close();
        await mSession.dispose();
        await kSession.dispose();
      }
    });
});

test.describe('E2E-48-03 failure with reload', () => {
  test('E2E-48-03 a failed first load, a failed refresh, recovery and a reload stay honest',
    t5('@recovery'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dashboard failures');
      const k = await registerThroughApi(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const page = m.page;
      const ui = dashboardUi(page);
      const extra: FixtureOrder[] = [];
      try {
        const capture = captureWorkQueues(page);
        await installWorkQueuesRequestCounter(page);
        const remove = await failWorkQueuesReads(page, 503);

        await test.step('1 every read fails: the danger alert takes focus, no figures, no Updated; Retry recovers', async () => {
          await settledGoto(page, '/staff');
          await page.getByRole('navigation', { name: 'Staff pages' }).getByRole('link', { name: dashboardCopy.link, exact: true }).click();
          await awaitDashboardSettled(page, 0);
          await expect(ui.alert).toContainText(dashboardCopy.loadFailed);
          await expect(ui.alert).toBeFocused();
          await expect(ui.tiles).toHaveCount(0);
          await expect(ui.updated).toHaveCount(0);
          await remove();
          await settledAfter(page, () => ui.retry.click());
          await expect(ui.alert).toHaveCount(0);
          await ui.expectShows(await lastBodyOf(page));
        });

        const first = await lastBodyOf(page);
        const shownBefore = { updated: await ui.updated.innerText(), tiles: await ui.tiles.allInnerTexts() };
        const remove500 = await failWorkQueuesReads(page, 500);
        await test.step('2 a failed refresh keeps the figures and the time; the server has changed; Retry shows the new figures', async () => {
          extra.push(await plainOrder(api, k, products));
          const answers = await settledAfter(page, () => ui.refresh.click());
          expect(answers, 'the refresh failed, so it has no work-queue body').toBeNull();
          expect(capture.entries.at(-1)!.status, 'the routed 500 is a response, captured with its status').toBe(500);
          await expect(ui.updated).toHaveText(shownBefore.updated);
          expect(await ui.tiles.allInnerTexts(), 'the figures stay though the server changed').toEqual(shownBefore.tiles);
          await expect(ui.refreshAlert).toContainText(dashboardCopy.refreshFailed(formatDateTime(first.asOf)));
          await expect(ui.staleDot).toBeVisible();
          await remove500();
          const next = (await settledAfter(page, () => ui.retry.click()))!;
          expect(entryOf(next, 'PLACED').count, 'Retry shows the new Order').toBe(entryOf(first, 'PLACED').count + 1);
          expect(Date.parse(next.asOf), 'a later asOf').toBeGreaterThan(Date.parse(first.asOf));
          await expect(ui.refreshAlert).toHaveCount(0);
          await expect(ui.staleDot).toHaveCount(0);
          await ui.expectShows(next);
        });

        await test.step('3 a reload shows current figures, a new Updated and no alert', async () => {
          const before = await lastBodyOf(page);
          const reads = countWorkQueuesReads(page);
          await settledGoto(page, dashboardPath);
          await awaitDashboardSettled(page, reads);
          const body = await lastBodyOf(page);
          expect(Date.parse(body.asOf)).toBeGreaterThan(Date.parse(before.asOf));
          await ui.expectShows(body);
          await expect(ui.alert).toHaveCount(0);
          await expect(ui.refreshAlert).toHaveCount(0);
        });
      } finally {
        await closeOutAll(mSession, extra.map((order) => ({ order }))).catch(() => undefined);
        await m.context.close();
        await mSession.dispose();
      }
    });
});

const zones = ['America/Los_Angeles', 'Pacific/Kiritimati'] as const;
for (const timezoneId of zones) {
  test.describe(`E2E-48-04 server time in ${timezoneId}`, () => {
    test.use({ timezoneId });

    test(`E2E-48-04 ages and buckets are server time whatever the browser zone or clock (${timezoneId})`,
      t5('@compat'), async ({ browser, actors, api }) => {
        test.setTimeout(360_000);
        const admin = await actors('admin');
        const products = await seedRecordProducts(admin, 'Dashboard zones');
        const k = await registerThroughApi(api);
        const d1 = await deliveryPerson(api);
        const m = await staffContext(browser, 'moderator');
        const mSession = await ApiSession.signIn(m.user);
        const kSession = await ApiSession.signIn(k);
        const page = m.page;
        const ui = dashboardUi(page);
        const toClose: { order: FixtureOrder; assignee?: typeof d1 }[] = [];
        try {
          expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'the browser zone').toBe(timezoneId);
          const p = await failedOrder(mSession, await plainOrder(api, k, products), d1);
          const q = await readyOrder(mSession, await plainOrder(api, k, products), d1);
          const r = await plainOrder(api, k, products);
          toClose.push({ order: p, assignee: d1 }, { order: q, assignee: d1 }, { order: r, assignee: d1 });
          const collected = await refundableOrder(mSession, r, d1);
          // R is placed 10 d before its request: age the Order, then submit.
          ageBy(r.trackingNumber, '10 days');
          // The Order now reads 10 d earlier, so the account answer is checked against that placedAt, not the stale fixture's.
          const tenDaysBefore = (iso: string) => {
            const day = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
            day.setUTCDate(day.getUTCDate() - 10);
            return `${day.toISOString().slice(0, 10)}${iso.slice(10)}`;
          };
          const aged = { ...r, placedAt: tenDaysBefore(r.placedAt) };
          const reason = 'Synthetic: the item arrived damaged';
          await accountSender(kSession)(aged, reason, { paid: collected.amount, refunded: '0.00', canRequestRefund: false, refund: { state: 'REQUESTED', reason } });
          const anchors = {
            FAILED_DELIVERY: olderThanAll('FAILED_DELIVERY', p.trackingNumber),
            READY_FOR_DELIVERY: olderThanAll('READY_FOR_DELIVERY', q.trackingNumber),
            REFUNDS: olderThanAll('REFUNDS', r.trackingNumber),
          };

          // The clock is three days ahead of the database and every timer keeps running (a real poll may replace the figures).
          await page.clock.setFixedTime(new Date(Date.now() + 3 * 86_400_000));
          const capture = captureWorkQueues(page);
          await openDashboard(page);
          for (const queue of ['FAILED_DELIVERY', 'READY_FOR_DELIVERY', 'REFUNDS'] as const) {
            await expect.poll(async () => {
              await capture.settled();
              const body = capture.last()!.body!;
              const tile = await ui.tile(queue).oldest.innerText();
              return tile === dashboardCopy.oldest(oldestText(body, queue)!)
                && sameInstant(entryOf(body, queue).oldestSince!, anchors[queue]);
            }, { message: `${queue}: the Oldest text is server time and oldestSince is the fixture's anchor` }).toBe(true);
          }
          await expect(ui.updated).toHaveText(dashboardCopy.updated((await lastBodyOf(page)).asOf));
          await expect(ui.tile('MESSAGES').oldest, 'Failed messages shows no Oldest').toHaveCount(0);
          await expect(ui.waitingHeaders).toHaveText(['Queue', 'Under 1 day', '1 to 3 days', '3 days or more']);
          await expect(ui.waitingNote).toBeVisible();
          const latest = await lastBodyOf(page);
          await ui.expectWaiting(latest);
        } finally {
          await closeOutAll(mSession, toClose).catch(() => undefined);
          await m.context.close();
          await mSession.dispose();
          await kSession.dispose();
        }
      });

    test(`E2E-48-04 literal formats and bucket headers come from a stubbed body (${timezoneId})`,
      t5('@compat'), async ({ browser }) => {
        test.setTimeout(240_000);
        const m = await staffContext(browser, 'moderator');
        const page = m.page;
        const ui = dashboardUi(page);
        try {
          await page.clock.setFixedTime(new Date(Date.now() + 3 * 86_400_000));
          const asOf = new Date().toISOString();
          const body = syntheticWorkQueues({
            asOf, queues: { PLACED: { count: 2, ageSeconds: 2 * 86_400 + 4 * 3_600 }, CONFIRMED: { count: 1, ageSeconds: 59 * 60 },
              READY_FOR_DELIVERY: { count: 1, ageSeconds: 30 * 3_600 }, MESSAGES: { count: 3 } },
          });
          const remove = await stubWorkQueues(page, body);
          captureWorkQueues(page);
          await openDashboard(page);
          await expect(ui.tile('PLACED').oldest).toHaveText('Oldest 2 d 4 h');
          await expect(ui.tile('CONFIRMED').oldest).toHaveText('Oldest 59 min');
          await expect(ui.tile('READY_FOR_DELIVERY').oldest).toHaveText('Oldest 1 d 6 h');
          await expect(ui.tile('MESSAGES').oldest).toHaveCount(0);
          await expect(ui.updated).toHaveText(`Updated ${formatDateTime(asOf)}`);
          await ui.expectWaiting(body);
          await remove();

          const custom = syntheticWorkQueues({ asOf, boundaries: [12, 48], queues: { PLACED: { count: 1, ageSeconds: 3_600 } } });
          await stubWorkQueues(page, custom);
          await settledAfter(page, () => ui.refresh.click());
          await expect(ui.waitingHeaders).toHaveText(['Queue', 'Under 12 hours', '12 hours to 2 days', '2 days or more']);
        } finally {
          await m.context.close();
        }
      });
  });
}

test.describe('E2E-48-05 real timer', () => {
  test('E2E-48-05 a new Order appears on about the next 30 s read without Refresh',
    t5(), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dashboard timer');
      const k = await registerThroughApi(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const page = m.page;
      const ui = dashboardUi(page);
      const extra: FixtureOrder[] = [];
      try {
        const capture = captureWorkQueues(page);
        await installWorkQueuesRequestCounter(page);
        await openDashboard(page);
        const t0 = Date.now();
        const first = await lastBodyOf(page);
        const reads0 = countWorkQueuesReads(page);
        await page.waitForTimeout(5_000);
        extra.push(await plainOrder(api, k, products));
        const apiDelta = entryOf(await workQueuesApi(mSession).read(), 'PLACED').count - entryOf(first, 'PLACED').count;
        expect(apiDelta, 'the API reports the new Order').toBe(1);
        await expect.poll(async () => Number(await ui.tile('PLACED').value.innerText().then((text) => text.replace(/,/g, ''))),
          { message: 'Placed rises on the next read', timeout: 45_000, intervals: [500] }).toBe(entryOf(first, 'PLACED').count + 1);
        const elapsed = Date.now() - t0;
        expect(elapsed, 'not before about 25 s').toBeGreaterThanOrEqual(24_000);
        expect(elapsed, 'by about 40 s').toBeLessThanOrEqual(41_000);
        await capture.settled();
        const reads = countWorkQueuesReads(page) - reads0;
        expect(reads === 1 || reads === 2, 'one or two reads in the window').toBe(true);
        expect(await workQueuesRequestCount(page)).toBeGreaterThanOrEqual(reads + reads0);
      } finally {
        await closeOutAll(mSession, extra.map((order) => ({ order }))).catch(() => undefined);
        await m.context.close();
        await mSession.dispose();
      }
    });
});

test.describe('E2E-48-06 Delivery load', () => {
  test('E2E-48-06 the disclosure shows the built loads, plain usernames, the truncation line and keeps its state across reads',
    t5('@cross-40-48', '@cross-41-48'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dashboard load');
      const k = await registerThroughApi(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const page = m.page;
      const ui = dashboardUi(page);
      const toClose: { order: FixtureOrder; assignee?: Awaited<ReturnType<typeof deliveryPerson>> }[] = [];
      try {
        const capture = await openClocked(page);
        const baseline = await workQueuesApi(mSession).read();
        const d1 = await deliveryPerson(api);
        const d2 = await deliveryPerson(api);
        const raise = baseline.deliveryLoad.totalPeople >= 50 ? fiftiethLoad(baseline) : 0;
        const place = () => plainOrder(api, k, products);
        const raised1 = await raiseLoad(mSession, place, d1, 2 + raise);
        const raised2 = await raiseLoad(mSession, place, d2, raise);
        toClose.push(...raised1.map((order) => ({ order })), ...raised2.map((order) => ({ order })));
        const out1 = await outOrder(mSession, await place(), d1);
        const out2 = await outOrder(mSession, await place(), d2);
        toClose.push({ order: out1, assignee: d1 }, { order: out2, assignee: d2 });
        const [ready1, ready2] = [2 + raise, raise];

        const body = (await pressRefresh(page))!;
        const listed = [d1, d2].map((person) => loadOf(body, person.user.username));
        if (listed.some((figures) => figures === null)) {
          throw new Error('ENVIRONMENT BLOCK: the fresh delivery people do not rank in the 50 listed, whatever load is raised');
        }

        await test.step('closed by default; the summary counts totalPeople', async () => {
          await expect(ui.load).not.toHaveAttribute('open', /.*/);
          await expect(ui.loadSummary).toHaveText(dashboardCopy.loadSummary(body.deliveryLoad.totalPeople));
        });
        await test.step('open: the rows equal the body in its order; the built figures; plain usernames', async () => {
          await ui.loadSummary.click();
          await expect(ui.loadRows).toHaveCount(body.deliveryLoad.people.length);
          for (const [index, person] of body.deliveryLoad.people.entries()) {
            await expect(ui.loadRows.nth(index).locator('td, th'), `row ${index + 1}`).toHaveText([person.username, person.ready.toLocaleString('en-US'), person.out.toLocaleString('en-US')]);
          }
          expect(listed[0]).toEqual({ ready: ready1, out: 1 });
          expect(listed[1]).toEqual({ ready: ready2, out: 1 });
          await expect(ui.load.getByRole('link'), 'usernames are plain text').toHaveCount(0);
        });

        await test.step('after D2 delivers and its raise Orders are cancelled, a Refresh drops D2', async () => {
          await closeOutAll(mSession, [...raised2.map((order) => ({ order })), { order: out2, assignee: d2 }]);
          toClose.length = 0;
          toClose.push(...raised1.map((order) => ({ order })), { order: out1, assignee: d1 });
          const after = (await pressRefresh(page))!;
          expect(loadOf(after, d2.user.username), 'D2 is gone').toBeNull();
          await expect(ui.loadRow(d2.user.username)).toHaveCount(0);
          expect(after.deliveryLoad.totalPeople).toBe(body.deliveryLoad.totalPeople - 1);
        });

        await test.step('stubs: the truncation line at 60 and not at 50; the empty text', async () => {
          const people = Array.from({ length: 50 }, (_, index) => ({ username: `rider.${String(index).padStart(2, '0')}`, ready: 60 - index, out: 0 }));
          let remove = await stubWorkQueues(page, syntheticWorkQueues({ people, totalPeople: 60 }));
          await pressRefresh(page);
          await expect(ui.loadTruncated).toHaveText(dashboardCopy.loadTruncated(60));
          await remove();
          remove = await stubWorkQueues(page, syntheticWorkQueues({ people, totalPeople: 50 }));
          await pressRefresh(page);
          await expect(ui.loadTruncated).toHaveCount(0);
          await remove();
          remove = await stubWorkQueues(page, syntheticWorkQueues());
          await pressRefresh(page);
          await expect(ui.loadEmpty).toBeVisible();
          await remove();
        });

        await test.step('the open or closed state survives two scheduled reads', async () => {
          await pressRefresh(page);
          const reads = capture.answers().length;
          for (const open of [true, false]) {
            const isOpen = await ui.load.evaluate((node) => (node as HTMLDetailsElement).open);
            if (isOpen !== open) await ui.loadSummary.click();
            for (let index = 0; index < 2; index += 1) {
              await settledAfter(page, () => page.clock.runFor(30_000), { paint: true });
              expect(await ui.load.evaluate((node) => (node as HTMLDetailsElement).open), `open=${open} after read ${index + 1}`).toBe(open);
            }
          }
          expect(capture.answers().length - reads, 'four new answers').toBe(4);
        });
      } finally {
        await closeOutAll(mSession, toClose).catch(() => undefined);
        await m.context.close();
        await mSession.dispose();
      }
    });
});
