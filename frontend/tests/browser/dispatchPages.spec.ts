import type { Page } from '@playwright/test';
import { formatDateTime, recordPage } from './accountRecoverySupport';
import { ApiSession, apiSuperAdmin, changeRole, findUser, readUserRoles } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { accountCartApi, loadWithAccountCart, signInWithCart, test } from './cartSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placementResponseWhere, ready,
  syntheticRecipient,
} from './checkoutSupport';
import {
  cashPattern, confirmOrder, countDispatchCommands, deliveryCopy, deliveryItems, deliveryPerson, deliveryUi, dispatchApi,
  dispatchCopy, dispatchedRevision, dispatchRoutes, dispatchUi, expectDeliveryItemResponse, isDeliveryApiRequest,
  markReadyInPage, openDispatchDetail, pickUpInPage, readyOrder, settledGoto, userContext,
} from './dispatchSupport';
import { guestOrderRoutes, guestOrdersUi } from './guestOrdersSupport';
import { guestTrackingRoutes, trackingUi, trackOrder } from './guestTrackingSupport';
import {
  approveInPage, flaggedOrder, guestReviewOrder, historyLine, moneyFingerprint, plainOrder, reviewApi, reviewUi,
  seedReviewProducts, syntheticReason,
} from './manualReviewSupport';
import {
  accountOrdersLink, detailResponseWhere, detailUi, expectDetailResponse, expectHistoryResponse, expectSame, historyUi, holdsAny,
  openOrdersFromAccount, orderHistoryCopy, orderHistoryRoutes,
} from './orderHistorySupport';
import {
  confirmInPage, expectStaffDetailResponse, orderEventCounts, orderVersion, queueHit, queueUi, staffDetailResponseWhere,
  staffOrderRoutes, staffOrdersCopy, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi, signIn } from './support';
import { frontendUrl, grantRole } from './testApi';

/**
 * Ticket 40 T5 page specs (E2E-40-01…04): dispatch in the browser against the real jar, PostgreSQL and the built Next
 * server. Staff queues are global, so each test names its Orders by Tracking Number; each DeliveryPerson is fresh, so
 * its list is asserted exactly. No Tracking Number, Order id, password or recipient is written to a title or message.
 * No bare `page.reload()` or `page.goto()`: `deliveryUi`, `queueUi`, `openDispatchDetail` and `settledGoto` wait for the
 * network first (e2e plan §4).
 *
 * Written test-first on 2026-12-09. Before the feature each test fails at its first positive control: the staff detail
 * has no **Mark ready for delivery** and the dispatch routes answer 404.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t40', '@t40-T5', ...extra] });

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

test.describe('E2E-40-01 mark ready, pick up, everyone sees it', () => {
  test('E2E-40-01 staff mark ready; the assignee picks up; Customer, guest and staff see it after reload',
    t5('@cross-25-40', '@cross-30-40', '@cross-33-40', '@cross-34-40', '@cross-44-40'),
    async ({ page, browser, actors, api, playwright }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dispatch journey');
      const k = await registerThroughApi(api);
      await accountCartApi(api, k).seed([{ productId: products.plain.id, quantity: 2 }]);
      const d1 = await deliveryPerson(api);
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
});

test.describe('E2E-40-02 a flagged Order waits for approval', () => {
  test('E2E-40-02 a flagged Order cannot be picked up until approved, before and after reload',
    t5('@cross-37-40'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dispatch gate');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await registerThroughApi(api);
      grantRole(m.username, 'MODERATOR');
      const mSession = await ApiSession.signIn(m);
      const f = await readyOrder(mSession, await flaggedOrder(api, k, products), d1);
      expect(storedOrderOf(f.trackingNumber).lines.every((line) => line.requireValidation), 'positive control: flagged')
        .toBe(true);
      const dp = await userContext(browser, d1.user);
      const a = await staffContext(browser, 'admin');
      try {
        const delivery = deliveryUi(dp.page);
        await test.step('D1 sees F not ready for pickup, with no button and no review details, also after reload', async () => {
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

        await test.step('A approves F in the Review tab', async () => {
          const queue = queueUi(a.page);
          await queue.load(() => settledGoto(a.page, staffOrderRoutes.queuePage));
          await queue.showRow(f.trackingNumber, 'REVIEW');
          const answered = staffDetailResponseWhere(a.page);
          await queue.rowLink(f.trackingNumber).click();
          await answered;
          await expectStaffDetailResponse(await approveInPage(a.page), storedOrderOf(f.trackingNumber),
            { id: f.orderId, review: 'APPROVED', version: orderVersion(f.trackingNumber) });
        });

        await test.step('D1 reloads, sees Picked up and picks F up once', async () => {
          await delivery.reload();
          await delivery.selectTab('READY_FOR_DELIVERY');
          await expect(delivery.pickedUp(f.trackingNumber)).toBeVisible();
          await expectDeliveryItemResponse(await pickUpInPage(dp.page, f.trackingNumber),
            { id: f.orderId, status: 'OUT_FOR_DELIVERY' });
          await expect(delivery.done).toBeVisible();
          expect(statusEvents(f.trackingNumber).filter((event) => event.toStatus === 'OUT_FOR_DELIVERY'), 'one pickup')
            .toHaveLength(1);
        });

        await test.step('History keeps Approved · A before Out for delivery · D1; dispatched = approved revision', async () => {
          const detail = await openDispatchDetail(a.page, f, { review: 'APPROVED' });
          const ui = reviewUi(a.page);
          await ui.open(ui.history);
          const approved = historyLine('APPROVED', formatDateTime(detail.reviews[0].at), a.user.username);
          const out = dispatchCopy.outEntry(formatDateTime(detail.history.at(-1)!.at), d1.user.username);
          expect(inOrder(await ui.history.innerText(), approved, out), 'Approved before Out for delivery').toBe(true);
          expect(dispatchedRevision(f.trackingNumber), 'the approved revision was dispatched')
            .toBe(detail.reviews[0].contentsRevision);
        });
      } finally {
        await a.context.close();
        await dp.context.close();
      }
    });
});

test.describe('E2E-40-03 wrong actors see nothing', () => {
  test('E2E-40-03 another DeliveryPerson, a Moderator, a Customer and anonymous see nothing; D1 stays out of staff pages',
    t5('@security', '@cross-08-40', '@cross-03-40'), async ({ page, browser, actors, api }) => {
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
      } finally {
        await anonymous.close();
        await d1Page.context.close();
        await d2Page.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-40-04 Mark ready offers only eligible people on Confirmed Orders', () => {
  test('E2E-40-04 Mark ready is offered only on a Confirmed Order, lists only eligible DeliveryPeople and needs a choice',
    t5('@cross-34-40', '@cross-08-40'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dispatch picker');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const d2 = await deliveryPerson(api);
      const d3 = await deliveryPerson(api);
      const owner = await apiSuperAdmin(api);
      const d3Id = (await findUser(owner.session, d3.user.username)).id;
      await changeRole(owner.session, d3Id, 'CUSTOMER', (await readUserRoles(owner.session, d3Id)).rolesVersion);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const placed = await plainOrder(api, k, products);
      const cancelled = await flaggedOrder(api, k, products);
      await reviewApi(mSession).reject(cancelled.orderId, orderVersion(cancelled.trackingNumber), syntheticReason());
      const p = await plainOrder(api, k, products);
      await confirmOrder(mSession, p);
      const ui = dispatchUi(m.page);
      const commands = countDispatchCommands(m.page);
      try {
        await test.step('a Placed Order offers Confirm order, not Mark ready', async () => {
          await openDispatchDetail(m.page, placed);
          await expect(ui.confirm).toBeVisible();
          await expect(ui.markReady).toHaveCount(0);
        });

        await test.step('a Cancelled Order offers no dispatch action', async () => {
          const detail = await openDispatchDetail(m.page, cancelled, { review: 'REJECTED' });
          expect(detail.status, 'positive control: cancelled').toBe('CANCELLED');
          await expect(ui.dispatchControls).toHaveCount(0);
          await expect(ui.confirm).toHaveCount(0);
        });

        await test.step('the picker of the Confirmed P includes D1 and D2, not Customers, staff or demoted D3', async () => {
          await openDispatchDetail(m.page, p);
          await ui.markReady.click();
          await expect(ui.readyHeading).toBeVisible();
          await expect.poll(() => ui.optionLabels(ui.readyPicker), 'D1 and D2 are offered')
            .toEqual(expect.arrayContaining([d1.user.username, d2.user.username]));
          const labels = await ui.optionLabels(ui.readyPicker);
          for (const [who, username] of [['a Customer', k.username], ['the Moderator', m.user.username],
            ['an Admin', admin.user.username], ['the demoted D3', d3.user.username]]) {
            expect(labels.includes(username), `${who} is not offered`).toBe(false);
          }
        });

        await test.step('Mark ready without a choice is blocked by the required select; Escape sends nothing', async () => {
          await ui.dialogMarkReady.click();
          await expect(ui.readyDialog, 'the dialog stays open').toBeVisible();
          expect(await ui.readyPicker.evaluate((element) => (element as HTMLSelectElement).validity.valueMissing),
            'the select is required and empty').toBe(true);
          await m.page.keyboard.press('Escape');
          await expect(ui.readyDialog).toBeHidden();
          await expect(ui.markReady, 'focus returns to Mark ready for delivery').toBeFocused();
          expect(commands.sent('ready'), 'no ready request').toBe(0);
          expect(statusEvents(p.trackingNumber).map((event) => event.toStatus), 'P is still only confirmed')
            .toEqual(['CONFIRMED']);
          expect(await deliveryItems(d1.session, 'READY_FOR_DELIVERY'), 'D1 has nothing').toEqual([]);
        });
      } finally {
        await changeRole(owner.session, d3Id, 'DELIVERY_PERSON', (await readUserRoles(owner.session, d3Id)).rolesVersion);
        await m.context.close();
      }
    });
});
