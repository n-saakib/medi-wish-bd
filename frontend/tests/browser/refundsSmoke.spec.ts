import { ApiSession } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { openCollectionDetail } from './codCollectionSupport';
import { deliveryPerson, userContext } from './dispatchSupport';
import { plainOrder, seedReviewProducts } from './manualReviewSupport';
import { expectSame } from './orderHistorySupport';
import {
  collectedMoney, expectAccountRefundAnswer, openCustomerOrder, pendingCustomer, refundApi, refundCheck, refundRequestUi,
  refundRows, refundableOrder, reviewBody, reviewResponseWhere, staffRefundUi, syntheticDecisionReason, syntheticRefundReason,
} from './refundSupport';
import { expectStaffDetailResponse, expectStaffError, orderVersion, storedOrderOf } from './staffOrdersSupport';
import { registerThroughApi } from './support';

/**
 * Ticket 35 T7 smoke (E2E-35-20), part of the post-merge Sanity set with N-35-01 and `npm run probe` (e2e plan §11):
 * a Customer asks for a refund on a collected Order, a Moderator approves it in the browser, the Customer reads
 * "Refund approved · ৳X, not sent yet" after a reload and never "Refunded"; the DeliveryPerson's review is `403`; one
 * row approved by M; the collected money is unchanged. The duration is attached to the report, not asserted.
 *
 * Written test-first on 2026-12-13. Before the feature it fails at its first positive control: the account detail has
 * no `payment.canRequestRefund` and no **Request a refund**.
 */
test('E2E-35-20 a Customer asks for a refund, a Moderator approves it and the Customer reads it after a reload',
  { tag: ['@t35', '@t35-T7', '@smoke'] }, async ({ browser, actors, api }, testInfo) => {
    test.setTimeout(240_000);
    const started = Date.now();
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Refund smoke');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(m.user);
    const o = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
    const payable = o.amount;
    const reason = syntheticRefundReason();
    const before = collectedMoney(o.trackingNumber);
    const kPage = await userContext(browser, k, null);
    const ui = refundRequestUi(kPage.page);
    const refund = staffRefundUi(m.page);
    try {
      await test.step('K opens the Order, presses Request a refund, types a reason and submits: "Refund requested"', async () => {
        await openCustomerOrder(kPage.page, o, { paid: payable, canRequestRefund: true });
        await ui.open();
        await expectAccountRefundAnswer(await ui.submit(reason), o, {
          paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason },
        });
        await expect(ui.chipRequested).toBeVisible();
      });

      await test.step('M opens the Order, presses Review refund, approves P with a reason', async () => {
        await openCollectionDetail(m.page, o, {
          state: 'COLLECTED', collected: payable, entries: 1,
          refund: refundCheck({ openRefund: payable, refundable: '0.00', refunds: [pendingCustomer(payable, reason)] }),
        });
        await refund.openReview();
        await refund.fillReview({ outcome: 'APPROVE', amount: payable, reason: syntheticDecisionReason() });
        const answered = reviewResponseWhere(m.page);
        await refund.approveButton(payable).click();
        await expectStaffDetailResponse(await answered, storedOrderOf(o.trackingNumber), {
          id: o.orderId, version: orderVersion(o.trackingNumber),
          payment: {
            state: 'COLLECTED', collected: payable, entries: 1,
            refund: refundCheck({
              openRefund: payable, refundable: '0.00',
              refunds: [{ source: 'CUSTOMER', state: 'APPROVED', requestedAmount: payable, approvedAmount: payable,
                decidedBy: m.user.username }],
            }),
          },
        });
      });

      await test.step('K reloads: "Refund approved · ৳P, not sent yet" and the Paid row, never "Refunded"', async () => {
        await openCustomerOrder(kPage.page, o, {
          paid: payable, canRequestRefund: false, refund: { state: 'APPROVED', amount: payable, reason },
        });
        await expect(ui.chipApproved(payable)).toBeVisible();
        await ui.expectPaid(payable);
        expect(/\bRefunded\b/.test(await ui.main.innerText()), 'never "Refunded"').toBe(false);
      });

      await test.step('D1\'s review is 403; one row approved by M; the collected money is unchanged', async () => {
        await expectStaffError(await refundApi(d1.session).review(o.orderId, reviewBody({
          version: orderVersion(o.trackingNumber), outcome: 'APPROVE', amount: payable, reason: syntheticDecisionReason(),
        })), 403, 'ACCESS_DENIED');
        expectSame(refundRows(o.trackingNumber).map((row) => [row.state, row.decidedBy]), [['APPROVED', m.user.username]],
          'one approval, by M');
        expectSame(collectedMoney(o.trackingNumber), before, 'approval is not a refund: collected money is unchanged');
      });
    } finally {
      await testInfo.attach('duration', { body: `${Date.now() - started} ms`, contentType: 'text/plain' });
      await kPage.context.close();
      await m.context.close();
    }
  });
