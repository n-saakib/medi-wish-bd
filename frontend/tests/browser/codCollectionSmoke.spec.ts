import { ApiSession } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import {
  collectedExpectation, collectionApi, collectionCopy, collectionRows, collectionUi, deliveredAt, expectCollectionAnswer,
  minuteFloor, openCollectionDetail, recordBody, syntheticVoidReason,
} from './codCollectionSupport';
import { deliveredOrder } from './deliveryOutcomeSupport';
import { deliveryPerson } from './dispatchSupport';
import { plainOrder, seedReviewProducts } from './manualReviewSupport';
import { expectSame } from './orderHistorySupport';
import { expectStaffError, orderVersion, storedOrderOf } from './staffOrdersSupport';
import { registerThroughApi } from './support';

/**
 * Ticket 42 T7 smoke (E2E-42-20), part of the post-merge Sanity set with N-42-01 and `npm run probe` (e2e plan §11):
 * a Moderator opens a delivered Order, keeps the prefilled amount (the total, so no note) and records it; after a reload
 * the Payment reads "COD · collected" with the amount; the DeliveryPerson's record is `403`; one row by M; the status is
 * still Delivered. The duration is attached to the report, not asserted.
 *
 * Written test-first on 2026-12-10. Before the feature it fails at its first positive control: the staff detail has no
 * **Record cash collected**.
 */
test('E2E-42-20 a Moderator records the cash of a delivered Order and it reads collected after a reload',
  { tag: ['@t42', '@t42-T7', '@smoke'] }, async ({ browser, actors, api }, testInfo) => {
    test.setTimeout(240_000);
    const started = Date.now();
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Collection smoke');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(m.user);
    const p = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
    const payable = storedOrderOf(p.trackingNumber).originalTotal;
    const collection = collectionUi(m.page);
    try {
      await test.step('M opens P, records the prefilled amount and reloads: "COD · collected" with the amount', async () => {
        await openCollectionDetail(m.page, p);
        await collection.openRecord(p.trackingNumber);
        await expect(collection.amount, 'the amount is prefilled with the total').toHaveValue(payable);
        const answer = await collection.record();
        await expectCollectionAnswer(answer, p, collectedExpectation(payable, payable, { actor: m.user.username }));
        await expect(collection.recordedNotice).toBeVisible();
        await openCollectionDetail(m.page, p, collectedExpectation(payable, payable, { actor: m.user.username }), { reload: true });
        await expect(collection.chip('COLLECTED')).toBeVisible();
        await collection.openPayment();
        await collection.expectRow(collectionCopy.collected, payable);
      });

      await test.step('D1\'s record is 403; one row by M; the status is still Delivered', async () => {
        await expectStaffError(await collectionApi(d1.session).record(p.orderId, recordBody({
          version: orderVersion(p.trackingNumber), amount: payable, collectedAt: minuteFloor(deliveredAt(p.trackingNumber)),
        })), 403, 'ACCESS_DENIED');
        await expectStaffError(await collectionApi(d1.session).void(p.orderId,
          { version: orderVersion(p.trackingNumber), reason: syntheticVoidReason() }), 403, 'ACCESS_DENIED');
        expectSame(collectionRows(p.trackingNumber).map((row) => [row.amount, row.actor, row.voided]), [[payable, m.user.username, false]], 'one active row by M');
        expect(storedOrderOf(p.trackingNumber).status, 'collection does not change the status').toBe('DELIVERED');
      });
    } finally {
      await testInfo.attach('duration', { body: `${Date.now() - started} ms`, contentType: 'text/plain' });
      await m.context.close();
    }
  });
