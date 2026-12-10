import { ApiSession } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import { seedReviewProducts } from './manualReviewSupport';
import {
  accountOrder, awaitSent, customerMessagesCopy, itemOf, looseText, messageResponseWhere, messageUi, messagesApi,
  openOrderWithMessages, seedDeliveryOutcome, followUpResponseWhere, expectMessageResponse,
} from './notificationFailuresSupport';
import {
  expectStaffError, queueHit, queueUi, signInFor, staffDetailResponseWhere, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi, signedInModerator } from './support';

/**
 * Ticket 52 T7 smoke (E2E-52-20), part of the post-merge Sanity set with N-52-01 and `npm run probe` (e2e plan §11):
 * a Moderator finds an Order with a failed customer message, reloads, presses **Mark followed up**, and the Customer is
 * still refused the staff read. The duration is attached to the report, not asserted. The failure is a SQL stand-in
 * (`REJECTED`, alert-neutral for Ticket 53) on a row the worker sent.
 *
 * Written test-first on 2026-12-10. Before the feature it fails at its first positive control: the staff queue has no
 * **Failed messages** tab.
 */
test('E2E-52-20 a Moderator finds a failed message, follows it up, and the Customer is refused the staff read',
  { tag: ['@t52', '@t52-T7', '@smoke'] }, async ({ page, actors, api, playwright }, testInfo) => {
    test.setTimeout(240_000);
    const started = Date.now();
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Message smoke');
    const k = await registerThroughApi(api);
    const p = await accountOrder({ actors, api, playwright }, k, products);
    const m = await signedInModerator(page);
    const mApi = await ApiSession.signIn(m);
    const ui = messageUi(page);
    const queue = queueUi(page);

    try {
      await test.step('the Customer places an Order, the worker sends it, and its SMS is seeded Refused', async () => {
        await awaitSent(signInFor(m), p, 'ORDER_PLACED', ['SMS', 'EMAIL']);
        await seedDeliveryOutcome(p.trackingNumber, 'ORDER_PLACED', 'SMS', 'REJECTED');
      });

      await test.step('M opens Failed messages, opens the Order and reloads: the alert and the failed row are shown', async () => {
        await queue.open();
        await queue.selectTab('MESSAGES');
        expect((await queueHit(mApi, p.trackingNumber, 'MESSAGES')).item.trackingNumber, 'the Order is listed').toBe(p.trackingNumber);
        const { row } = await queue.showRow(p.trackingNumber, 'MESSAGES');
        await expect(row).toBeVisible();
        const opened = staffDetailResponseWhere(page);
        const read = messageResponseWhere(page);
        await queue.rowLink(p.trackingNumber).click();
        expect((await opened).status(), 'the detail opened from the tab answered').toBe(200);
        await expectMessageResponse(await read);
        const body = await openOrderWithMessages(page, p, true);
        await expect(ui.alertMessage).toHaveText(looseText(customerMessagesCopy.singleAlert('ORDER_PLACED', 'SMS', p.mobile)));
        await ui.open();
        await ui.expectRow(itemOf(body, 'ORDER_PLACED', 'SMS'));
      });

      await test.step('M presses Mark followed up: the alert is gone and Followed up by is shown; the Order is still Placed', async () => {
        const answered = followUpResponseWhere(page);
        await ui.markFollowedUp.click();
        const body = await expectMessageResponse(await answered);
        await expect(ui.alert).toHaveCount(0);
        await ui.open();
        await expect(ui.followedUpLine.first()).toHaveText(looseText(customerMessagesCopy.followedUp(m.username,
          customerMessagesCopy.time(itemOf(body, 'ORDER_PLACED', 'SMS').followedUp!.at))));
        expect(storedOrderOf(p.trackingNumber).status, 'the Order status is unchanged').toBe('PLACED');
      });

      await test.step('the Customer\'s request for the messages gets 403 with the bounded body', async () => {
        const customer = await ApiSession.signIn(k);
        try {
          await expectStaffError(await messagesApi(customer).messages(p.orderId), 403, 'ACCESS_DENIED');
        } finally {
          await customer.dispose();
        }
      });
    } finally {
      await testInfo.attach('duration', { body: `${Date.now() - started} ms`, contentType: 'text/plain' });
    }
  });
