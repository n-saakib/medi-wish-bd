import { readFileSync, statSync } from 'node:fs';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { formatDateTime, holdNext, loseFirstResponse, recordPage, storedText } from './accountRecoverySupport';
import { ApiSession, apiSuperAdmin, changeRole, findUser, readUserRoles } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import {
  accountCartApi, expectTargets, horizontalOverflow, loadWithAccountCart, signInWithCart, test,
} from './cartSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placementResponseWhere, ready,
  syntheticRecipient,
} from './checkoutSupport';
import {
  catalogFingerprint, deliveredResponseWhere, dispatchedSnapshot, expectCustomerOrder, expectGuestView,
  expectOutcomeResponse, failedOrder, failedResponseWhere, isFailedRequest, outcomeApi, outcomeCopy, outcomeKeysIn,
  outcomeKinds, outcomeUi, outOrder, reloadGuestTracking, retryInPage, retryResponseWhere, returnedResponseWhere,
  returnInPage, staffFailedResponseWhere, staffFailInPage, staffOutcomeUi, statusNotes, syntheticNote, trackerUi,
} from './deliveryOutcomeSupport';
import {
  assignmentRows, countDispatchCommands, deliveryCopy, deliveryOrdersResponseWhere, deliveryPerson, deliveryUi,
  dispatchCopy, isDeliveryApiRequest, isDeliveryOrdersRequest, openDispatchDetail, pickUpInPage, readyOrder,
  settledGoto, userContext,
} from './dispatchSupport';
import { guestOrderRoutes, guestOrdersUi } from './guestOrdersSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import {
  guestReviewOrder, moneyFingerprint, plainOrder, seedReviewProducts, type FixtureOrder,
} from './manualReviewSupport';
import {
  expectHistoryResponse, expectSame, historyUi, holdsAny, openOrdersFromAccount, orderHistoryCopy,
} from './orderHistorySupport';
import { accentColour, encodedForms } from './profileSupport';
import {
  expectStaffDetailResponse, expectStaffError, findInQueue, orderEventCounts, orderVersion, queueUi, staffOrderRoutes,
  staffOrdersCopy, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, injection, watchForInjection } from './storefrontSupport';
import { registerThroughApi, signIn } from './support';
import { apiLogPath, frontendUrl } from './testApi';

/**
 * Delivery outcomes (Delivered, Couldn't deliver, Arrange retry, Record return) against the real jar, PostgreSQL and the
 * built Next server. Staff queues are global, so each case names its Orders by Tracking Number; each DeliveryPerson is
 * fresh, so its list is asserted exactly. No Tracking Number, Order id, password, recipient or note is written to a
 * title or message. No bare `page.reload()` or `page.goto()`: `outcomeUi`, `queueUi`, `openDispatchDetail` and
 * `settledGoto` wait for the network first.
 */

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

test('E2E-41-01 the assignee marks an Order delivered and every view agrees', {
  tag: ['@t41', '@t41-T5', '@t41-T7', '@smoke', '@regression', '@cross-25-41', '@cross-30-41', '@cross-33-41',
    '@cross-34-41', '@cross-40-41', '@cross-44-41'],
}, async ({ page, browser, actors, api, playwright }) => {
  test.setTimeout(420_000);
  const admin = await actors('admin');
  const products = await seedReviewProducts(admin, 'Outcome journey');
  const k = await registerThroughApi(api);
  await accountCartApi(api, k).seed([{ productId: products.plain.id, quantity: 2 }]);
  const d1 = await deliveryPerson(api);
  const d2 = await deliveryPerson(api);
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
      expect(detail.payment.state, 'delivery records no cash').toBe('NOT_COLLECTED');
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
      expect(kRecorded.calls.some((call) => call.text !== ''), 'positive control: K read JSON answers').toBe(true);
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

    await test.step('another delivery person\'s Delivered is 404', async () => {
      await expectStaffError(await outcomeApi(d2.session).delivered(p.orderId, orderVersion(p.trackingNumber)), 404,
        'NOT_FOUND');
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

test('E2E-41-02 a failed attempt needs a note, staff send it out again, and it is delivered', {
  tag: ['@t41', '@t41-T5', '@cross-34-41', '@cross-40-41'],
}, async ({ browser, actors, api }) => {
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
  const deliveryCommands = countDispatchCommands(dp.page, outcomeKinds);
  try {
    const delivery = outcomeUi(dp.page);
    await test.step('an empty note shows the inline error, linked to the field, and sends nothing', async () => {
      await delivery.openFromAccount();
      await delivery.openFailed(p.trackingNumber);
      await delivery.recordFailed.click();
      await expect(delivery.noteError).toBeVisible();
      await expect(delivery.note).toHaveAttribute('aria-describedby', /.+/);
      await expect(delivery.note).toHaveAccessibleDescription(outcomeCopy.noteRequired);
      await expect(delivery.failedDialog, 'the dialog stays open').toBeVisible();
      expect(deliveryCommands.sent('failed'), 'no request while the note is invalid').toBe(0);
      await delivery.failedBack.click();
      await expect(delivery.failedDialog).toBeHidden();
      expect(statusEvents(p.trackingNumber).map((event) => event.toStatus), 'no failed row')
        .toEqual(['CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY']);
    });

    await test.step('D1 records a failed attempt with a note: "Failed attempt recorded.", P on no tab after reload', async () => {
      const listed = await delivery.reload();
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

    await test.step('K sees "Delivery attempt failed" with step 4 current and never the note, also after a reload', async () => {
      await expectCustomerOrder(kPage.page, p, 'FAILED_DELIVERY', [note, d1.user.username]);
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

test('E2E-41-03 staff record a return and nothing is refunded or restocked', {
  tag: ['@chrome-only', '@t41', '@t41-T5', '@regression', '@cross-33-41', '@cross-34-41'],
}, async ({ browser, actors, api }) => {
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

test('E2E-41-13 a failed attempt is stored, its answer is lost, and the list decides', {
  tag: ['@chrome-only', '@t41', '@t41-T6', '@recovery'],
}, async ({ browser, actors, api }) => {
  test.setTimeout(360_000);
  const admin = await actors('admin');
  const products = await seedReviewProducts(admin, 'Outcome recovery');
  const k = await registerThroughApi(api);
  const d1 = await deliveryPerson(api);
  const m = await staffContext(browser, 'moderator');
  const mSession = await ApiSession.signIn(m.user);
  const p = await outOrder(mSession, await plainOrder(api, k, products), d1);
  const dp = await userContext(browser, d1.user);
  const commands = countDispatchCommands(dp.page, outcomeKinds);
  try {
    const delivery = outcomeUi(dp.page);
    await delivery.openFromAccount();

    await test.step('a lost failed answer: the page reloads, P is absent, "already updated", no second POST', async () => {
      const answers = await loseFirstResponse(dp.page, isFailedRequest);
      const note = syntheticNote();
      await delivery.openFailed(p.trackingNumber);
      await delivery.note.fill(note);
      const reloaded = deliveryOrdersResponseWhere(dp.page);
      await delivery.recordFailed.click();
      await delivery.settle(await reloaded);
      await expect(delivery.alreadyUpdated).toBeVisible();
      await expect(delivery.card(p.trackingNumber)).toHaveCount(0);
      expect(answers.map((answer) => answer.status), 'the server answered once').toEqual([200]);
      await expect.poll(() => commands.outcomes('failed'), 'no second POST').toBe(1);
      expect(statusEvents(p.trackingNumber).filter((event) => event.toStatus === 'FAILED_DELIVERY'), 'one Failed row')
        .toHaveLength(1);
      await dp.page.unrouteAll({ behavior: 'ignoreErrors' });
    });
  } finally {
    await mSession.dispose();
    await dp.context.close();
    await m.context.close();
  }
});

test('E2E-41-14 a demoted delivery person is signed out and staff finish the delivery with someone else', {
  tag: ['@chrome-only', '@t41', '@t41-T6', '@security', '@cross-08-41', '@cross-08-40', '@cross-03-40'],
}, async ({ browser, actors, api }) => {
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

    await test.step('signed in again as a Customer, D3 is sent from /delivery to /account', async () => {
      const calls: string[] = [];
      dp.page.on('request', (request) => {
        if (isDeliveryApiRequest(new URL(request.url()), request.method())) calls.push(request.method());
      });
      await signIn(dp.page, d3.user.username, d3.user.password);
      await expect(dp.page).toHaveURL('/account');
      await settledGoto(dp.page, '/delivery');
      await expect(dp.page).toHaveURL('/account');
      expect(calls, 'no delivery request as a Customer').toEqual([]);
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

/** The Order routes whose every answer is `no-store`: delivery, staff, account and guest reads. */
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

test('E2E-41-15 delivery notes, addresses and mobiles stay on the page that needs them', {
  tag: ['@t41', '@t41-T6', '@t40', '@t40-T6', '@security'],
}, async ({ browser, actors, api, playwright }) => {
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
  const a = await readyOrder(mSession, await plainOrder(api, k, products, ra), d1);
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
    let pickupId = '';
    let failedId = '';
    await test.step('D1 and M show the markup address as text; D1 picks up A', async () => {
      const delivery = deliveryUi(dp.page);
      await delivery.openFromAccount();
      await delivery.selectTab('READY_FOR_DELIVERY');
      await expect(delivery.card(a.trackingNumber)).toContainText(ra.addressLine);
      await expect(delivery.telLink(a.trackingNumber)).toHaveAttribute('href', `tel:${ra.mobile}`);
      const answer = await pickUpInPage(dp.page, a.trackingNumber);
      pickupId = answer.headers()['x-request-id'] ?? '';
      expect(answer.status(), 'the pickup').toBe(200);
      titles.push(await dp.page.title());
      stored.push(await storedText(dp.page));
      await openDispatchDetail(m.page, a);
      const ui = staffOutcomeUi(m.page);
      await ui.open(ui.deliveryDetails);
      await expect(ui.deliveryDetails).toContainText(ra.addressLine);
      titles.push(await m.page.title());
      stored.push(await storedText(m.page));
      await watch.assertInert();
      await staffWatch.assertInert();
    });

    await test.step('D1 records A failed with a markup note; M shows it as text; D1 sees it after the retry', async () => {
      const delivery = outcomeUi(dp.page);
      await delivery.selectTab('OUT_FOR_DELIVERY');
      const outcome = await delivery.fail(a.trackingNumber, note);
      failedId = outcome.answer.headers()['x-request-id'] ?? '';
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

    await test.step('the Customer and the guest see the state but never the note', async () => {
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
    await test.step('no value in a URL, title, stored text or console line; the mobile only in the tel: link', async () => {
      await recorded.settled();
      await staffRecorded.settled();
      expect(holdsAny([...recorded.urls, ...staffRecorded.urls, ...customerRecorded.urls].join('\n'), values),
        'no value in a URL').toBe(false);
      expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
      expect(holdsAny(stored.join('\n'), values), 'no value in storage or cookies').toBe(false);
      expect(holdsAny([...recorded.console, ...staffRecorded.console, ...customerRecorded.console].join('\n'), values),
        'no value in the console').toBe(false);
      const hrefs = await deliveryUi(dp.page).main.locator('a[href]').evaluateAll((links) =>
        links.map((link) => link.getAttribute('href') ?? ''));
      expect(hrefs.filter((href) => href.includes(ra.mobile)), 'the mobile only in its tel: link')
        .toEqual([`tel:${ra.mobile}`]);
    });

    await test.step('every delivery answer holds no customer email, username or account key', async () => {
      const delivery = recorded.calls.filter((call) => call.path.startsWith('/api/delivery/') && call.status === 200);
      expect(delivery.length > 0, 'positive control: delivery answers were recorded').toBe(true);
      expect(holdsAny(delivery.map((call) => call.text).join('\n'), [k.email, k.username]),
        'no customer email or username').toBe(false);
      for (const call of delivery) expect(/"customer/i.test(call.text), 'no customer key').toBe(false);
    });

    await test.step('every outcome and Order answer is no-store; the API log holds the status lines and none of the values', async () => {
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
        return hasStatusLog(slice, pickupId, 200) && hasStatusLog(slice, failedId, 200);
      }, { message: 'the API log has the pickup and failed status lines', timeout: 10_000 }).toBe(true);
      expect(holdsAny(slice, values), 'the log holds no Order value, password or note').toBe(false);
    });
  } finally {
    await mSession.dispose();
    await guest.close();
    await kPage.context.close();
    await dp.context.close();
    await m.context.close();
  }
});

const widths = [375, 1280] as const;

function outlineColour(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).outlineColor);
}

function focusInside(dialog: Locator): Promise<boolean> {
  return dialog.evaluate((element) => element.contains(document.activeElement));
}

async function expectFocusTrapped(page: Page, dialog: Locator, presses = 6): Promise<void> {
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let index = 0; index < presses; index += 1) {
      await page.keyboard.press(key);
      expect(await focusInside(dialog), `focus stays in the dialog after ${key}`).toBe(true);
    }
  }
}

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

test('E2E-41-21 staff and delivery outcome dialogs and the progress trackers by keyboard at 375 px', {
  tag: ['@t41', '@t41-T7', '@a11y', '@compat'],
}, async ({ page, browser, actors, api, playwright }) => {
  test.setTimeout(420_000);
  const admin = await actors('admin');
  const products = await seedReviewProducts(admin, 'Outcome access');
  const k = await registerThroughApi(api);
  const d1 = await deliveryPerson(api);
  const d2 = await deliveryPerson(api);
  const d3 = await deliveryPerson(api);
  const owner = await apiSuperAdmin(api);
  const d3Id = (await findUser(owner.session, d3.user.username)).id;
  const m = await staffContext(browser, 'moderator');
  const mSession = await ApiSession.signIn(m.user);
  const p = await outOrder(mSession, await plainOrder(api, k, products), d1);
  const q = await outOrder(mSession, await plainOrder(api, k, products), d1);
  const r = await failedOrder(mSession, await plainOrder(api, k, products), d1);
  const s = await failedOrder(mSession, await plainOrder(api, k, products), d1);
  const t = await outOrder(mSession, await plainOrder(api, k, products), d3);
  const gPlaced = await guestReviewOrder(playwright, 'plain', products);
  const g = await outOrder(mSession, gPlaced, d2);
  await changeRole(owner.session, d3Id, 'CUSTOMER', (await readUserRoles(owner.session, d3Id)).rolesVersion);
  const staff = staffOutcomeUi(m.page);
  const staffCommands = countDispatchCommands(m.page, outcomeKinds);
  await m.page.setViewportSize({ width: 375, height: 812 });
  const accent = await accentColour(m.page);
  const dp = await userContext(browser, d1.user);
  const guest = await browser.newContext({ baseURL: frontendUrl });
  try {
    await test.step('375 px keyboard: Arrange retry traps focus, labels the select; Escape returns focus and sends nothing', async () => {
      await openDispatchDetail(m.page, r);
      await tabTo(m.page, staff.arrangeRetry);
      expect(await outlineColour(staff.arrangeRetry), 'amber focus ring on Arrange retry').toBe(accent);
      await m.page.keyboard.press('Enter');
      await expect(staff.retryHeading).toBeVisible();
      await expect.poll(() => focusInside(staff.retryDialog), 'focus moves into the dialog').toBe(true);
      await expect(staff.retryPicker, 'the select is labelled "Delivery person"').toHaveCount(1);
      await expectFocusTrapped(m.page, staff.retryDialog);
      await m.page.keyboard.press('Escape');
      await expect(staff.retryDialog).toBeHidden();
      await expect(staff.arrangeRetry, 'focus returns to Arrange retry').toBeFocused();
      expect(staffCommands.all(), 'Escape sends nothing').toBe(0);
    });

    await test.step('375 px keyboard: Send out again; the outcome is announced; status is text', async () => {
      await m.page.keyboard.press('Enter');
      await expect(staff.retryHeading).toBeVisible();
      await expect(staff.retryPicker.locator('option:checked'), 'the current assignee is preselected')
        .toHaveText(staff.exactText(d1.user.username));
      await tabTo(m.page, staff.sendOut, 10);
      expect(await outlineColour(staff.sendOut), 'amber focus ring on Send out again').toBe(accent);
      const answered = retryResponseWhere(m.page);
      await m.page.keyboard.press('Enter');
      expect((await answered).status(), 'the keyboard retry').toBe(200);
      await expect(staff.retrySent, 'announced in a polite status region').toBeVisible();
      await expect(staff.statusChip('OUT_FOR_DELIVERY')).toHaveText(staffOrdersCopy.status.OUT_FOR_DELIVERY);
    });

    await test.step('375 px keyboard: Record return has no field; Escape sends nothing; the return is announced', async () => {
      await openDispatchDetail(m.page, s);
      await tabTo(m.page, staff.recordReturn);
      expect(await outlineColour(staff.recordReturn), 'amber focus ring on Record return').toBe(accent);
      await m.page.keyboard.press('Enter');
      await expect(staff.returnHeading).toBeVisible();
      await expect(staff.returnFields, 'no note field').toHaveCount(0);
      await expectFocusTrapped(m.page, staff.returnDialog);
      await m.page.keyboard.press('Escape');
      await expect(staff.returnDialog).toBeHidden();
      await expect(staff.recordReturn, 'focus returns to Record return').toBeFocused();
      expect(staffCommands.sent('returned'), 'Escape sends nothing').toBe(0);
      await m.page.keyboard.press('Enter');
      await tabTo(m.page, staff.confirmReturn, 10);
      const answered = returnedResponseWhere(m.page);
      await m.page.keyboard.press('Enter');
      expect((await answered).status(), 'the keyboard return').toBe(200);
      await expect(staff.returnRecorded, 'announced in a polite status region').toBeVisible();
      await expect(staff.statusChip('RETURNED')).toHaveText(staffOrdersCopy.status.RETURNED);
    });

    await test.step('375 px keyboard: Record failed attempt has a labelled note, an announced error and a returning focus', async () => {
      await openDispatchDetail(m.page, t);
      await tabTo(m.page, staff.recordFailed);
      expect(await outlineColour(staff.recordFailed), 'amber focus ring on Record failed attempt').toBe(accent);
      await m.page.keyboard.press('Enter');
      await expect(staff.failedHint).toBeVisible();
      await expect(staff.failedNote, 'the note is labelled').toHaveAccessibleName(/\S/);
      await expectFocusTrapped(m.page, staff.failedDialog);
      await tabTo(m.page, staff.failedSubmit, 10);
      await m.page.keyboard.press('Enter');
      await expect(staff.failedNoteError, 'the error is shown').toBeVisible();
      await expect(staff.failedNote).toHaveAccessibleDescription(outcomeCopy.noteRequired);
      expect(staffCommands.sent('staffFailed'), 'no request while the note is empty').toBe(0);
      await m.page.keyboard.press('Escape');
      await expect(staff.failedDialog).toBeHidden();
      await expect(staff.recordFailed, 'focus returns to Record failed attempt').toBeFocused();
      expect(staffCommands.sent('staffFailed'), 'Escape sends nothing').toBe(0);
      await m.page.keyboard.press('Enter');
      await tabTo(m.page, staff.failedNote, 10);
      await m.page.keyboard.type('Synthetic: recipient not reachable');
      await tabTo(m.page, staff.failedSubmit, 10);
      const answered = staffFailedResponseWhere(m.page);
      await m.page.keyboard.press('Enter');
      expect((await answered).status(), 'the keyboard failed attempt').toBe(200);
      await expect(staff.failedRecorded, 'announced in a polite status region').toBeVisible();
      await expect(staff.statusChip('FAILED_DELIVERY')).toHaveText(staffOrdersCopy.status.FAILED_DELIVERY);
    });

    await test.step('the staff Failed detail with its History note: 44 px targets and no overflow at 375 and 1280 px', async () => {
      for (const width of widths) {
        await m.page.setViewportSize({ width, height: 900 });
        await openDispatchDetail(m.page, t);
        await expect(staff.statusChip('FAILED_DELIVERY')).toBeVisible();
        await staff.open(staff.history);
        await expect(staff.history).toContainText('Synthetic: recipient not reachable');
        await expectTargets([staff.arrangeRetry, staff.recordReturn]);
        await expectNoOverflow(m.page, `the staff Failed detail at ${width} px`);
      }
    });

    const delivery = outcomeUi(dp.page);
    await dp.page.setViewportSize({ width: 375, height: 812 });
    await test.step('375 px /delivery: the To deliver card, the Retry card, 44 px targets, status as text, no overflow', async () => {
      const listed = await delivery.openFromAccount();
      expect(listed.items.map((item) => item.id).sort(), 'D1 lists P, Q and the retried R')
        .toEqual([p.orderId, q.orderId, r.orderId].sort());
      await expect(delivery.retryChip(r.trackingNumber), 'the Retry chip is text').toBeVisible();
      await expect(delivery.cardChip(r.trackingNumber).filter({ hasText: deliveryCopy.status.OUT_FOR_DELIVERY }),
        'the status chip is text').toBeVisible();
      await expect(delivery.previousAttempt(r.trackingNumber)).toBeVisible();
      await expectTargets([delivery.tab('OUT_FOR_DELIVERY'), delivery.tab('READY_FOR_DELIVERY'),
        delivery.deliveredButton(p.trackingNumber), delivery.failedButton(p.trackingNumber),
        delivery.deliveredButton(r.trackingNumber), delivery.failedButton(r.trackingNumber)]);
      await expectNoOverflow(dp.page, '/delivery with the To deliver and Retry cards');
    });

    await test.step('375 px keyboard Delivered: the dialog traps focus; Escape sends nothing; the outcome is announced', async () => {
      await tabTo(dp.page, delivery.deliveredButton(p.trackingNumber));
      expect(await outlineColour(delivery.deliveredButton(p.trackingNumber)), 'amber focus ring on Delivered').toBe(accent);
      await dp.page.keyboard.press('Enter');
      await expect(delivery.deliveredHeading).toBeVisible();
      await expect.poll(() => focusInside(delivery.deliveredDialog), 'focus moves into the dialog').toBe(true);
      await expect(delivery.deliveredFields, 'no cash field').toHaveCount(0);
      await expectFocusTrapped(dp.page, delivery.deliveredDialog);
      await dp.page.keyboard.press('Escape');
      await expect(delivery.deliveredDialog).toBeHidden();
      await expect(delivery.deliveredButton(p.trackingNumber), 'focus returns to Delivered').toBeFocused();
      await dp.page.keyboard.press('Enter');
      await tabTo(dp.page, delivery.confirmDelivered, 10);
      const answered = deliveredResponseWhere(dp.page);
      await dp.page.keyboard.press('Enter');
      expect((await answered).status(), 'the keyboard Delivered').toBe(200);
      await expect(delivery.markedDelivered, 'announced politely').toBeVisible();
      await expect(delivery.heading, 'focus on My deliveries').toBeFocused();
    });

    await test.step('375 px keyboard Couldn\'t deliver: labelled note, announced error, Escape returns focus; then the attempt', async () => {
      await tabTo(dp.page, delivery.failedButton(q.trackingNumber));
      await dp.page.keyboard.press('Enter');
      await expect(delivery.failedHeading).toBeVisible();
      await expect(delivery.note, 'the note is labelled "Short note for the team"').toBeVisible();
      await expectFocusTrapped(dp.page, delivery.failedDialog);
      await tabTo(dp.page, delivery.recordFailed, 10);
      await dp.page.keyboard.press('Enter');
      await expect(delivery.noteError, 'the error is shown').toBeVisible();
      await expect(delivery.note).toHaveAccessibleDescription(outcomeCopy.noteRequired);
      await dp.page.keyboard.press('Escape');
      await expect(delivery.failedDialog).toBeHidden();
      await expect(delivery.failedButton(q.trackingNumber), 'focus returns to Couldn\'t deliver').toBeFocused();
      await dp.page.keyboard.press('Enter');
      await tabTo(dp.page, delivery.note, 10);
      await dp.page.keyboard.type('Synthetic: nobody home');
      await tabTo(dp.page, delivery.recordFailed, 10);
      const answered = failedResponseWhere(dp.page);
      await dp.page.keyboard.press('Enter');
      expect((await answered).status(), 'the keyboard failed attempt').toBe(200);
      await expect(delivery.failedRecorded, 'announced politely').toBeVisible();
      await expect(delivery.heading, 'focus on My deliveries').toBeFocused();
    });

    await test.step('375 px: "Nothing to deliver." has no overflow; a failed list load shows the alert and Try again', async () => {
      const fresh = await deliveryPerson(api);
      const empty = await userContext(browser, fresh.user);
      try {
        await empty.page.setViewportSize({ width: 375, height: 812 });
        const ui = outcomeUi(empty.page);
        await ui.openFromAccount();
        await expect(ui.empty('OUT_FOR_DELIVERY')).toBeVisible();
        await expectNoOverflow(empty.page, 'the empty To deliver tab');
      } finally {
        await empty.context.close();
      }
      await settledGoto(dp.page, '/account');
      const release = await holdNext(dp.page, isDeliveryOrdersRequest);
      const requested = dp.page.waitForRequest((request) => isDeliveryOrdersRequest(new URL(request.url()),
        request.method()));
      await dp.page.getByRole('link', { name: deliveryCopy.accountLink, exact: true }).click();
      await requested;
      release(true);
      await expect(delivery.alert, 'the failure is an alert').toBeVisible();
      await expectTargets([delivery.tryAgain]);
      await expectNoOverflow(dp.page, 'the failure state');
      const listed = await delivery.load(() => delivery.tryAgain.click());
      expect(listed.items.map((item) => item.id), 'only R is left to deliver').toEqual([r.orderId]);
    });

    await test.step('the customer and guest trackers are labelled lists with aria-current, with no overflow at 375 px', async () => {
      await page.setViewportSize({ width: 375, height: 812 });
      await signInWithCart(page, k);
      await expectCustomerOrder(page, p, 'DELIVERED');
      await expect(trackerUi(page).labelled, 'the tracker is a labelled list').toBeVisible();
      await expectNoOverflow(page, 'the Delivered customer Order page');
      await expectCustomerOrder(page, q, 'FAILED_DELIVERY');
      await expect(trackerUi(page).current, 'the current step is announced by aria-current').toHaveCount(1);
      await expectNoOverflow(page, 'the Failed customer Order page');
      const gPage = await guest.newPage();
      await gPage.setViewportSize({ width: 375, height: 812 });
      await settledGoto(gPage, guestTrackingRoutes.formPage);
      await trackOrder(gPage, g.trackingNumber, gPlaced.password);
      await expectGuestView(gPage, 'OUT_FOR_DELIVERY');
      await expect(trackerUi(gPage).labelled).toBeVisible();
      await expectNoOverflow(gPage, 'the guest tracking page');
    });
  } finally {
    await changeRole(owner.session, d3Id, 'DELIVERY_PERSON', (await readUserRoles(owner.session, d3Id)).rolesVersion);
    await guest.close();
    await dp.context.close();
    await m.context.close();
  }
});
