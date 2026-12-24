import type { Locator, Page } from '@playwright/test';
import { formatDateTime, holdNext, recordPage } from './accountRecoverySupport';
import { ApiSession } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { accountCartApi, expectTargets, horizontalOverflow, loadWithAccountCart, signInWithCart, test } from './cartSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placementResponseWhere, ready,
  syntheticRecipient,
} from './checkoutSupport';
import { outcomeUi, outOrder } from './deliveryOutcomeSupport';
import {
  assignmentResponseWhere, assignmentRows, cashPattern, changeDeliveryPersonInPage, confirmOrder, countDispatchCommands,
  deliveryCopy, deliveryItems, deliveryPerson, deliveryUi, dispatchApi, dispatchCopy, dispatchedRevision, dispatchRoutes,
  dispatchUi, expectDeliveryItemResponse, isDeliveryApiRequest, isDeliveryOrdersRequest, markReadyInPage,
  openDispatchDetail, pickupResponseWhere, pickUpInPage, readyOrder, readyResponseWhere, settledGoto, userContext,
} from './dispatchSupport';
import { guestOrderRoutes, guestOrdersUi } from './guestOrdersSupport';
import { guestTrackingRoutes, trackingUi, trackOrder } from './guestTrackingSupport';
import {
  approveInPage, expectReviewBlock, flaggedOrder, guestReviewOrder, historyLine, moneyFingerprint, plainOrder,
  reviewRows, reviewUi, seedReviewProducts, setContentsRevision,
} from './manualReviewSupport';
import {
  accountOrdersLink, detailResponseWhere, detailUi, expectDetailResponse, expectHistoryResponse, expectSame, historyUi,
  holdsAny, openOrdersFromAccount, orderHistoryCopy, orderHistoryRoutes,
} from './orderHistorySupport';
import { accentColour } from './profileSupport';
import {
  confirmInPage, expectStaffDetailResponse, expectStaffError, findInQueue, orderEventCounts, orderVersion, queueHit,
  queueUi, staffDetailResponseWhere, staffOrderRoutes, staffOrdersCopy, statusEvents, storedOrderOf,
  type StaffOrderDetail,
} from './staffOrdersSupport';
import { registerThroughApi, signIn } from './support';
import { frontendUrl } from './testApi';

/**
 * Dispatch (Mark ready, the delivery person, pickup on `/delivery`) against the real jar, PostgreSQL and the built Next
 * server. Staff queues are global, so each case names its Orders by Tracking Number; each DeliveryPerson is fresh, so
 * its list is asserted exactly. No Tracking Number, Order id, password or recipient is written to a title or message.
 * No bare `page.reload()` or `page.goto()`: `deliveryUi`, `queueUi`, `openDispatchDetail` and `settledGoto` wait for the
 * network first.
 */

/** Whether `first` appears before `second` in `text` (both present). */
function inOrder(text: string, first: string, second: string): boolean {
  const at = text.indexOf(first);
  return at >= 0 && text.indexOf(second, at + first.length) > at;
}

/** Reloads the guest tracking view once the network is idle and returns the `GET current` status. */
async function reloadTracking(page: Page): Promise<number> {
  await page.waitForLoadState('networkidle');
  const read = page.waitForResponse((response) => response.status() !== 401
    && new URL(response.url()).pathname === guestTrackingRoutes.current);
  await page.reload();
  return (await read).status();
}

test('E2E-40-01 staff mark an Order ready with a delivery person, that person picks it up, and Customer, guest and staff see it', {
  tag: ['@t40', '@t40-T5', '@t40-T7', '@smoke', '@cross-25-40', '@cross-30-40', '@cross-33-40', '@cross-34-40',
    '@cross-44-40'],
}, async ({ page, browser, actors, api, playwright }) => {
  test.setTimeout(420_000);
  const admin = await actors('admin');
  const products = await seedReviewProducts(admin, 'Dispatch journey');
  const k = await registerThroughApi(api);
  await accountCartApi(api, k).seed([{ productId: products.plain.id, quantity: 2 }]);
  const d1 = await deliveryPerson(api);
  const d2 = await deliveryPerson(api);
  const kRecorded = recordPage(page);

  let trackingNumber = '';
  await test.step('K checks out a plain product in the browser', async () => {
    const ui = checkoutUi(page);
    await signInWithCart(page, k);
    await loadWithAccountCart(page, () => settledGoto(page, checkoutPath));
    await ready(ui, { account: true });
    await fillRecipient(ui, syntheticRecipient());
    const answered = placementResponseWhere(page);
    await ui.placeOrder.click();
    trackingNumber = (await expectPlacementResponse(await answered, { status: 201, guest: false })).order.trackingNumber;
    await expect(ui.placedHeading).toBeVisible();
  });
  const p = { trackingNumber, orderId: orderIdOf(trackingNumber) };
  const money = moneyFingerprint(trackingNumber);

  const m = await staffContext(browser, 'moderator');
  const mRecorded = recordPage(m.page);
  const mSession = await ApiSession.signIn(m.user);
  const g = await guestReviewOrder(playwright, 'plain', products);
  const gReady = await readyOrder(mSession, g, d1);
  const guest = await browser.newContext({ baseURL: frontendUrl });
  const dp = await userContext(browser, d1.user);
  const dRecorded = recordPage(dp.page);
  try {
    const staff = dispatchUi(m.page);
    await test.step('M confirms P, marks it ready for D1 and sees the notice, chip, card and History', async () => {
      await openDispatchDetail(m.page, p);
      await expectStaffDetailResponse(await confirmInPage(m.page), storedOrderOf(trackingNumber),
        { id: p.orderId, version: orderVersion(trackingNumber) });
      await expect(staff.markReady, 'Mark ready for delivery is offered on a Confirmed Order').toBeVisible();
      await expect(staff.notAssigned).toBeVisible();
      const marked = await expectStaffDetailResponse(await markReadyInPage(m.page, d1.user.username),
        storedOrderOf(trackingNumber), { id: p.orderId, version: orderVersion(trackingNumber) });
      expect(marked.status, 'Ready for delivery').toBe('READY_FOR_DELIVERY');
      await expect(staff.readyNotice).toBeVisible();
      await expect(staff.readyDialog).toBeHidden();
      await expect(staff.statusChip('READY_FOR_DELIVERY')).toBeVisible();
      await expect(staff.assignee(d1.user.username)).toBeVisible();
      const reloaded = await openDispatchDetail(m.page, p);
      expect(reloaded.deliveryPerson?.username === d1.user.username, 'the reload keeps D1').toBe(true);
      await staff.open(staff.history);
      const readyAt = reloaded.history.find((entry) => entry.status === 'READY_FOR_DELIVERY')!.at;
      await expect(staff.history)
        .toContainText(dispatchCopy.readyEntry(formatDateTime(readyAt), m.user.username, d1.user.username));
    });

    await test.step('P is listed under the Ready tab', async () => {
      const queue = queueUi(m.page);
      await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
      await queue.selectTab('READY_FOR_DELIVERY');
      await expect(queue.caption).toHaveText(staffOrdersCopy.caption.READY_FOR_DELIVERY);
      const hit = await queueHit(mSession, trackingNumber, 'READY_FOR_DELIVERY');
      const shown = await queue.showRow(trackingNumber, 'READY_FOR_DELIVERY');
      expect(shown.pageIndex, 'on the page the API reports').toBe(hit.pageIndex);
      await expect(queue.statusCell(trackingNumber)).toHaveText(staffOrdersCopy.status.READY_FOR_DELIVERY);
    });

    const gPage = await guest.newPage();
    const guestList = guestOrdersUi(m.page);
    await test.step('the guest and the staff guest-order list see G as Ready for delivery', async () => {
      await settledGoto(gPage, guestTrackingRoutes.formPage);
      const answer = await trackOrder(gPage, g.trackingNumber, g.password);
      expect(answer.current?.status(), 'the tracked Order is read').toBe(200);
      await expect(trackingUi(gPage).chip).toHaveText(orderHistoryCopy.statusReady);
      await guestList.load(() => settledGoto(m.page, guestOrderRoutes.page));
      await guestList.filterBy({ trackingNumber: g.trackingNumber });
      await expect(guestList.statusCell(g.trackingNumber)).toHaveText(staffOrdersCopy.status.READY_FOR_DELIVERY);
      expect(holdsAny(await trackingUi(gPage).main.innerText(), [d1.user.username]), 'no delivery person for the guest')
        .toBe(false);
    });

    const delivery = deliveryUi(dp.page);
    await test.step('D1 follows My deliveries and sees P and G with only delivery data', async () => {
      await delivery.openFromAccount();
      const listed = await delivery.selectTab('READY_FOR_DELIVERY');
      expect(listed.items.map((item) => item.trackingNumber).sort(), 'exactly P and G')
        .toEqual([trackingNumber, g.trackingNumber].sort());
      const stored = storedOrderOf(trackingNumber);
      await expect(delivery.cardChip(trackingNumber)).toHaveText(deliveryCopy.status.READY_FOR_DELIVERY);
      await expect(delivery.card(trackingNumber)).toContainText(stored.recipientName);
      await expect(delivery.telLink(trackingNumber)).toHaveAttribute('href', `tel:${stored.mobile}`);
      await expect(delivery.card(trackingNumber)).toContainText(stored.addressLine);
      await expect(delivery.card(trackingNumber)).toContainText(stored.city);
      await expect(delivery.productsSummary(trackingNumber)).toHaveText(deliveryCopy.products);
      await expect(delivery.card(trackingNumber)).toContainText(cashPattern(stored.originalTotal));
      await expect(delivery.pickedUp(trackingNumber)).toBeVisible();
      await expect(dp.page.getByRole('link', { name: /orders|products|cart|staff|catalog/i }),
        'no store, catalog or staff navigation').toHaveCount(0);
    });

    await test.step('D1 picks P up: "Picked up.", and after reload P is under To deliver', async () => {
      await expectDeliveryItemResponse(await pickUpInPage(dp.page, trackingNumber),
        { id: p.orderId, status: 'OUT_FOR_DELIVERY', pickupAllowed: false });
      await expect(delivery.done).toBeVisible();
      await expect(delivery.heading).toBeFocused();
      const out = await delivery.reload();
      expect(out.items.map((item) => item.trackingNumber), 'P is to deliver').toEqual([trackingNumber]);
      await expect(delivery.cardChip(trackingNumber)).toHaveText(deliveryCopy.status.OUT_FOR_DELIVERY);
      await expect(delivery.pickedUp(trackingNumber)).toHaveCount(0);
    });

    await test.step('after D1 picks G up through the API, the guest and the staff list show Out for delivery', async () => {
      await expectDeliveryItemResponse(await dispatchApi(d1.session).pickup(g.orderId, gReady.version),
        { id: g.orderId, status: 'OUT_FOR_DELIVERY' });
      expect(await reloadTracking(gPage), 'the guest view reloads').toBe(200);
      await expect(trackingUi(gPage).chip).toHaveText(orderHistoryCopy.statusOut);
      await guestList.load(() => settledGoto(m.page, guestOrderRoutes.page));
      await guestList.filterBy({ trackingNumber: g.trackingNumber });
      await expect(guestList.statusCell(g.trackingNumber)).toHaveText(staffOrdersCopy.status.OUT_FOR_DELIVERY);
    });

    await test.step('K sees P Out for delivery with no delivery-person data', async () => {
      await settledGoto(page, '/account');
      const listed = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
      const item = listed.items.find((entry) => entry.trackingNumber === trackingNumber);
      expect(item?.status, 'listed Out for delivery').toBe('OUT_FOR_DELIVERY');
      await expect(historyUi(page).row(trackingNumber)).toContainText(orderHistoryCopy.statusOut);
      const answered = detailResponseWhere(page);
      await settledGoto(page, orderHistoryRoutes.detailPage(p.orderId));
      await expectDetailResponse(await answered, storedOrderOf(trackingNumber), { id: p.orderId, placedAt: item!.placedAt });
      await expect(detailUi(page).chip).toHaveText(orderHistoryCopy.statusOut);
      expect(holdsAny(await detailUi(page).main.innerText(), [d1.user.username]), 'no delivery person').toBe(false);
      await kRecorded.settled();
      expect([...kRecorded.calls.map((call) => call.text), ...kRecorded.urls, ...kRecorded.console]
        .some((entry) => entry.includes(d1.user.username)), 'K\'s page never holds D1\'s username').toBe(false);
    });

    await test.step('M reloads P: History adds Out for delivery by D1', async () => {
      const reloaded = await openDispatchDetail(m.page, p);
      await staff.open(staff.history);
      const outAt = reloaded.history.find((entry) => entry.status === 'OUT_FOR_DELIVERY')!.at;
      await expect(staff.history).toContainText(dispatchCopy.outEntry(formatDateTime(outAt), d1.user.username));
      await expect(staff.statusChip('OUT_FOR_DELIVERY')).toBeVisible();
      await expect(staff.change, 'no change control after dispatch').toHaveCount(0);
      await mRecorded.settled();
      await dRecorded.settled();
      expect(dRecorded.calls.filter((call) => call.method === 'POST' && call.status !== 401
        && call.path.startsWith('/api/delivery/')).map((call) => [call.path, call.status]),
      'D1\'s page sent one delivery command, a pickup answered 200')
        .toEqual([[dispatchRoutes.pickup(p.orderId), 200]]);
    });

    await test.step('another delivery person\'s pickup of P is 404', async () => {
      await expectStaffError(await dispatchApi(d2.session).pickup(p.orderId, orderVersion(trackingNumber)), 404,
        'NOT_FOUND');
    });

    await test.step('database: status rows by M and D1, revision 1 dispatched, one notice, money unchanged', async () => {
      expect(statusEvents(trackingNumber).map((event) => [event.toStatus, event.actor]), 'status rows')
        .toEqual([['CONFIRMED', m.user.username], ['READY_FOR_DELIVERY', m.user.username],
          ['OUT_FOR_DELIVERY', d1.user.username]]);
      expect(dispatchedRevision(trackingNumber), 'dispatched revision 1').toBe(1);
      expect(orderEventCounts(trackingNumber).ORDER_OUT_FOR_DELIVERY, 'one pickup notice').toBe(1);
      expectSame(moneyFingerprint(trackingNumber), money, 'accepted lines and totals unchanged');
    });
  } finally {
    await dp.context.close();
    await guest.close();
    await m.context.close();
  }
});

test('E2E-40-02 an unapproved Order cannot be picked up, and new contents need a new approval', {
  tag: ['@chrome-only', '@t40', '@t40-T5', '@t40-T6', '@regression', '@cross-37-40'],
}, async ({ browser, actors, api }) => {
  test.setTimeout(360_000);
  const admin = await actors('admin');
  const products = await seedReviewProducts(admin, 'Dispatch gate');
  const k = await registerThroughApi(api);
  const d1 = await deliveryPerson(api);
  const m = await staffContext(browser, 'moderator');
  const mSession = await ApiSession.signIn(m.user);
  const f = await readyOrder(mSession, await flaggedOrder(api, k, products), d1);
  expect(storedOrderOf(f.trackingNumber).lines.every((line) => line.requireValidation), 'positive control: flagged')
    .toBe(true);
  const dp = await userContext(browser, d1.user);
  try {
    const delivery = deliveryUi(dp.page);
    const review = reviewUi(m.page);
    const queue = queueUi(m.page);
    let first!: StaffOrderDetail;

    await test.step('E2E-40-02: the delivery card shows no review state or reason while the review is pending, also after a reload', async () => {
      for (const load of [() => delivery.openFromAccount(), () => delivery.reload()]) {
        await load();
        const listed = await delivery.selectTab('READY_FOR_DELIVERY');
        expect(listed.items.find((item) => item.id === f.orderId)?.pickupAllowed, 'pickup not allowed').toBe(false);
        await expect(delivery.notReady(f.trackingNumber)).toBeVisible();
        await expect(delivery.pickedUp(f.trackingNumber)).toHaveCount(0);
        const text = await delivery.card(f.trackingNumber).innerText();
        expect(/review|approv|pending|reason/i.test(text), 'no review state or reason').toBe(false);
      }
      expect(statusEvents(f.trackingNumber).map((event) => event.toStatus), 'no pickup row')
        .toEqual(['CONFIRMED', 'READY_FOR_DELIVERY']);
    });

    await test.step('M approves F in the Review tab at revision 1; D1 reloads and sees Picked up', async () => {
      await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
      await queue.showRow(f.trackingNumber, 'REVIEW');
      const answered = staffDetailResponseWhere(m.page);
      await queue.rowLink(f.trackingNumber).click();
      await answered;
      first = await expectStaffDetailResponse(await approveInPage(m.page), storedOrderOf(f.trackingNumber),
        { id: f.orderId, review: 'APPROVED', version: orderVersion(f.trackingNumber) });
      expectReviewBlock(first, { review: 'APPROVED', decisions: [{ decision: 'APPROVED', contentsRevision: 1 }] });
      await delivery.reload();
      await delivery.selectTab('READY_FOR_DELIVERY');
      await expect(delivery.pickedUp(f.trackingNumber)).toBeVisible();
    });

    await test.step('the contents move to revision 2: F is not ready for pickup again and nothing was dispatched', async () => {
      expect(setContentsRevision(f.trackingNumber, 2), 'the seed bumps the version').toBe(first.version + 1);
      await delivery.reload();
      await delivery.selectTab('READY_FOR_DELIVERY');
      await expect(delivery.notReady(f.trackingNumber)).toBeVisible();
      await expect(delivery.pickedUp(f.trackingNumber)).toHaveCount(0);
      expect(statusEvents(f.trackingNumber).map((event) => event.toStatus), 'no pickup row')
        .toEqual(['CONFIRMED', 'READY_FOR_DELIVERY']);
      expect(orderEventCounts(f.trackingNumber).ORDER_OUT_FOR_DELIVERY, 'no pickup notice').toBeUndefined();
      expect(dispatchedRevision(f.trackingNumber), 'not dispatched').toBeNull();
    });

    await test.step('E2E-40-15: the first approval stays in History with its PENDING chip, and F leaves Review after the second approval', async () => {
      const pending = await openDispatchDetail(m.page, f, { review: 'PENDING' });
      expectReviewBlock(pending, { review: 'PENDING', decisions: [{ decision: 'APPROVED', contentsRevision: 1 }] });
      await expect(review.reviewChip('PENDING')).toBeVisible();
      await expect(review.cardHeading).toBeVisible();
      await expect(review.approve, 'the button still reads Approve').toHaveCount(1);
      await review.open(review.history);
      await expect(review.history)
        .toContainText(historyLine('APPROVED', formatDateTime(first.reviews[0].at), m.user.username));
      expect((await queueHit(mSession, f.trackingNumber, 'REVIEW')).item.review, 'F is in the Review queue')
        .toBe('PENDING');
      await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
      await queue.showRow(f.trackingNumber, 'REVIEW');
      await openDispatchDetail(m.page, f, { review: 'PENDING' });
      const second = await expectStaffDetailResponse(await approveInPage(m.page), storedOrderOf(f.trackingNumber),
        { id: f.orderId, review: 'APPROVED', version: orderVersion(f.trackingNumber) });
      expectReviewBlock(second, { review: 'APPROVED', decisions: [
        { decision: 'APPROVED', contentsRevision: 1 }, { decision: 'APPROVED', contentsRevision: 2 },
      ] });
      expect(reviewRows(f.trackingNumber).map((row) => row.contentsRevision), 'approvals at revisions 1 and 2')
        .toEqual([1, 2]);
      expect(await findInQueue(mSession, f.trackingNumber, 'REVIEW'), 'F left the Review queue').toBeNull();
    });

    await test.step('D1 reloads and picks F up once', async () => {
      await delivery.reload();
      await delivery.selectTab('READY_FOR_DELIVERY');
      await expect(delivery.pickedUp(f.trackingNumber)).toBeVisible();
      await expectDeliveryItemResponse(await pickUpInPage(dp.page, f.trackingNumber),
        { id: f.orderId, status: 'OUT_FOR_DELIVERY' });
      await expect(delivery.done).toBeVisible();
      expect(statusEvents(f.trackingNumber).filter((event) => event.toStatus === 'OUT_FOR_DELIVERY'), 'one pickup')
        .toHaveLength(1);
      expect(orderEventCounts(f.trackingNumber).ORDER_OUT_FOR_DELIVERY, 'one pickup notice').toBe(1);
    });

    await test.step('E2E-37-16: the dispatched revision equals the approved revision, 2', async () => {
      const detail = await openDispatchDetail(m.page, f, { review: 'APPROVED' });
      await review.open(review.history);
      const approved = historyLine('APPROVED', formatDateTime(detail.reviews[1].at), m.user.username);
      const out = dispatchCopy.outEntry(formatDateTime(detail.history.at(-1)!.at), d1.user.username);
      expect(inOrder(await review.history.innerText(), approved, out), 'Approved before Out for delivery').toBe(true);
      expect(detail.reviews[1].contentsRevision, 'the approved revision').toBe(2);
      expect(dispatchedRevision(f.trackingNumber), 'the approved revision was dispatched').toBe(2);
    });
  } finally {
    await mSession.dispose();
    await dp.context.close();
    await m.context.close();
  }
});

test('E2E-40-03 only the assignee sees a delivery, and delivery people stay out of the staff pages', {
  tag: ['@chrome-only', '@t40', '@t40-T5', '@security', '@cross-08-40', '@cross-03-40', '@cross-08-41',
    '@cross-40-41'],
}, async ({ page, browser, actors, api }) => {
  test.setTimeout(360_000);
  const admin = await actors('admin');
  const products = await seedReviewProducts(admin, 'Dispatch actors');
  const k = await registerThroughApi(api);
  const d1 = await deliveryPerson(api);
  const d2 = await deliveryPerson(api);
  const m = await staffContext(browser, 'moderator');
  const mSession = await ApiSession.signIn(m.user);
  const p = await readyOrder(mSession, await plainOrder(api, k, products), d1);
  const d2Page = await userContext(browser, d2.user);
  const d1Page = await userContext(browser, d1.user);
  const anonymous = await browser.newContext({ baseURL: frontendUrl });
  try {
    await test.step('D2 sees "Nothing to deliver." and "Nothing to pick up." and no P', async () => {
      const d2Delivery = deliveryUi(d2Page.page);
      const listed = await d2Delivery.openFromAccount();
      expect(listed.items, 'D2 has nothing to deliver').toEqual([]);
      await expect(d2Delivery.empty('OUT_FOR_DELIVERY')).toBeVisible();
      expect((await d2Delivery.selectTab('READY_FOR_DELIVERY')).items, 'D2 has nothing to pick up').toEqual([]);
      await expect(d2Delivery.empty('READY_FOR_DELIVERY')).toBeVisible();
    });

    await test.step('M opens /delivery directly: no link in the staff shell, an empty list', async () => {
      await expect(m.page.getByRole('link', { name: deliveryCopy.accountLink, exact: true })).toHaveCount(0);
      const mDelivery = deliveryUi(m.page);
      expect((await mDelivery.open()).items, 'the Moderator has nothing to deliver').toEqual([]);
      await expect(mDelivery.empty('OUT_FOR_DELIVERY')).toBeVisible();
      expect((await mDelivery.selectTab('READY_FOR_DELIVERY')).items, 'the Moderator has nothing to pick up').toEqual([]);
      await expect(mDelivery.empty('READY_FOR_DELIVERY')).toBeVisible();
    });

    await test.step('K is sent to /account without a delivery request', async () => {
      const calls: string[] = [];
      page.on('request', (request) => {
        if (isDeliveryApiRequest(new URL(request.url()), request.method())) calls.push(request.method());
      });
      await signIn(page, k.username, k.password);
      await expect(page).toHaveURL('/account');
      await expect(accountOrdersLink(page), 'the account summary rendered').toBeVisible();
      await expect(page.getByRole('link', { name: deliveryCopy.accountLink, exact: true }), 'no My deliveries link')
        .toHaveCount(0);
      await settledGoto(page, dispatchRoutes.deliveryPage);
      await expect(page).toHaveURL('/account');
      expect(calls, 'no delivery API request').toEqual([]);
    });

    await test.step('a signed-out visitor goes to sign-in', async () => {
      const visitor = await anonymous.newPage();
      await settledGoto(visitor, dispatchRoutes.deliveryPage);
      await expect(visitor).toHaveURL(/\/sign-in(?:\?|$)/);
    });

    await test.step('D1 is sent from staff pages to /account, and sees P (positive control)', async () => {
      for (const path of [staffOrderRoutes.queuePage, '/staff/products']) {
        await settledGoto(d1Page.page, path);
        await expect(d1Page.page, 'sent to the account page').toHaveURL('/account');
      }
      const d1Delivery = deliveryUi(d1Page.page);
      await d1Delivery.openFromAccount();
      const listed = await d1Delivery.selectTab('READY_FOR_DELIVERY');
      expect(listed.items.map((item) => item.id), 'D1 sees exactly P').toEqual([p.orderId]);
    });

    await outOrder(mSession, p, d1, { alreadyReady: true });
    await test.step('once P is out for delivery, D2 and M still see no Order and no outcome button', async () => {
      for (const { delivery, who } of [{ delivery: outcomeUi(d2Page.page), who: 'D2' },
        { delivery: outcomeUi(m.page), who: 'the Moderator' }]) {
        expect((await delivery.reload()).items, `${who} has nothing to deliver`).toEqual([]);
        await expect(delivery.empty('OUT_FOR_DELIVERY')).toBeVisible();
        await expect(delivery.deliveredButton(p.trackingNumber)).toHaveCount(0);
        await expect(delivery.failedButton(p.trackingNumber)).toHaveCount(0);
        expect((await delivery.selectTab('READY_FOR_DELIVERY')).items, `${who} has nothing to pick up`).toEqual([]);
        await expect(delivery.empty('READY_FOR_DELIVERY')).toBeVisible();
      }
    });

    await test.step('positive control: D1 sees P with Delivered', async () => {
      const delivery = outcomeUi(d1Page.page);
      const listed = await delivery.reload();
      expect(listed.items.map((item) => item.id), 'D1 sees exactly P').toEqual([p.orderId]);
      await expect(delivery.deliveredButton(p.trackingNumber)).toBeVisible();
      expect(statusEvents(p.trackingNumber).map((event) => event.toStatus), 'nothing was recorded by the others')
        .toEqual(['CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY']);
    });
  } finally {
    await mSession.dispose();
    await anonymous.close();
    await d1Page.context.close();
    await d2Page.context.close();
    await m.context.close();
  }
});

test('E2E-40-11 the old assignee presses Picked up on a page opened before the reassignment', {
  tag: ['@chrome-only', '@t40', '@t40-T6', '@regression'],
}, async ({ browser, actors, api }) => {
  test.setTimeout(360_000);
  const admin = await actors('admin');
  const products = await seedReviewProducts(admin, 'Dispatch reassign');
  const k = await registerThroughApi(api);
  const d1 = await deliveryPerson(api);
  const d2 = await deliveryPerson(api);
  const m = await staffContext(browser, 'moderator');
  const mSession = await ApiSession.signIn(m.user);
  const p = await readyOrder(mSession, await plainOrder(api, k, products), d1);
  const dp = await userContext(browser, d1.user);
  try {
    const delivery = deliveryUi(dp.page);
    await test.step('D1 opens My deliveries with P', async () => {
      await delivery.openFromAccount();
      const listed = await delivery.selectTab('READY_FOR_DELIVERY');
      expect(listed.items.map((item) => item.id), 'exactly P').toEqual([p.orderId]);
    });

    await test.step('M changes the delivery person to D2', async () => {
      await openDispatchDetail(m.page, p);
      const changed = await expectStaffDetailResponse(await changeDeliveryPersonInPage(m.page, d2.user.username),
        storedOrderOf(p.trackingNumber), { id: p.orderId, version: orderVersion(p.trackingNumber) });
      expect(changed.deliveryPerson?.username === d2.user.username, 'assigned to D2').toBe(true);
      expect(changed.status, 'still Ready').toBe('READY_FOR_DELIVERY');
      await expect(dispatchUi(m.page).changedNotice).toBeVisible();
    });

    await test.step('D1 presses Picked up on the stale page: 404, "no longer assigned", the card goes', async () => {
      const answer = await pickUpInPage(dp.page, p.trackingNumber);
      expect(answer.status(), 'not visible to D1').toBe(404);
      await expect(delivery.notAssigned).toBeVisible();
      await expect(delivery.card(p.trackingNumber)).toHaveCount(0);
      await expect(delivery.heading).toBeFocused();
    });

    await test.step('D2 picks P up; History shows the change and one pickup', async () => {
      const item = (await deliveryItems(d2.session, 'READY_FOR_DELIVERY')).find((entry) => entry.id === p.orderId);
      expect(item, 'D2 sees P').toBeDefined();
      await expectDeliveryItemResponse(await dispatchApi(d2.session).pickup(p.orderId, item!.version),
        { id: p.orderId, status: 'OUT_FOR_DELIVERY' });
      const detail = await openDispatchDetail(m.page, p);
      const ui = dispatchUi(m.page);
      await ui.open(ui.history);
      await expect(ui.history).toContainText(dispatchCopy.changedEntry(d2.user.username,
        formatDateTime(detail.assignments[1].at), m.user.username));
      expect(statusEvents(p.trackingNumber).filter((event) => event.toStatus === 'OUT_FOR_DELIVERY')
        .map((event) => event.actor), 'one pickup, by D2').toEqual([d2.user.username]);
      expect(assignmentRows(p.trackingNumber).map((row) => row.deliveryPerson), 'two assignment rows')
        .toEqual([d1.user.username, d2.user.username]);
    });
  } finally {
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

test('E2E-40-21 Mark ready, the assignee card and My deliveries by keyboard at 375 px, laid out at 375 and 1280 px', {
  tag: ['@t40', '@t40-T7', '@a11y', '@compat'],
}, async ({ page, browser, actors, api, playwright }) => {
  test.setTimeout(420_000);
  const admin = await actors('admin');
  const products = await seedReviewProducts(admin, 'Dispatch access');
  const k = await registerThroughApi(api);
  const d1 = await deliveryPerson(api);
  const d2 = await deliveryPerson(api);
  const m = await staffContext(browser, 'moderator');
  const mSession = await ApiSession.signIn(m.user);
  const p = await plainOrder(api, k, products);
  await confirmOrder(mSession, p);
  const q = await readyOrder(mSession, await plainOrder(api, k, products), d1);
  const f = await readyOrder(mSession, await flaggedOrder(api, k, products), d1);
  const g = await guestReviewOrder(playwright, 'plain', products);
  await readyOrder(mSession, g, d2);
  const staff = dispatchUi(m.page);
  const staffCommands = countDispatchCommands(m.page);
  await m.page.setViewportSize({ width: 375, height: 812 });
  const accent = await accentColour(m.page);
  const dp = await userContext(browser, d1.user);
  const guest = await browser.newContext({ baseURL: frontendUrl });
  try {
    await test.step('375 px keyboard: Mark ready traps focus, labels the select; Escape returns focus and sends nothing', async () => {
      await openDispatchDetail(m.page, p);
      await tabTo(m.page, staff.markReady);
      expect(await outlineColour(staff.markReady), 'amber focus ring on Mark ready for delivery').toBe(accent);
      await m.page.keyboard.press('Enter');
      await expect(staff.readyHeading).toBeVisible();
      await expect.poll(() => focusInside(staff.readyDialog), 'focus moves into the dialog').toBe(true);
      await expect(staff.readyPicker, 'the select is labelled "Delivery person"').toHaveCount(1);
      await expectFocusTrapped(m.page, staff.readyDialog);
      await m.page.keyboard.press('Escape');
      await expect(staff.readyDialog).toBeHidden();
      await expect(staff.markReady, 'focus returns to Mark ready for delivery').toBeFocused();
      expect(staffCommands.all(), 'Escape sends nothing').toBe(0);
    });

    await test.step('375 px keyboard: choose D1 and Mark ready; the outcome is announced; status is text', async () => {
      await m.page.keyboard.press('Enter');
      await expect(staff.readyHeading).toBeVisible();
      await tabTo(m.page, staff.readyPicker, 10);
      await staff.readyPicker.selectOption({ label: d1.user.username });
      await tabTo(m.page, staff.dialogMarkReady, 10);
      expect(await outlineColour(staff.dialogMarkReady), 'amber focus ring on the dialog\'s Mark ready').toBe(accent);
      const answered = readyResponseWhere(m.page);
      await m.page.keyboard.press('Enter');
      expect((await answered).status(), 'the keyboard Mark ready').toBe(200);
      await expect(staff.readyNotice, 'announced in a polite status region').toBeVisible();
      await expect(staff.statusChip('READY_FOR_DELIVERY')).toHaveText(staffOrdersCopy.status.READY_FOR_DELIVERY);
    });

    await test.step('375 px keyboard: Change delivery person to D2; Escape first sends nothing', async () => {
      await tabTo(m.page, staff.change);
      await m.page.keyboard.press('Enter');
      await expect(staff.changeDialog).toBeVisible();
      await expect(staff.changePicker, 'the select is labelled').toHaveCount(1);
      await expectFocusTrapped(m.page, staff.changeDialog);
      await m.page.keyboard.press('Escape');
      await expect(staff.changeDialog).toBeHidden();
      await expect(staff.change, 'focus returns to Change delivery person').toBeFocused();
      expect(staffCommands.sent('assignment'), 'Escape sends nothing').toBe(0);
      await m.page.keyboard.press('Enter');
      await tabTo(m.page, staff.changePicker, 10);
      await staff.changePicker.selectOption({ label: d2.user.username });
      await tabTo(m.page, staff.changeSubmit, 10);
      const answered = assignmentResponseWhere(m.page);
      await m.page.keyboard.press('Enter');
      expect((await answered).status(), 'the keyboard change').toBe(200);
      await expect(staff.changedNotice).toBeVisible();
      await expect(staff.assignee(d2.user.username)).toBeVisible();
    });

    await test.step('the staff Delivery person card: 44 px targets and no overflow at 375 and 1280 px', async () => {
      for (const width of widths) {
        await m.page.setViewportSize({ width, height: 900 });
        await openDispatchDetail(m.page, q);
        await expect(staff.card).toBeVisible();
        await expectTargets([staff.change]);
        await expectNoOverflow(m.page, `the staff detail at ${width} px`);
      }
    });

    const delivery = deliveryUi(dp.page);
    await dp.page.setViewportSize({ width: 375, height: 812 });
    await test.step('375 px /delivery: tabs, cards, the not-ready card, 44 px targets, no overflow', async () => {
      await delivery.openFromAccount();
      await expect(delivery.tab('OUT_FOR_DELIVERY'), 'To deliver is the default tab').toHaveAttribute('aria-pressed', 'true');
      await delivery.selectTab('READY_FOR_DELIVERY');
      await expect(delivery.tab('READY_FOR_DELIVERY')).toHaveAttribute('aria-pressed', 'true');
      await expect(delivery.notReady(f.trackingNumber), 'the not-ready card').toBeVisible();
      await expect(delivery.cardChip(q.trackingNumber), 'status as text')
        .toHaveText(deliveryCopy.status.READY_FOR_DELIVERY);
      await expectTargets([delivery.tab('READY_FOR_DELIVERY'), delivery.tab('OUT_FOR_DELIVERY'),
        delivery.pickedUp(q.trackingNumber), delivery.telLink(q.trackingNumber),
        delivery.productsSummary(q.trackingNumber)]);
      await expectNoOverflow(dp.page, '/delivery with the not-ready card');
      // Only the username gives way in the narrow header; whatever its length, the language button keeps its padding.
      const beside = await dp.page.locator('header.delivery-top button:has(span[lang])').evaluate((button) => {
        const [box, text] = [button.getBoundingClientRect(), button.querySelector('span')!.getBoundingClientRect()];
        const style = getComputedStyle(button);
        return Math.min(text.left - box.left - parseFloat(style.paddingLeft), box.right - text.right - parseFloat(style.paddingRight));
      });
      expect(beside, 'the language button is not squeezed below its text and padding').toBeGreaterThanOrEqual(-1.5);
    });

    await test.step('375 px keyboard pickup: the card disclosure, the dialog, Escape, then Picked up; focus on the heading', async () => {
      await tabTo(dp.page, delivery.productsSummary(q.trackingNumber));
      await dp.page.keyboard.press('Enter');
      await expect(delivery.products(q.trackingNumber)).toHaveAttribute('open', '');
      await tabTo(dp.page, delivery.pickedUp(q.trackingNumber));
      expect(await outlineColour(delivery.pickedUp(q.trackingNumber)), 'amber focus ring on Picked up').toBe(accent);
      await dp.page.keyboard.press('Enter');
      await expect(delivery.dialogHeading).toBeVisible();
      await expectFocusTrapped(dp.page, delivery.dialog);
      await dp.page.keyboard.press('Escape');
      await expect(delivery.dialog).toBeHidden();
      await expect(delivery.pickedUp(q.trackingNumber), 'focus returns to Picked up').toBeFocused();
      await dp.page.keyboard.press('Enter');
      await tabTo(dp.page, delivery.dialogPickedUp, 10);
      const answered = pickupResponseWhere(dp.page);
      await dp.page.keyboard.press('Enter');
      expect((await answered).status(), 'the keyboard pickup').toBe(200);
      await expect(delivery.done, 'announced politely').toBeVisible();
      await expect(delivery.heading, 'focus on My deliveries').toBeFocused();
    });

    await test.step('375 px: "Nothing to deliver." / "Nothing to pick up." have no overflow', async () => {
      const fresh = await deliveryPerson(api);
      const empty = await userContext(browser, fresh.user);
      try {
        await empty.page.setViewportSize({ width: 375, height: 812 });
        const ui = deliveryUi(empty.page);
        await ui.openFromAccount();
        await expect(ui.empty('OUT_FOR_DELIVERY')).toBeVisible();
        await expectNoOverflow(empty.page, 'the empty To deliver tab');
        await ui.selectTab('READY_FOR_DELIVERY');
        await expect(ui.empty('READY_FOR_DELIVERY')).toBeVisible();
        await expectNoOverflow(empty.page, 'the empty Ready tab');
      } finally {
        await empty.context.close();
      }
    });

    await test.step('375 px: a failed list load shows the alert and Try again, which reloads only the list', async () => {
      await settledGoto(dp.page, '/account');
      const release = await holdNext(dp.page, isDeliveryOrdersRequest);
      const requested = dp.page.waitForRequest((request) => isDeliveryOrdersRequest(new URL(request.url()),
        request.method()));
      await dp.page.getByRole('link', { name: deliveryCopy.accountLink, exact: true }).click();
      await requested;
      release(true);
      await expect(delivery.alert, 'the failure is an alert').toBeVisible();
      await expect(delivery.cards, 'no cards on failure').toHaveCount(0);
      await expectTargets([delivery.tryAgain]);
      await expectNoOverflow(dp.page, 'the failure state');
      const navigations: string[] = [];
      dp.page.on('framenavigated', (frame) => { if (frame === dp.page.mainFrame()) navigations.push(frame.url()); });
      const listed = await delivery.load(() => delivery.tryAgain.click());
      expect(listed.items.map((item) => item.id), 'the To deliver list is back with Q, picked up above').toEqual([q.orderId]);
      expect((await delivery.selectTab('READY_FOR_DELIVERY')).items.some((item) => item.id === f.orderId),
        'the Ready list has F').toBe(true);
      expect(navigations, 'Try again reloads only the list').toEqual([]);
    });

    await test.step('the customer and guest Order pages show the new status text at 375 px', async () => {
      await page.setViewportSize({ width: 375, height: 812 });
      await signInWithCart(page, k);
      await settledGoto(page, orderHistoryRoutes.detailPage(q.orderId));
      await expect(detailUi(page).chip).toHaveText(orderHistoryCopy.statusOut);
      await expectNoOverflow(page, 'the customer Order page');
      const gPage = await guest.newPage();
      await gPage.setViewportSize({ width: 375, height: 812 });
      await settledGoto(gPage, guestTrackingRoutes.formPage);
      await trackOrder(gPage, g.trackingNumber, g.password);
      await expect(trackingUi(gPage).chip).toHaveText(orderHistoryCopy.statusReady);
      await expectNoOverflow(gPage, 'the guest tracking page');
    });
  } finally {
    await guest.close();
    await dp.context.close();
    await m.context.close();
  }
});
