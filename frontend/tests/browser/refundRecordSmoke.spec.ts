import { ApiSession } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { openCollectionDetail } from './codCollectionSupport';
import { deliveryPerson, userContext } from './dispatchSupport';
import { plainOrder, seedReviewProducts } from './manualReviewSupport';
import { expectSame } from './orderHistorySupport';
import {
  dhakaDay, accountSender, approvedPayment, approvedRefund, collectedMoney, expectedRecord, openCustomerOrder, recordRefundUi,
  recordedPayment, recordedRows, refundApi, refundRecordBody, refundRequestUi, refundableOrder, refundedCustomer, syntheticRefundReference,
} from './refundSupport';
import { expectStaffError, orderVersion } from './staffOrdersSupport';
import { registerThroughApi } from './support';

/**
 * Ticket 36 T7 smoke (E2E-36-20), part of the post-merge Sanity set with N-36-01 and `npm run probe`: a Customer's
 * approved request is recorded as sent by a Moderator in the browser; the Customer reads "Refunded · ৳P" after a reload;
 * the same record sent again is `409`; one Refund; the collected money is unchanged. The duration is attached to the
 * report, not asserted.
 *
 * Written test-first on 2026-12-14. Before the feature it fails at its first positive control: the staff detail has no
 * **Record refund sent**.
 */
test('E2E-36-20 a Moderator records an approved refund as sent and the Customer reads "Refunded" after a reload',
  { tag: ['@t36', '@t36-T7', '@smoke'] }, async ({ browser, actors, api }, testInfo) => {
    test.setTimeout(240_000);
    const day = dhakaDay();
    const started = Date.now();
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Refund record smoke');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(m.user);
    const kSession = await ApiSession.signIn(k);
    const o = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
    const payable = o.amount;
    const today = day.today;
    const reference = syntheticRefundReference();
    const before = collectedMoney(o.trackingNumber);
    const kPage = await userContext(browser, k, null);
    const ui = refundRequestUi(kPage.page);
    const record = recordRefundUi(m.page);
    try {
      const approval = await approvedRefund(mSession, m.user.username, accountSender(kSession), o, o, { amount: payable });
      const approvedVersion = orderVersion(o.trackingNumber);

      await test.step('M opens the Order, presses Record refund sent, types a reference and records P', async () => {
        await openCollectionDetail(m.page, o, approvedPayment(approval));
        await record.open();
        const answer = await record.record({ reference }, payable);
        expect(answer.status(), 'the record is accepted').toBe(200);
        await expect(record.recordedNotice).toBeVisible();
        await expect(record.recordButton).toHaveCount(0);
      });

      const recorded = expectedRecord(approval, m.user.username, { amount: payable, refundedOn: today, reference });
      await test.step('M reloads: the record persists and Record refund sent is gone', async () => {
        await openCollectionDetail(m.page, o, recordedPayment(payable, recorded), { reload: true });
        await expect(record.recordButton).toHaveCount(0);
      });
      await test.step('K reloads: "Refunded · ৳P" and the Refunded row', async () => {
        await openCustomerOrder(kPage.page, o, refundedCustomer(payable, recorded, approval.reason));
        await expect(ui.chipRefunded(payable)).toBeVisible();
        await ui.expectRefundedRow(payable);
      });

      await test.step('the same record sent again is 409; one Refund; the collected money is unchanged', async () => {
        const stale = refundRecordBody({ version: approvedVersion, amount: payable, refundedOn: today, reference });
        await expectStaffError(await refundApi(mSession).record(o.orderId, stale), 409, 'STALE_UPDATE');
        expect(orderVersion(o.trackingNumber), 'the version moved once, by the record').toBe(approvedVersion + 1);
        expectSame(recordedRows(o.trackingNumber).map((row) => [row.amount, row.recordedBy]), [[payable, m.user.username]],
          'one Refund, by M');
        expectSame(collectedMoney(o.trackingNumber), before, 'recording a refund leaves the collected money unchanged');
      });
    } finally {
      await testInfo.attach('duration', { body: `${Date.now() - started} ms`, contentType: 'text/plain' });
      await kPage.context.close();
      await m.context.close();
      day.assertSameDay();
    }
  });
