import { formatDateTime, recordPage } from './accountRecoverySupport';
import { ApiSession } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { accountCartApi, loadWithAccountCart, signInWithCart, test } from './cartSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placementResponseWhere, ready,
  syntheticRecipient,
} from './checkoutSupport';
import {
  catalogFingerprint, dispatchedSnapshot, expectCustomerOrder, expectGuestView, expectOutcomeResponse,
  failedOrder, outcomeApi, outcomeCopy, outcomeKeysIn, outcomeKinds, outcomeUi, outOrder,
  reloadGuestTracking, retryResponseWhere, returnedOrder, returnInPage, staffOutcomeUi, statusNotes, syntheticNote,
} from './deliveryOutcomeSupport';
import {
  confirmOrder, countDispatchCommands, deliveryPerson, dispatchCopy, openDispatchDetail, readyOrder, settledGoto, userContext,
} from './dispatchSupport';
import { guestOrderRoutes, guestOrdersUi } from './guestOrdersSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import {
  flaggedOrder, guestReviewOrder, moneyFingerprint, plainOrder, reviewApi, seedReviewProducts, syntheticReason,
  type FixtureOrder,
} from './manualReviewSupport';
import {
  expectHistoryResponse, expectSame, historyUi, openOrdersFromAccount, orderHistoryCopy,
} from './orderHistorySupport';
import {
  expectStaffDetailResponse, findInQueue, orderEventCounts, orderVersion, queueUi, staffOrderRoutes, staffOrdersCopy,
  statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { frontendUrl } from './testApi';

/**
 * Ticket 41 T5 page specs (E2E-41-01…06): delivery outcomes in the browser against the real jar, PostgreSQL and the built
 * Next server. Staff queues are global, so each test names its Orders by Tracking Number; each DeliveryPerson is fresh, so
 * its list is asserted exactly. No Tracking Number, Order id, password, recipient or note is written to a title or
 * message. No bare `page.reload()` or `page.goto()`: `outcomeUi`/`deliveryUi`, `queueUi`, `openDispatchDetail` and
 * `settledGoto` wait for the network first (e2e plan §4).
 *
 * Written test-first on 2026-12-10. Before the feature each test fails at its first positive control: the delivery
 * card has no **Delivered** and the outcome routes answer 404.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t41', '@t41-T5', ...extra] });

/** What dispatch froze and what an outcome must never change: the money, the catalog and the dispatched snapshot. */
function frozen(trackingNumber: string) {
  return {
    money: moneyFingerprint(trackingNumber), catalog: catalogFingerprint(trackingNumber),
    snapshot: dispatchedSnapshot(trackingNumber),
  };
}

function expectFrozen(trackingNumber: string, before: ReturnType<typeof frozen>): void {
  const now = frozen(trackingNumber);
  expectSame(now.money, before.money, 'the accepted money is unchanged');
  expectSame(now.catalog, before.catalog, 'the catalog is unchanged');
  expectSame(now.snapshot, before.snapshot, 'the dispatched snapshot is unchanged');
}

test.describe('E2E-41-01 the assignee records Delivered', () => {
  test('E2E-41-01 D1 records Delivered; staff, the Customer and the guest see it after reload and nothing else changed',
    t5('@regression', '@cross-25-41', '@cross-30-41', '@cross-33-41', '@cross-34-41', '@cross-40-41', '@cross-44-41'),
    async ({ page, browser, actors, api, playwright }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Outcome journey');
      const k = await registerThroughApi(api);
      await accountCartApi(api, k).seed([{ productId: products.plain.id, quantity: 2 }]);
      const d1 = await deliveryPerson(api);
      const kRecorded = recordPage(page);

      let trackingNumber = '';
      let placedAt = '';
      await test.step('K checks out a plain product in the browser', async () => {
        const ui = checkoutUi(page);
        await signInWithCart(page, k);
        await loadWithAccountCart(page, () => settledGoto(page, checkoutPath));
        await ready(ui, { account: true });
        await fillRecipient(ui, syntheticRecipient());
        const answered = placementResponseWhere(page);
        await ui.placeOrder.click();
        const placed = await expectPlacementResponse(await answered, { status: 201, guest: false });
        trackingNumber = placed.order.trackingNumber;
        placedAt = placed.order.placedAt;
        await expect(ui.placedHeading).toBeVisible();
      });
      const placedP: FixtureOrder = { trackingNumber, orderId: orderIdOf(trackingNumber), placedAt };

      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const p = await outOrder(mSession, placedP, d1);
      const placedG = await guestReviewOrder(playwright, 'plain', products);
      const g = await outOrder(mSession, placedG, d1);
      const pFrozen = frozen(p.trackingNumber);
      const gFrozen = frozen(g.trackingNumber);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      const dp = await userContext(browser, d1.user);
      const dRecorded = recordPage(dp.page);
      const commands = countDispatchCommands(dp.page, outcomeKinds);
      try {
        const delivery = outcomeUi(dp.page);
        await test.step('D1 opens My deliveries on To deliver and sees P and G with both outcome buttons', async () => {
          const listed = await delivery.openFromAccount();
          await expect(delivery.tab('OUT_FOR_DELIVERY'), 'To deliver is the default tab').toHaveAttribute('aria-pressed', 'true');
          expect(listed.items.map((item) => item.trackingNumber).sort(), 'exactly P and G')
            .toEqual([p.trackingNumber, g.trackingNumber].sort());
          for (const order of [p, g]) {
            await expect(delivery.deliveredButton(order.trackingNumber)).toBeVisible();
            await expect(delivery.failedButton(order.trackingNumber)).toBeVisible();
            await expect(delivery.retryChip(order.trackingNumber), 'no Retry chip before a failed attempt').toHaveCount(0);
          }
        });

        await test.step('the Delivered dialog has no cash field and Back sends nothing', async () => {
          await delivery.openDelivered(p.trackingNumber);
          await expect(delivery.deliveredFields, 'no cash field (Ticket 42)').toHaveCount(0);
          await delivery.deliveredBack.click();
          await expect(delivery.deliveredDialog).toBeHidden();
          expect(commands.sent('delivered'), 'Back sent no request').toBe(0);
        });

        await test.step('D1 confirms P delivered: "Marked delivered.", P leaves To deliver and is on no tab after reload', async () => {
          const outcome = await delivery.deliver(p.trackingNumber);
          await expectOutcomeResponse(outcome.answer, {
            id: p.orderId, status: 'DELIVERED', previousAttempt: null, version: orderVersion(p.trackingNumber),
          });
          expect(outcome.list.items.map((item) => item.id), 'P left the list').toEqual([g.orderId]);
          await expect(delivery.markedDelivered).toBeVisible();
          const reloaded = await delivery.reload();
          expect(reloaded.items.map((item) => item.id), 'To deliver after reload').toEqual([g.orderId]);
          await expect(delivery.card(p.trackingNumber)).toHaveCount(0);
          expect((await delivery.selectTab('READY_FOR_DELIVERY')).items, 'P is not on Ready to pick up either').toEqual([]);
        });

        await test.step('D1 records G delivered too', async () => {
          await delivery.selectTab('OUT_FOR_DELIVERY');
          const outcome = await delivery.deliver(g.trackingNumber);
          await expectOutcomeResponse(outcome.answer, { id: g.orderId, status: 'DELIVERED', version: orderVersion(g.trackingNumber) });
          expect(outcome.list.items, 'nothing left to deliver').toEqual([]);
          await expect(delivery.empty('OUT_FOR_DELIVERY')).toBeVisible();
          await dRecorded.settled();
          expect(dRecorded.calls.filter((call) => call.method === 'POST' && call.status !== 401
            && call.path.startsWith('/api/delivery/')).map((call) => [call.path, call.status]),
          'D1 sent exactly two delivered commands, both 200').toEqual([
            [`/api/delivery/orders/${p.orderId}/delivered`, 200], [`/api/delivery/orders/${g.orderId}/delivered`, 200]]);
        });

        const staff = staffOutcomeUi(m.page);
        await test.step('M reloads P: chip Delivered, History "Delivered", payment not collected, no action', async () => {
          const detail = await openDispatchDetail(m.page, p);
          expect(detail.status, 'Delivered').toBe('DELIVERED');
          await expect(staff.statusChip('DELIVERED')).toBeVisible();
          await staff.open(staff.history);
          const at = detail.history.find((entry) => entry.status === 'DELIVERED')!.at;
          await expect(staff.history).toContainText(outcomeCopy.deliveredEntry(formatDateTime(at), d1.user.username));
          await expect(staff.paymentChip('NOT_COLLECTED'), 'COD not collected').toBeVisible();
          await staff.open(staff.payment);
          await expect(staff.outcomeControls, 'no outcome control on a Delivered Order').toHaveCount(0);
          await expect(staff.dispatchControls).toHaveCount(0);
          await expect(staff.confirm).toHaveCount(0);
        });

        await test.step('M finds G on the staff guest-order list as Delivered', async () => {
          const guestList = guestOrdersUi(m.page);
          await guestList.load(() => settledGoto(m.page, guestOrderRoutes.page));
          await guestList.filterBy({ trackingNumber: g.trackingNumber });
          await expect(guestList.statusCell(g.trackingNumber)).toHaveText(staffOrdersCopy.status.DELIVERED);
        });

        await test.step('K sees P as Delivered with all five steps done and no note or assignee', async () => {
          await settledGoto(page, '/account');
          const listed = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
          expect(listed.items.find((entry) => entry.trackingNumber === p.trackingNumber)?.status, 'listed Delivered')
            .toBe('DELIVERED');
          await expect(historyUi(page).row(p.trackingNumber)).toContainText(orderHistoryCopy.statusDelivered);
          await expectCustomerOrder(page, p, 'DELIVERED', [d1.user.username]);
          await kRecorded.settled();
          expect(kRecorded.calls.flatMap((call) => outcomeKeysIn(call.text)), 'no outcome key in any answer K read')
            .toEqual([]);
        });

        await test.step('the guest sees G as Delivered, also after reload', async () => {
          const gPage = await guest.newPage();
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          const answer = await trackOrder(gPage, g.trackingNumber, placedG.password);
          expect(answer.current?.status(), 'the tracked Order is read').toBe(200);
          await expectGuestView(gPage, 'DELIVERED', [d1.user.username]);
          expect(await reloadGuestTracking(gPage), 'the guest view reloads').toBe(200);
          await expectGuestView(gPage, 'DELIVERED', [d1.user.username]);
        });

        await test.step('database: one Delivered row by D1 each, one notice, money, catalog and snapshot unchanged', async () => {
          for (const [order, before] of [[p, pFrozen], [g, gFrozen]] as const) {
            expect(statusEvents(order.trackingNumber).filter((event) => event.toStatus === 'DELIVERED')
              .map((event) => event.actor), 'one Delivered row by D1').toEqual([d1.user.username]);
            expect(orderEventCounts(order.trackingNumber).ORDER_DELIVERED, 'one delivered notice').toBe(1);
            expectFrozen(order.trackingNumber, before);
          }
        });
      } finally {
        await dp.context.close();
        await guest.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-41-02 Couldn\'t deliver, retry, delivered', () => {
  test('E2E-41-02 a failed attempt with a note, staff arrange a retry, and the second attempt is delivered',
    t5('@cross-34-41', '@cross-40-41'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Outcome retry');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const p = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const note = syntheticNote();
      const before = frozen(p.trackingNumber);
      const dp = await userContext(browser, d1.user);
      const kPage = await userContext(browser, k, null);
      const commands = countDispatchCommands(m.page, outcomeKinds);
      try {
        const delivery = outcomeUi(dp.page);
        await test.step('D1 records a failed attempt with a note: "Failed attempt recorded.", P on no tab after reload', async () => {
          const listed = await delivery.openFromAccount();
          expect(listed.items.map((item) => item.id), 'P is to deliver').toEqual([p.orderId]);
          const outcome = await delivery.fail(p.trackingNumber, note);
          await expectOutcomeResponse(outcome.answer, {
            id: p.orderId, status: 'FAILED_DELIVERY', previousAttempt: { note }, version: orderVersion(p.trackingNumber),
          });
          expect(outcome.list.items, 'P left To deliver').toEqual([]);
          await expect(delivery.failedRecorded).toBeVisible();
          expect((await delivery.reload()).items, 'To deliver after reload').toEqual([]);
          expect((await delivery.selectTab('READY_FOR_DELIVERY')).items, 'and not on Ready to pick up').toEqual([]);
        });

        await test.step('K sees "Delivery attempt failed" with step 4 current and never the note', async () => {
          await expectCustomerOrder(kPage.page, p, 'FAILED_DELIVERY', [note, d1.user.username]);
        });

        const staff = staffOutcomeUi(m.page);
        let failedAt = '';
        await test.step('M finds P in the Failed delivery tab, reads the chip, History and the last attempt', async () => {
          const queue = queueUi(m.page);
          await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
          await queue.selectTab('FAILED_DELIVERY');
          await expect(queue.caption).toHaveText(staffOrdersCopy.caption.FAILED_DELIVERY);
          const hit = await findInQueue(mSession, p.trackingNumber, 'FAILED_DELIVERY');
          expect(hit, 'P is listed under Failed delivery').not.toBeNull();
          const shown = await queue.showRow(p.trackingNumber, 'FAILED_DELIVERY');
          expect(shown.pageIndex, 'on the page the API reports').toBe(hit!.pageIndex);
          await expect(queue.statusCell(p.trackingNumber)).toHaveText(staffOrdersCopy.status.FAILED_DELIVERY);

          const detail = await openDispatchDetail(m.page, p);
          failedAt = detail.history.find((entry) => entry.status === 'FAILED_DELIVERY')!.at;
          await expect(staff.statusChip('FAILED_DELIVERY')).toBeVisible();
          await staff.open(staff.history);
          await expect(staff.history)
            .toContainText(outcomeCopy.failedEntry(formatDateTime(failedAt), d1.user.username, note));
          await expect(staff.lastAttempt).toHaveText(outcomeCopy.lastAttempt(formatDateTime(failedAt), note));
          await expect(staff.arrangeRetry).toBeVisible();
          await expect(staff.recordReturn).toBeVisible();
        });

        await test.step('M arranges the retry: D1 is preselected; "Order sent out again.", chip Out, History by M', async () => {
          await staff.arrangeRetry.click();
          await expect(staff.retryHeading).toBeVisible();
          await expect(staff.retryBody).toBeVisible();
          await expect(staff.retryPicker.locator('option:checked'), 'the current assignee is preselected')
            .toHaveText(d1.user.username);
          const answered = retryResponseWhere(m.page);
          await staff.sendOut.click();
          const detail = await expectStaffDetailResponse(await answered, storedOrderOf(p.trackingNumber),
            { id: p.orderId, version: orderVersion(p.trackingNumber) });
          expect(detail.status, 'Out for delivery again').toBe('OUT_FOR_DELIVERY');
          await expect(staff.retrySent).toBeVisible();
          await expect(staff.statusChip('OUT_FOR_DELIVERY')).toBeVisible();
          const reloaded = await openDispatchDetail(m.page, p);
          await staff.open(staff.history);
          const outAt = reloaded.history.filter((entry) => entry.status === 'OUT_FOR_DELIVERY').at(-1)!.at;
          await expect(staff.history).toContainText(dispatchCopy.outEntry(formatDateTime(outAt), m.user.username));
          expect(commands.sent('retry'), 'one retry request').toBe(1);
        });

        await test.step('K sees Out for delivery with step 4 current, still without the note', async () => {
          await expectCustomerOrder(kPage.page, p, 'OUT_FOR_DELIVERY', [note, d1.user.username]);
        });

        await test.step('D1 reloads To deliver: the Retry chip, the previous attempt and both buttons; Delivered succeeds', async () => {
          const listed = await delivery.selectTab('OUT_FOR_DELIVERY');
          expect(listed.items.map((item) => item.id), 'P is back').toEqual([p.orderId]);
          expect(listed.items[0].previousAttempt?.note, 'the previous attempt is the note').toBe(note);
          await expect(delivery.retryChip(p.trackingNumber)).toBeVisible();
          await expect(delivery.previousAttempt(p.trackingNumber)).toHaveText(
            outcomeCopy.previousAttempt(formatDateTime(listed.items[0].previousAttempt!.at), note));
          await expect(delivery.deliveredButton(p.trackingNumber)).toBeVisible();
          await expect(delivery.failedButton(p.trackingNumber)).toBeVisible();
          const outcome = await delivery.deliver(p.trackingNumber);
          await expectOutcomeResponse(outcome.answer, {
            id: p.orderId, status: 'DELIVERED', previousAttempt: { note }, version: orderVersion(p.trackingNumber),
          });
          await expect(delivery.markedDelivered).toBeVisible();
          expect((await delivery.reload()).items, 'P is on no tab').toEqual([]);
        });

        await test.step('K finally sees Delivered with all steps done, never the note', async () => {
          await expectCustomerOrder(kPage.page, p, 'DELIVERED', [note, d1.user.username]);
        });

        await test.step('database: the history, one note, and the dispatched snapshot unchanged', async () => {
          expect(statusEvents(p.trackingNumber).map((event) => event.toStatus), 'the path of the Order').toEqual([
            'CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY', 'OUT_FOR_DELIVERY', 'DELIVERED']);
          expect(statusNotes(p.trackingNumber).map((row) => row.note), 'only the failed row holds a note')
            .toEqual([null, null, null, note, null, null]);
          expectFrozen(p.trackingNumber, before);
        });
      } finally {
        await kPage.context.close();
        await dp.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-41-03 Failed delivery recorded as Returned', () => {
  test('E2E-41-03 an Admin records the return; it persists, the Customer sees Returned and no money or stock moved',
    t5('@regression', '@cross-33-41', '@cross-34-41'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Outcome return');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const p = await failedOrder(mSession, await plainOrder(api, k, products), d1);
      const before = frozen(p.trackingNumber);
      const a = await staffContext(browser, 'admin');
      const kPage = await userContext(browser, k, null);
      const dp = await userContext(browser, d1.user);
      try {
        const staff = staffOutcomeUi(a.page);
        await test.step('A opens the dialog: no note field; the body says nothing is refunded or restocked', async () => {
          await openDispatchDetail(a.page, p);
          await staff.recordReturn.click();
          await expect(staff.returnHeading).toBeVisible();
          await expect(staff.returnBody).toBeVisible();
          await expect(staff.returnFields, 'no note field').toHaveCount(0);
          await staff.returnBack.click();
          await expect(staff.returnDialog).toBeHidden();
          expect(statusEvents(p.trackingNumber).at(-1)?.toStatus, 'Back wrote nothing').toBe('FAILED_DELIVERY');
        });

        await test.step('A records the return: "Return recorded.", chip Returned, History by A, no more controls', async () => {
          const answer = await returnInPage(a.page);
          const detail = await expectStaffDetailResponse(answer, storedOrderOf(p.trackingNumber),
            { id: p.orderId, version: orderVersion(p.trackingNumber) });
          expect(detail.status, 'Returned').toBe('RETURNED');
          await expect(staff.returnRecorded).toBeVisible();
          const reloaded = await openDispatchDetail(a.page, p);
          await expect(staff.statusChip('RETURNED')).toBeVisible();
          await staff.open(staff.history);
          const at = reloaded.history.find((entry) => entry.status === 'RETURNED')!.at;
          await expect(staff.history).toContainText(outcomeCopy.returnedEntry(formatDateTime(at), a.user.username));
          await expect(staff.paymentChip('NOT_COLLECTED'), 'COD not collected').toBeVisible();
          await staff.open(staff.payment);
          await expect(staff.outcomeControls, 'no further controls').toHaveCount(0);
          await expect(staff.dispatchControls).toHaveCount(0);
          expect(/refund/i.test(await staff.main.innerText()), 'no refund item on the page').toBe(false);
        });

        await test.step('K sees the chip "Returned" (danger), no tracker and no refund wording', async () => {
          await expectCustomerOrder(kPage.page, p, 'RETURNED', [p.note, d1.user.username]);
          await expect(kPage.page.getByRole('main').locator('.chip')).toHaveClass(/chip-danger/);
          expect(/refund/i.test(await kPage.page.getByRole('main').innerText()), 'no refund wording').toBe(false);
        });

        await test.step('D1 has P on no tab', async () => {
          const delivery = outcomeUi(dp.page);
          expect((await delivery.openFromAccount()).items, 'nothing to deliver').toEqual([]);
          expect((await delivery.selectTab('READY_FOR_DELIVERY')).items, 'nothing to pick up').toEqual([]);
        });

        await test.step('database: one Returned row by A; money, catalog and snapshot unchanged; one notice', async () => {
          expect(statusEvents(p.trackingNumber).filter((event) => event.toStatus === 'RETURNED').map((event) => event.actor),
            'one Returned row by A').toEqual([a.user.username]);
          expect(orderEventCounts(p.trackingNumber).ORDER_RETURNED, 'one returned notice').toBe(1);
          expectFrozen(p.trackingNumber, before);
        });
      } finally {
        await dp.context.close();
        await kPage.context.close();
        await a.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-41-04 an invalid note is refused and nothing changes', () => {
  test('E2E-41-04 an empty note shows "Write a short note." and sends nothing; a 501-character note is 400; P stays out',
    t5(), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Outcome note');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const p = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const dp = await userContext(browser, d1.user);
      const commands = countDispatchCommands(dp.page, outcomeKinds);
      try {
        const delivery = outcomeUi(dp.page);
        await test.step('an empty and a whitespace-only note show the inline error, linked to the field, and send nothing', async () => {
          await delivery.openFromAccount();
          await delivery.openFailed(p.trackingNumber);
          await expect(delivery.note, 'the field caps input at 500').toHaveAttribute('maxlength', '500');
          for (const text of ['', '   ']) {
            await delivery.note.fill(text);
            await delivery.recordFailed.click();
            await expect(delivery.noteError).toBeVisible();
            await expect(delivery.note).toHaveAttribute('aria-describedby', /.+/);
            await expect(delivery.note).toHaveAccessibleDescription(outcomeCopy.noteRequired);
            await expect(delivery.failedDialog, 'the dialog stays open').toBeVisible();
          }
          expect(commands.sent('failed'), 'no request while the note is invalid').toBe(0);
        });

        await test.step('a 501-character note through the API is 400 INVALID_REQUEST and writes nothing', async () => {
          await delivery.failedBack.click();
          await expect(delivery.failedDialog).toBeHidden();
          const refused = await outcomeApi(d1.session).failed(p.orderId, p.version, 'x'.repeat(501));
          expect(refused.status(), 'a note over 500 characters').toBe(400);
          expect((JSON.parse(await refused.text()) as { code: string }).code, 'the error code').toBe('INVALID_REQUEST');
          expect(statusEvents(p.trackingNumber).map((event) => event.toStatus), 'no failed row')
            .toEqual(['CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY']);
        });

        await test.step('after reload P is still to deliver with Delivered available', async () => {
          const reloaded = await delivery.reload();
          expect(reloaded.items.map((item) => item.id), 'P is still out').toEqual([p.orderId]);
          await expect(delivery.deliveredButton(p.trackingNumber)).toBeVisible();
          await expect(delivery.failedButton(p.trackingNumber)).toBeVisible();
          expect(orderVersion(p.trackingNumber), 'the version is unchanged').toBe(p.version);
        });

        await test.step('positive control: a valid note is accepted', async () => {
          const note = syntheticNote();
          const outcome = await delivery.fail(p.trackingNumber, note);
          await expectOutcomeResponse(outcome.answer, {
            id: p.orderId, status: 'FAILED_DELIVERY', previousAttempt: { note }, version: orderVersion(p.trackingNumber),
          });
          expect(statusNotes(p.trackingNumber).at(-1), 'the stripped note is stored').toEqual({ toStatus: 'FAILED_DELIVERY', note });
        });
      } finally {
        await dp.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-41-05 wrong actors see nothing', () => {
  test('E2E-41-05 another DeliveryPerson and a Moderator see no Order out for D1 and no outcome button',
    t5('@security', '@cross-08-41', '@cross-40-41'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Outcome actors');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const d2 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const p = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const d2Page = await userContext(browser, d2.user);
      const d1Page = await userContext(browser, d1.user);
      try {
        await test.step('D2 sees both lists empty and no outcome button for P', async () => {
          const delivery = outcomeUi(d2Page.page);
          expect((await delivery.openFromAccount()).items, 'D2 has nothing to deliver').toEqual([]);
          await expect(delivery.empty('OUT_FOR_DELIVERY')).toBeVisible();
          await expect(delivery.deliveredButton(p.trackingNumber)).toHaveCount(0);
          await expect(delivery.failedButton(p.trackingNumber)).toHaveCount(0);
          expect((await delivery.selectTab('READY_FOR_DELIVERY')).items, 'D2 has nothing to pick up').toEqual([]);
          await expect(delivery.empty('READY_FOR_DELIVERY')).toBeVisible();
        });

        await test.step('M opens /delivery: both lists empty and no outcome button for P', async () => {
          const delivery = outcomeUi(m.page);
          expect((await delivery.open()).items, 'the Moderator has nothing to deliver').toEqual([]);
          await expect(delivery.deliveredButton(p.trackingNumber)).toHaveCount(0);
          await expect(delivery.failedButton(p.trackingNumber)).toHaveCount(0);
          expect((await delivery.selectTab('READY_FOR_DELIVERY')).items, 'the Moderator has nothing to pick up').toEqual([]);
        });

        await test.step('positive control: D1 sees P with Delivered', async () => {
          const delivery = outcomeUi(d1Page.page);
          const listed = await delivery.openFromAccount();
          expect(listed.items.map((item) => item.id), 'D1 sees exactly P').toEqual([p.orderId]);
          await expect(delivery.deliveredButton(p.trackingNumber)).toBeVisible();
          expect(statusEvents(p.trackingNumber).map((event) => event.toStatus), 'nothing was recorded by the others')
            .toEqual(['CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY']);
        });
      } finally {
        await d1Page.context.close();
        await d2Page.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-41-06 the customer tracker for each status', () => {
  test('E2E-41-06 the tracker shows the right current step per status and is hidden for Cancelled and Returned',
    t5('@cross-30-41', '@cross-33-41'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Outcome tracker');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const placed = await plainOrder(api, k, products);
      const confirmed = await plainOrder(api, k, products);
      await confirmOrder(mSession, confirmed);
      const readied = await readyOrder(mSession, await plainOrder(api, k, products), d1);
      const out = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const cancelled = await flaggedOrder(api, k, products);
      await expectStaffDetailResponse(await reviewApi(mSession).reject(cancelled.orderId, orderVersion(cancelled.trackingNumber),
        syntheticReason()), storedOrderOf(cancelled.trackingNumber),
      { id: cancelled.orderId, review: 'REJECTED', version: orderVersion(cancelled.trackingNumber) });
      const gOut = await guestReviewOrder(playwright, 'plain', products);
      const gFailed = await guestReviewOrder(playwright, 'plain', products);
      const gReturned = await guestReviewOrder(playwright, 'plain', products);
      await outOrder(mSession, gOut, d1);
      const failed = await failedOrder(mSession, gFailed, d1);
      const returned = await returnedOrder(mSession, gReturned, d1);
      const kPage = await userContext(browser, k, null);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      try {
        await test.step('K\'s account Orders: the tracker and the status text for each status, also after reload', async () => {
          const cases = [
            [placed, 'PLACED'], [confirmed, 'CONFIRMED'], [readied, 'READY_FOR_DELIVERY'], [out, 'OUT_FOR_DELIVERY'],
            [cancelled, 'CANCELLED'],
          ] as const;
          for (const [order, status] of cases) {
            await expectCustomerOrder(kPage.page, order, status, [d1.user.username]);
            await expectCustomerOrder(kPage.page, order, status, [d1.user.username]);
          }
        });

        await test.step('K\'s history list shows status text only', async () => {
          await settledGoto(kPage.page, '/account');
          const listed = await expectHistoryResponse(await openOrdersFromAccount(kPage.page), { page: 0 });
          expect(listed.items.length, 'the five Orders are listed').toBe(5);
          await expect(historyUi(kPage.page).main.locator('.progress'), 'no tracker in the list').toHaveCount(0);
        });

        await test.step('the guest views: Out has step 4 current; Failed adds the warn chip; Returned has no tracker', async () => {
          const gPage = await guest.newPage();
          for (const [order, status] of [[gOut, 'OUT_FOR_DELIVERY'], [gFailed, 'FAILED_DELIVERY'], [gReturned, 'RETURNED']] as const) {
            await settledGoto(gPage, guestTrackingRoutes.formPage);
            const answer = await trackOrder(gPage, order.trackingNumber, order.password);
            expect(answer.current?.status(), 'the tracked Order is read').toBe(200);
            await expectGuestView(gPage, status, [failed.note, returned.note, d1.user.username]);
          }
        });
      } finally {
        await guest.close();
        await kPage.context.close();
        await m.context.close();
      }
    });
});
