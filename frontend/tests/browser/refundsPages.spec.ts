import { recordPage } from './accountRecoverySupport';
import { ApiSession, expectError } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import {
  collectedExpectation, collectionApi, collectionRows, collectionUi, expectCollectionAnswer,
  moneyDifference, moneySum, moneyTimes, openCollectionDetail, syntheticCollectionNote, syntheticVoidReason, voidBody,
  recordBody, deliveredAt, minuteFloor,
} from './codCollectionSupport';
import { deliveredOrder } from './deliveryOutcomeSupport';
import { deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { guestTrackingRoutes, trackingApi } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { expectSame, holdsAny } from './orderHistorySupport';
import {
  absentFromRefunds, accountSender, collectedMoney, countRefundCommands, expectAccountRefundAnswer,
  expectGuestRefundAnswer, findRefund, guestRefundApi, guestSender, openCustomerOrder, outlivedRequest, pendingCustomer,
  pendingExcess, recordRefundUi, refundApi, refundCheck, refundRoutes, refundCopy, refundEventCounts, refundReasonLimit,
  refundRequestUi, refundRows, refundableOrder, reloadGuestOrder, reviewBody, reviewResponseWhere, showRefundRow, staffRefundUi, submitBody,
  submitResponseWhere, syntheticDecisionReason, syntheticRefundReason, trackWithRefund, uncollectedPaymentExpectation,
} from './refundSupport';
import {
  expectStaffDetailResponse, orderEventCounts, orderVersion, queueUi, staffDetailResponseWhere, staffOrderRoutes,
  storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 35 T5 page specs (E2E-35-01…05, 16): a Customer or guest asks for a refund and staff decide it from the
 * Refunds tab, in the browser against the real jar, PostgreSQL and the built Next server. Staff queues are global, so
 * each test names its Orders by Tracking Number and shows a Refunds-tab row on the page `findRefund` reports; each
 * DeliveryPerson is fresh. No Tracking Number, Order id, password, recipient, amount or reason is written to a title or
 * message. No bare `page.reload()` or `page.goto()`: the page objects and `settledGoto` wait for the network first.
 *
 * Written test-first on 2026-12-13. Before the feature each test fails at its first positive control: the account
 * detail has no `payment.canRequestRefund`, there is no **Request a refund**, and the routes answer 404.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t35', '@t35-T5', ...extra] });

/** A collected, uncollected-by-request Order's staff `payment`, with the refund keys `refund` describes. */
const collectedPayment = (payable: string, refund: Parameters<typeof refundCheck>[0]) =>
  ({ state: 'COLLECTED' as const, collected: payable, entries: 1, refund: refundCheck(refund) });

test.describe('E2E-35-01 a Customer asks for a refund and a Moderator approves part of it', () => {
  test('E2E-35-01 K requests, M approves P - 10.00 from the Refunds tab, K sees "not sent yet" and nothing else moved',
    t5('@cross-26-35', '@cross-33-35', '@cross-34-35', '@cross-42-35'), async ({ browser, actors, api }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Refund journey');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const a = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
      const payable = a.amount;
      const partial = moneyDifference(payable, '10.00');
      const reason = syntheticRefundReason();
      const staffReason = syntheticDecisionReason();
      const before = {
        money: collectedMoney(a.trackingNumber), version: orderVersion(a.trackingNumber),
        events: orderEventCounts(a.trackingNumber),
      };
      const kPage = await userContext(browser, k, null);
      const ui = refundRequestUi(kPage.page);
      const kRecorded = recordPage(kPage.page);
      const mRecorded = recordPage(m.page);
      const requests = countRefundCommands(kPage.page);
      let requestedAt = '';
      try {
        await test.step('K opens the Order: the Paid row and Request a refund; the dialog has no amount field', async () => {
          await openCustomerOrder(kPage.page, a, { paid: payable, canRequestRefund: true });
          await ui.expectPaid(payable);
          await expect(ui.anyChip, 'no refund chip yet').toHaveCount(0);
          await ui.open();
          await expect(ui.dialog.getByLabel(/^Amount/), 'the customer names no amount (Q1)').toHaveCount(0);
          await expect(ui.field).toHaveAttribute('maxlength', String(refundReasonLimit));
        });

        await test.step('K types a reason and presses Submit: the dialog closes, "Refund requested", "Your reason", no button', async () => {
          const answer = await ui.submit(reason);
          expect(JSON.parse(answer.request().postData() ?? 'null'), 'the request body is exactly the reason').toEqual({ reason });
          const view = await expectAccountRefundAnswer(answer, a, {
            paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason },
          });
          requestedAt = view.refund!.requestedAt;
          await expect(ui.dialog).toBeHidden();
          await expect(ui.status.filter({ hasText: refundCopy.requestSent }), 'the result is announced in a polite status').toBeVisible();
          await expect(ui.chipRequested).toBeVisible();
          await expect(kPage.page.locator(':focus'), 'focus moves to the chip').toContainText(refundCopy.chipRequested);
          await expect(ui.yourReason(reason)).toBeVisible();
          await expect(ui.requestButton, 'one open request: no second button').toHaveCount(0);
        });

        await test.step('after a reload K sees the same request', async () => {
          await openCustomerOrder(kPage.page, a, {
            paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason, requestedAt },
          });
          await expect(ui.chipRequested).toBeVisible();
          await expect(ui.yourReason(reason)).toBeVisible();
          await expect(ui.requestButton).toHaveCount(0);
        });

        const queue = queueUi(m.page);
        const refund = staffRefundUi(m.page);
        await test.step('M selects Refunds, shows the Order on the page the API reports and opens it', async () => {
          await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
          await queue.selectTab('REFUNDS');
          await showRefundRow(m.page, mSession, a.trackingNumber);
          const opened = staffDetailResponseWhere(m.page);
          await queue.rowLink(a.trackingNumber).click();
          await expectStaffDetailResponse(await opened, storedOrderOf(a.trackingNumber), {
            id: a.orderId, version: orderVersion(a.trackingNumber),
            payment: collectedPayment(payable, { openRefund: payable, refundable: '0.00', refunds: [pendingCustomer(payable, reason)] }),
          });
        });

        await test.step('the Refund section shows the totals, the source and the reason; Review refund is the action', async () => {
          await refund.expectTotals({ completed: '0.00', open: payable, refundable: '0.00' });
          await expect(refund.sourceLabel('CUSTOMER')).toBeVisible();
          await expect(refund.reasonText(reason)).toBeVisible();
          await expect(refund.refundChip(refundCopy.chipToReview)).toBeVisible();
          await expect(refund.reviewButton).toBeVisible();
          await expect(refund.ownOrderLine, 'M did not place the Order').toHaveCount(0);
          await expect(recordRefundUi(m.page).anyRecord, 'Ticket 36: nothing is approved yet, so there is nothing to record')
            .toHaveCount(0);
        });

        await test.step('Approve: the amount is empty, the primary is disabled and the hint reads "Up to"; the label follows the amount', async () => {
          await refund.openReview();
          await refund.approveRadio.check();
          await expect(refund.amount).toBeVisible();
          await expect(refund.amount, 'a customer request has no prefilled amount').toHaveValue('');
          await expect(refund.primary, 'Approve is disabled until an amount is typed').toBeDisabled();
          await expect(refund.hint(refundCopy.upTo(payable))).toBeVisible();
          await expect(refund.dialog.getByText(refundCopy.approveNote)).toBeVisible();
          await refund.amount.fill(partial);
          await refund.reason.fill(staffReason);
          await expect(refund.dialog.getByText(refundCopy.reasonHintApprove)).toBeVisible();
          await expect(refund.primary).toBeEnabled();
          await expect(refund.approveButton(partial)).toBeVisible();
        });

        await test.step('M approves: the answer, the entry, the totals; Void is gone; no Refunded wording', async () => {
          const answered = reviewResponseWhere(m.page);
          await refund.approveButton(partial).click();
          await expectStaffDetailResponse(await answered, storedOrderOf(a.trackingNumber), {
            id: a.orderId, version: orderVersion(a.trackingNumber),
            payment: collectedPayment(payable, {
              openRefund: partial, refundable: '10.00',
              refunds: [{
                source: 'CUSTOMER', state: 'APPROVED', requestedAmount: payable, customerReason: reason, approvedAmount: partial,
                decisionReason: staffReason, decidedBy: m.user.username,
              }],
            }),
          });
          await expect(refund.dialog).toBeHidden();
          expect(await absentFromRefunds(mSession, a.trackingNumber), 'decided: gone from Refunds').toBe(true);
        });

        await test.step('after a reload the detail shows Approved by M, no Void collection and no Refunded wording', async () => {
          await openCollectionDetail(m.page, a, collectedPayment(payable, {
            openRefund: partial, refundable: '10.00',
            refunds: [{
              source: 'CUSTOMER', state: 'APPROVED', requestedAmount: payable, customerReason: reason, approvedAmount: partial,
              decisionReason: staffReason, decidedBy: m.user.username,
            }],
          }), { reload: true });
          await refund.expectTotals({ completed: '0.00', open: partial, refundable: '10.00' });
          await expect(refund.refundChip(refundCopy.chipApprovedStaff)).toBeVisible();
          await expect(refund.main).toContainText(m.user.username);
          await expect(refund.main).toContainText(staffReason);
          await expect(refund.reviewButton, 'decided: nothing left to review').toHaveCount(0);
          await collectionUi(m.page).openPayment();
          await expect(refund.voidButton, 'an approval blocks Void').toHaveCount(0);
          await expect(refund.voidLine).toBeVisible();
          await expect(refund.chip('COLLECTED')).toBeVisible();
          await expect(recordRefundUi(m.page).recordButton, 'Ticket 36: an approved entry offers Record refund sent').toBeVisible();
          await expect(refund.main).not.toContainText(/Mark as refunded/);
          await expect(refund.main).not.toContainText(/\bRefunded\b/);
        });

        await test.step('K reloads: "Refund approved · ৳X, not sent yet", their reason, no staff reason, no reviewer, no button', async () => {
          await openCustomerOrder(kPage.page, a, {
            paid: payable, canRequestRefund: false, refund: { state: 'APPROVED', amount: partial, reason, requestedAt },
          });
          await expect(ui.chipApproved(partial)).toBeVisible();
          await expect(ui.yourReason(reason)).toBeVisible();
          await expect(ui.requestButton, 'an approved request stays open until Ticket 36 (Q16)').toHaveCount(0);
          const text = await ui.main.innerText();
          expect(holdsAny(text, [staffReason, m.user.username]), 'no staff reason or reviewer name on the page').toBe(false);
          expect(/\bRefunded\b/.test(text), 'never "Refunded"').toBe(false);
        });

        await test.step('the database holds one APPROVED row by M; the collected money is unchanged; the version moved by 2', async () => {
          await kRecorded.settled();
          expect(holdsAny(kRecorded.calls.map((call) => call.text).join('\n'), [staffReason, m.user.username]),
            'no answer K read holds the staff reason or reviewer').toBe(false);
          await mRecorded.settled();
          expect(mRecorded.calls.filter((call) => call.method === 'POST' && call.path === refundRoutes.review(a.orderId))
            .map((call) => call.status), 'M sent one review, answered 200').toEqual([200]);
          expectSame(refundRows(a.trackingNumber).map((row) => [row.state, row.source, row.approvedAmount, row.decidedBy]),
            [['APPROVED', 'CUSTOMER', partial, m.user.username]], 'one approved request by M');
          expectSame(collectedMoney(a.trackingNumber), before.money, 'approval is not a refund: collected money is unchanged');
          expect(orderVersion(a.trackingNumber), 'submit and approve each bump the version').toBe(before.version + 2);
          expectSame(orderEventCounts(a.trackingNumber), { ...before.events, REFUND_REQUESTED: 1, REFUND_APPROVED: 1 },
            'one request notice and one approval notice');
          expectSame(refundEventCounts(a.trackingNumber), { REFUND_REQUESTED: 1, REFUND_APPROVED: 1 }, 'the refund events');
          expect(requests.sent('submit'), 'one submit request from K\'s browser').toBe(1);
        });
      } finally {
        await kPage.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-35-02 a guest asks through tracking and an Admin rejects', () => {
  test('E2E-35-02 the guest requests, A rejects with a reason, the guest sees it and asks again; A sees the earlier request',
    t5('@cross-08-35', '@cross-30-35'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Refund guest');
      const d1 = await deliveryPerson(api);
      const a = await staffContext(browser, 'admin');
      const aSession = await ApiSession.signIn(a.user);
      const g = await guestReviewOrder(playwright, 'plain', products);
      const collected = await refundableOrder(aSession, g, d1);
      const payable = collected.amount;
      const [first, second] = [syntheticRefundReason(), syntheticRefundReason()];
      const staffReason = syntheticDecisionReason();
      const before = { money: collectedMoney(g.trackingNumber), version: orderVersion(g.trackingNumber) };
      const guest = await browser.newContext({ baseURL: frontendUrl });
      const gPage = await guest.newPage();
      const ui = refundRequestUi(gPage);
      const refund = staffRefundUi(a.page);
      try {
        await test.step('the guest tracks G, sees the Paid row and Request a refund, asks and sees "Refund requested"', async () => {
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          await trackWithRefund(gPage, g, { paid: payable, canRequestRefund: true });
          await ui.expectPaid(payable);
          await ui.open();
          const answer = await ui.submit(first);
          await expectGuestRefundAnswer(answer, g, {
            paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason: first },
          });
          await expect(ui.chipRequested).toBeVisible();
          await expect(ui.yourReason(first)).toBeVisible();
        });

        await test.step('after a reload the guest still sees the request', async () => {
          await reloadGuestOrder(gPage, g, { paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason: first } });
          await expect(ui.chipRequested).toBeVisible();
          await expect(ui.requestButton).toHaveCount(0);
        });

        await test.step('A opens G, chooses Reject with a reason and presses Reject request', async () => {
          await openCollectionDetail(a.page, g, collectedPayment(payable, {
            openRefund: payable, refundable: '0.00', refunds: [pendingCustomer(payable, first)],
          }));
          await refund.openReview();
          await refund.fillReview({ outcome: 'REJECT', reason: staffReason });
          await expect(refund.amount, 'a rejection has no amount').toHaveCount(0);
          await expect(refund.dialog.getByText(refundCopy.reasonHintReject)).toBeVisible();
          await expect(refund.rejectButton).toBeVisible();
          const answered = reviewResponseWhere(a.page);
          await refund.rejectButton.click();
          await expectStaffDetailResponse(await answered, storedOrderOf(g.trackingNumber), {
            id: g.orderId, version: orderVersion(g.trackingNumber),
            payment: collectedPayment(payable, {
              refundable: payable,
              refunds: [{
                source: 'CUSTOMER', state: 'REJECTED', requestedAmount: payable, customerReason: first,
                decisionReason: staffReason, decidedBy: a.user.username,
              }],
            }),
          });
          await expect(refund.refundChip(refundCopy.chipRejectedStaff)).toBeVisible();
        });

        await test.step('the guest reloads: "Refund not approved", "Our reason", and Request a refund is back', async () => {
          await reloadGuestOrder(gPage, g, {
            paid: payable, canRequestRefund: true, refund: { state: 'REJECTED', reason: first, decisionReason: staffReason },
          });
          await expect(ui.chipRejected).toBeVisible();
          await expect(ui.ourReason(staffReason)).toBeVisible();
          await expect(ui.requestButton).toBeVisible();
          const text = await ui.main.innerText();
          expect(holdsAny(text, [a.user.username, 'Review refund']), 'no staff data on the guest page (FR-TRACK-06)').toBe(false);
        });

        await test.step('the guest asks again: "Refund requested"; A sees "Earlier requests (1)" and the new request', async () => {
          await ui.open();
          const answer = await ui.submit(second);
          await expectGuestRefundAnswer(answer, g, {
            paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason: second },
          });
          await expect(ui.chipRequested).toBeVisible();
          await expect(ui.yourReason(second)).toBeVisible();
          await expect(ui.anyEarlierLine, 'a repeat after a plain rejection has no earlier-rejection line').toHaveCount(0);
          await openCollectionDetail(a.page, g, collectedPayment(payable, {
            openRefund: payable, refundable: '0.00',
            refunds: [
              {
                source: 'CUSTOMER', state: 'REJECTED', requestedAmount: payable, customerReason: first,
                decisionReason: staffReason, decidedBy: a.user.username,
              },
              pendingCustomer(payable, second),
            ],
          }), { reload: true });
          await expect(refund.earlierRequests(1)).toBeVisible();
          await expect(refund.reasonText(second)).toBeVisible();
          await expect(refund.reviewButton).toBeVisible();
        });

        await test.step('the database holds a rejected and a pending request, no excess row; the money is unchanged', async () => {
          expectSame(refundRows(g.trackingNumber).map((row) => [row.state, row.source]),
            [['REJECTED', 'CUSTOMER'], ['PENDING_REVIEW', 'CUSTOMER']], 'two customer requests');
          expectSame(collectedMoney(g.trackingNumber), before.money, 'collected money is unchanged');
          expect(orderVersion(g.trackingNumber), 'submit, reject, submit').toBe(before.version + 3);
          expectSame(refundEventCounts(g.trackingNumber), { REFUND_REQUESTED: 2, REFUND_REJECTED: 1 }, 'the refund events');
        });
      } finally {
        await guest.close();
        await a.context.close();
      }
    });
});

test.describe('E2E-35-03 nothing to refund and an invalid reason change nothing', () => {
  test('E2E-35-03 an uncollected Order shows no refund controls; an empty or long reason sends nothing; the API refuses with 409',
    t5('@cross-30-35', '@cross-34-35', '@cross-41-35'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Refund nothing');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      const u1 = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
      const u2 = await plainOrder(api, k, products);
      const a = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
      const payable = a.amount;
      const gu = await guestReviewOrder(playwright, 'plain', products);
      await deliveredOrder(mSession, gu, d1);
      const kPage = await userContext(browser, k, null);
      const ui = refundRequestUi(kPage.page);
      const commands = countRefundCommands(kPage.page);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      const gPage = await guest.newPage();
      const guestUi = refundRequestUi(gPage);
      const http = await playwright.request.newContext({ baseURL: apiUrl });
      const rowsBefore = [u1, u2, a, gu].map((order) => refundRows(order.trackingNumber).length);
      expectSame(rowsBefore, [0, 0, 0, 0], 'no refund row to begin with');
      try {
        await test.step('K opens the uncollected Orders: no Paid row, no button, no chip (hidden, not disabled)', async () => {
          for (const order of [u1, u2]) {
            await openCustomerOrder(kPage.page, order, { paid: null, canRequestRefund: false });
            await ui.expectNoPaid();
            await expect(ui.requestButton).toHaveCount(0);
            await expect(ui.anyChip).toHaveCount(0);
          }
          await openCustomerOrder(kPage.page, a, { paid: payable, canRequestRefund: true });
          await ui.expectPaid(payable);
          await expect(ui.requestButton, 'positive control: the collected Order offers the button').toBeVisible();
        });

        await test.step('an empty and a whitespace-only reason show an inline error and send nothing', async () => {
          await ui.open();
          await ui.submitButton.click();
          await expect(ui.dialogAlerts.first()).toBeVisible();
          await ui.type('   ');
          await ui.submitButton.click();
          await expect(ui.dialogAlerts.first()).toBeVisible();
          expect(commands.sent('submit'), 'no submit request was sent').toBe(0);
        });

        await test.step('a 501st character cannot be typed; Close and Escape send nothing and Escape returns focus', async () => {
          await ui.type('x'.repeat(refundReasonLimit - 1));
          await ui.field.pressSequentially('yz');
          expect((await ui.field.inputValue()).length, 'the field stops at 500').toBe(refundReasonLimit);
          await ui.close.click();
          await expect(ui.dialog).toBeHidden();
          await ui.open();
          await kPage.page.keyboard.press('Escape');
          await expect(ui.dialog).toBeHidden();
          await expect(ui.requestButton, 'focus returns to the trigger').toBeFocused();
          expect(commands.sent('submit'), 'still no submit request').toBe(0);
        });

        await test.step('the API refuses a submit on an uncollected Order with 409 and writes nothing; U1 is unchanged after a reload', async () => {
          await expectError(await refundApi(kSession).submit(u1.orderId, submitBody({ reason: syntheticRefundReason() })),
            409, 'STALE_UPDATE');
          expect(refundRows(u1.trackingNumber).length, 'no row for U1').toBe(0);
          await openCustomerOrder(kPage.page, u1, { paid: null, canRequestRefund: false });
          await expect(ui.requestButton).toHaveCount(0);
        });

        await test.step('M\'s staff detail of U1 has no Refund section and no Review refund', async () => {
          await openCollectionDetail(m.page, u1, uncollectedPaymentExpectation);
          const refund = staffRefundUi(m.page);
          await expect(refund.anyReview).toHaveCount(0);
          await expect(refund.main).not.toContainText(refundCopy.open);
          await expect(refund.main).not.toContainText(refundCopy.completed);
          expect(await findRefund(mSession, u1.trackingNumber), 'U1 is not under Refunds').toBeNull();
        });

        await test.step('the guest tracks GU: no Paid row, no button; the guest API submit is 409 and writes nothing', async () => {
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          await trackWithRefund(gPage, gu, { paid: null, canRequestRefund: false });
          await guestUi.expectNoPaid();
          await expect(guestUi.requestButton).toHaveCount(0);
          const api2 = trackingApi(http);
          const opened = await api2.lookup({ trackingNumber: gu.trackingNumber, password: gu.password });
          expect(opened.status(), 'positive control: the lookup opens GU for the API').toBe(204);
          await expectError(await guestRefundApi(http).submit(submitBody({ reason: syntheticRefundReason() })), 409, 'STALE_UPDATE');
          expect(refundRows(gu.trackingNumber).length, 'no row for GU').toBe(0);
        });

        await test.step('nothing was written for any of the four Orders', async () => {
          expectSame([u1, u2, a, gu].map((order) => refundRows(order.trackingNumber).length), rowsBefore, 'no refund row');
        });
      } finally {
        await http.dispose();
        await guest.close();
        await kPage.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-35-04 excess cash opens a staff request that the customer\'s ask returns', () => {
  test('E2E-35-04 recording excess opens a pending request; K\'s stale submit returns it; after approval Void is hidden and refused',
    t5('@regression', '@cross-42-35'), async ({ browser, actors, api }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Refund excess');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const a = await staffContext(browser, 'admin');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      const e = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
      const payable = e.amount;
      const excess = '4.00';
      const withExcess = moneySum(payable, excess);
      const customerReason = syntheticRefundReason();
      const staffReason = syntheticDecisionReason();
      const note = syntheticCollectionNote();
      const kPage = await userContext(browser, k, null);
      const ui = refundRequestUi(kPage.page);
      const mCollection = collectionUi(m.page);
      const mRefund = staffRefundUi(m.page);
      const aRefund = staffRefundUi(a.page);
      const excessEntry = pendingExcess(excess);
      let requestedAt = '';
      try {
        await test.step('K opens E and types a reason in the dialog without submitting', async () => {
          await openCustomerOrder(kPage.page, e, { paid: payable, canRequestRefund: true });
          await ui.open();
          await ui.type(customerReason);
        });

        await test.step('M voids E\'s collection (API) and records P + 4.00 with a note in the browser: an excess request opens', async () => {
          await expectCollectionAnswer(await collectionApi(mSession).void(e.orderId,
            voidBody({ version: orderVersion(e.trackingNumber), reason: syntheticVoidReason() })), e,
          { entries: 1, voided: 1, refund: refundCheck({ refundable: '0.00' }) });
          await openCollectionDetail(m.page, e, { entries: 1, voided: 1, refund: refundCheck({ refundable: '0.00' }) });
          await mCollection.openRecord(e.trackingNumber);
          await mCollection.fillRecord({ amount: withExcess });
          const answer = await mCollection.record({ note });
          await expectCollectionAnswer(answer, e, collectedExpectation(payable, withExcess, {
            entries: 2, voided: 1, actor: m.user.username, note,
            refund: refundCheck({ openRefund: excess, refundable: payable, refunds: [excessEntry] }),
          }));
          await expect(mCollection.recordedNotice).toBeVisible();
        });

        await test.step('K presses Submit on the stale dialog: 200 carries the excess request; the dialog closes, the stale alert shows', async () => {
          const answer = submitResponseWhere(kPage.page);
          await ui.submitButton.click();
          const view = await expectAccountRefundAnswer(await answer, e, {
            paid: withExcess, canRequestRefund: false, refund: { state: 'REQUESTED', reason: null },
          });
          requestedAt = view.refund!.requestedAt;
          await expect(ui.dialog).toBeHidden();
          await expect(ui.staleAlert).toBeVisible();
          await expect(ui.chipRequested).toBeVisible();
          await expect(ui.anyYourReason, 'the excess request has no customer reason').toHaveCount(0);
          expectSame(refundRows(e.trackingNumber).map((row) => row.source), ['COLLECTION_EXCESS'], 'no CUSTOMER row was written');
        });

        await test.step('M shows E in the Refunds tab; E\'s staff Refund section reads "Excess cash" with no customer reason', async () => {
          const queue = queueUi(m.page);
          await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
          await queue.selectTab('REFUNDS');
          await showRefundRow(m.page, mSession, e.trackingNumber);
          const opened = staffDetailResponseWhere(m.page);
          await queue.rowLink(e.trackingNumber).click();
          await expectStaffDetailResponse(await opened, storedOrderOf(e.trackingNumber), {
            id: e.orderId, version: orderVersion(e.trackingNumber),
            payment: collectedExpectation(payable, withExcess, {
              entries: 2, voided: 1, refund: refundCheck({ openRefund: excess, refundable: payable, refunds: [excessEntry] }),
            }),
          });
          await mRefund.expectTotals({ completed: '0.00', open: excess, refundable: payable });
          await expect(mRefund.sourceLabel('COLLECTION_EXCESS')).toBeVisible();
          await expect(mRefund.main).not.toContainText(customerReason);
        });

        await test.step('K reloads, then asks again through the API: the same request comes back, no second row', async () => {
          await openCustomerOrder(kPage.page, e, {
            paid: withExcess, canRequestRefund: false, refund: { state: 'REQUESTED', reason: null, requestedAt },
          });
          await ui.expectPaid(withExcess);
          await expect(ui.chipRequested).toBeVisible();
          await expect(ui.anyYourReason).toHaveCount(0);
          await expect(ui.requestButton).toHaveCount(0);
          await accountSender(kSession)(e, syntheticRefundReason(), {
            paid: withExcess, canRequestRefund: false, refund: { state: 'REQUESTED', reason: null, requestedAt },
          });
          expect(refundRows(e.trackingNumber).length, 'still one row').toBe(1);
        });

        await test.step('A approves the excess request for 4.00; K sees "Refund approved · ৳4.00, not sent yet"', async () => {
          await openCollectionDetail(a.page, e, collectedExpectation(payable, withExcess, {
            entries: 2, voided: 1, refund: refundCheck({ openRefund: excess, refundable: payable, refunds: [excessEntry] }),
          }));
          await aRefund.openReview();
          await aRefund.fillReview({ outcome: 'APPROVE', amount: excess, reason: staffReason });
          const answered = reviewResponseWhere(a.page);
          await aRefund.approveButton(excess).click();
          await expectStaffDetailResponse(await answered, storedOrderOf(e.trackingNumber), {
            id: e.orderId, version: orderVersion(e.trackingNumber),
            payment: collectedExpectation(payable, withExcess, {
              entries: 2, voided: 1,
              refund: refundCheck({
                openRefund: excess, refundable: payable,
                refunds: [{
                  source: 'COLLECTION_EXCESS', state: 'APPROVED', requestedAmount: excess, customerReason: null,
                  approvedAmount: excess, decisionReason: staffReason, decidedBy: a.user.username,
                }],
              }),
            }),
          });
          await openCustomerOrder(kPage.page, e, {
            paid: withExcess, canRequestRefund: false, refund: { state: 'APPROVED', amount: excess, reason: null, requestedAt },
          });
          await expect(ui.chipApproved(excess)).toBeVisible();
        });

        const approved = {
          entries: 2, voided: 1, actor: m.user.username, note,
          refund: refundCheck({
            openRefund: excess, refundable: payable,
            refunds: [{
              source: 'COLLECTION_EXCESS' as const, state: 'APPROVED' as const, requestedAmount: excess, approvedAmount: excess,
              decisionReason: staffReason, decidedBy: a.user.username,
            }],
          }),
        };
        await test.step('M reloads: no Void collection, the muted Void line, "COD · collected"; the API void is refused with 400', async () => {
          await openCollectionDetail(m.page, e, collectedExpectation(payable, withExcess, approved), { reload: true });
          await mCollection.openPayment();
          await expect(mCollection.voidButton).toHaveCount(0);
          await expect(mRefund.voidLine).toBeVisible();
          await expect(mCollection.chip('COLLECTED')).toBeVisible();
          const version = orderVersion(e.trackingNumber);
          const rows = collectionRows(e.trackingNumber).length;
          await expectError(await collectionApi(mSession).void(e.orderId, voidBody({ version, reason: syntheticVoidReason() })),
            400, 'INVALID_REQUEST');
          expect(orderVersion(e.trackingNumber), 'the refused void wrote nothing').toBe(version);
          expect(collectionRows(e.trackingNumber).length, 'no collection row changed').toBe(rows);
        });

        await test.step('the database holds one APPROVED excess request, one active and one voided collection', async () => {
          expectSame(refundRows(e.trackingNumber).map((row) => [row.source, row.state, row.approvedAmount]),
            [['COLLECTION_EXCESS', 'APPROVED', excess]], 'one approved excess request');
          expectSame(collectionRows(e.trackingNumber).map((row) => row.voided).sort(), [false, true], 'one active, one voided');
          expectSame(refundEventCounts(e.trackingNumber), { REFUND_APPROVED: 1 },
            'no notice for the excess request\'s opening (Q18), one for its approval');
        });
      } finally {
        await kPage.context.close();
        await a.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-35-05 voiding a mistaken excess withdraws its pending request', () => {
  test('E2E-35-05 M records P x 10, voids it, records P: the request is withdrawn and K may ask',
    t5('@cross-42-35'), async ({ browser, actors, api }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Refund withdraw');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const f = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
      const payable = storedOrderOf(f.trackingNumber).originalTotal;
      const mistaken = moneyTimes(payable, 10);
      const excess = moneyDifference(mistaken, payable);
      const note = syntheticCollectionNote();
      const collection = collectionUi(m.page);
      const refund = staffRefundUi(m.page);
      const kPage = await userContext(browser, k, null);
      const ui = refundRequestUi(kPage.page);
      const withdrawn = { source: 'COLLECTION_EXCESS' as const, state: 'WITHDRAWN' as const, requestedAmount: excess };
      try {
        await test.step('M records P x 10 with a note (API): a pending excess request lists F under Refunds', async () => {
          await expectCollectionAnswer(await collectionApi(mSession).record(f.orderId, recordBody({
            version: orderVersion(f.trackingNumber), amount: mistaken, collectedAt: minuteFloor(deliveredAt(f.trackingNumber)), note,
          })), f, collectedExpectation(payable, mistaken, {
            actor: m.user.username, note,
            refund: refundCheck({ openRefund: excess, refundable: payable, refunds: [pendingExcess(excess)] }),
          }));
          expect(await findRefund(mSession, f.trackingNumber), 'F is under Refunds').not.toBeNull();
        });

        await test.step('M voids the collection with a reason in the browser: F leaves the tab and the entry is Withdrawn', async () => {
          await openCollectionDetail(m.page, f, collectedExpectation(payable, mistaken, {
            actor: m.user.username, note,
            refund: refundCheck({ openRefund: excess, refundable: payable, refunds: [pendingExcess(excess)] }),
          }));
          await collection.openPayment();
          await collection.openVoid();
          const answer = await collection.void(syntheticVoidReason());
          await expectCollectionAnswer(answer, f, {
            entries: 1, voided: 1, refund: refundCheck({ refundable: '0.00', refunds: [withdrawn] }),
          });
          expect(await absentFromRefunds(mSession, f.trackingNumber), 'withdrawn: gone from Refunds').toBe(true);
          await expect(refund.refundChip(refundCopy.chipWithdrawn)).toBeVisible();
          await refund.expectTotals({ completed: '0.00', open: '0.00', refundable: '0.00' });
        });

        await test.step('M records P again: no new request', async () => {
          await collection.openRecord(f.trackingNumber);
          const answer = await collection.record({ amount: payable });
          await expectCollectionAnswer(answer, f, collectedExpectation(payable, payable, {
            entries: 2, voided: 1, actor: m.user.username,
            refund: refundCheck({ refundable: payable, refunds: [withdrawn] }),
          }));
          expect(await absentFromRefunds(mSession, f.trackingNumber), 'still not under Refunds').toBe(true);
        });

        await test.step('K sees the Paid row, no refund chip and Request a refund', async () => {
          await openCustomerOrder(kPage.page, f, { paid: payable, canRequestRefund: true });
          await ui.expectPaid(payable);
          await expect(ui.anyChip).toHaveCount(0);
          await expect(ui.requestButton).toBeVisible();
        });

        await test.step('the database holds one WITHDRAWN request, two collection rows (one voided) and no notice', async () => {
          expectSame(refundRows(f.trackingNumber).map((row) => [row.source, row.state]), [['COLLECTION_EXCESS', 'WITHDRAWN']],
            'one withdrawn request');
          expectSame(collectionRows(f.trackingNumber).map((row) => row.voided), [true, false], 'a voided and an active row');
          expectSame(refundEventCounts(f.trackingNumber), {}, 'no refund notice');
        });
      } finally {
        await kPage.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-35-16 a rejection that opens the excess request shows the earlier reason', () => {
  test('E2E-35-16 after M rejects, K and the guest see "Refund requested" and the earlier-rejection line; approval removes it',
    t5('@cross-30-35', '@cross-42-35'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Refund earlier');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      const excess = '4.00';
      const first = 'Synthetic: first line of the staff reason';
      const second = 'second line of the staff reason';
      const staffReason = `${first}\n${second}`;
      const f = await plainOrder(api, k, products);
      const g4 = await guestReviewOrder(playwright, 'plain', products);
      const http = await playwright.request.newContext({ baseURL: apiUrl });
      const kPage = await userContext(browser, k, null);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      const gPage = await guest.newPage();
      const ui = refundRequestUi(kPage.page);
      const guestUi = refundRequestUi(gPage);
      const refund = staffRefundUi(m.page);
      try {
        const fMade = await outlivedRequest(mSession, f, d1, accountSender(kSession), { excess, actor: m.user.username });
        const opened = await trackingApi(http).lookup({ trackingNumber: g4.trackingNumber, password: g4.password });
        expect(opened.status(), 'positive control: the lookup opens G4 for the API').toBe(204);
        const gMade = await outlivedRequest(mSession, g4, d1, guestSender(http), { excess, actor: m.user.username });
        const payable = fMade.payable;
        const withExcess = moneySum(payable, excess);
        await settledGoto(gPage, guestTrackingRoutes.formPage);
        await trackWithRefund(gPage, g4, {
          paid: withExcess, canRequestRefund: false, refund: { state: 'REQUESTED', reason: gMade.reason },
        });

        const rejectFrom = async (order: typeof f, made: { reason: string }) => {
          await openCollectionDetail(m.page, order, collectedExpectation(payable, withExcess, {
            entries: 2, voided: 1, refund: refundCheck({
              openRefund: payable, refundable: excess, minApproval: excess, refunds: [pendingCustomer(payable, made.reason)],
            }),
          }));
          await refund.openReview();
          await refund.fillReview({ outcome: 'REJECT', reason: staffReason });
          await expect(refund.hint(refundCopy.rejectOpensExcess(excess)), 'the Reject choice announces the excess request')
            .toBeVisible();
          const answered = reviewResponseWhere(m.page);
          await refund.rejectButton.click();
          await expectStaffDetailResponse(await answered, storedOrderOf(order.trackingNumber), {
            id: order.orderId, version: orderVersion(order.trackingNumber),
            payment: collectedExpectation(payable, withExcess, {
              entries: 2, voided: 1,
              refund: refundCheck({
                openRefund: excess, refundable: payable,
                refunds: [
                  {
                    source: 'CUSTOMER', state: 'REJECTED', requestedAmount: payable, customerReason: made.reason,
                    decisionReason: staffReason, decidedBy: m.user.username,
                  },
                  pendingExcess(excess),
                ],
              }),
            }),
          });
          await expect(refund.earlierRequests(1)).toBeVisible();
          await expect(refund.sourceLabel('COLLECTION_EXCESS')).toBeVisible();
          await expect(refund.refundChip(refundCopy.chipToReview)).toBeVisible();
        };

        await test.step('(1) M rejects F: the hint announces the excess request; the section shows it and "Earlier requests (1)"', async () => {
          await rejectFrom(f, fMade);
        });

        await test.step('(2) K reloads F: "Refund requested", the earlier-rejection line with the line feed kept, no rejected chip', async () => {
          await openCustomerOrder(kPage.page, f, {
            paid: withExcess, canRequestRefund: false,
            refund: { state: 'REQUESTED', reason: null, earlierRejectionReason: staffReason },
          });
          await expect(ui.chipRequested).toBeVisible();
          await expect(ui.anyYourReason).toHaveCount(0);
          await expect(ui.earlierLine(first)).toBeVisible();
          expect(await ui.anyEarlierLine.innerText(), 'the literal text, line feed kept').toContain(`${first}\n${second}`);
          await expect(ui.chipRejected).toHaveCount(0);
          await expect(ui.requestButton).toHaveCount(0);
        });

        await test.step('(3) the same on G4: M rejects; the guest page reloads with the same chip and line, and no staff data', async () => {
          await rejectFrom(g4, gMade);
          await reloadGuestOrder(gPage, g4, {
            paid: withExcess, canRequestRefund: false,
            refund: { state: 'REQUESTED', reason: null, earlierRejectionReason: staffReason },
          });
          await expect(guestUi.chipRequested).toBeVisible();
          await expect(guestUi.earlierLine(first)).toBeVisible();
          await expect(guestUi.chipRejected).toHaveCount(0);
          expect(holdsAny(await guestUi.main.innerText(), [m.user.username, 'Review refund']), 'no staff data on the guest page')
            .toBe(false);
        });

        await test.step('(4) M approves F\'s excess request for 4.00 (API); K reloads: "Refund approved", the earlier line is gone', async () => {
          await expectStaffDetailResponse(await refundApi(mSession).review(f.orderId, reviewBody({
            version: orderVersion(f.trackingNumber), outcome: 'APPROVE', amount: excess, reason: syntheticDecisionReason(),
          })), storedOrderOf(f.trackingNumber), {
            id: f.orderId, version: orderVersion(f.trackingNumber),
            payment: collectedExpectation(payable, withExcess, {
              entries: 2, voided: 1,
              refund: refundCheck({
                openRefund: excess, refundable: payable,
                refunds: [
                  {
                    source: 'CUSTOMER', state: 'REJECTED', requestedAmount: payable, customerReason: fMade.reason,
                    decisionReason: staffReason, decidedBy: m.user.username,
                  },
                  {
                    source: 'COLLECTION_EXCESS', state: 'APPROVED', requestedAmount: excess, approvedAmount: excess,
                    decidedBy: m.user.username,
                  },
                ],
              }),
            }),
          });
          await openCustomerOrder(kPage.page, f, {
            paid: withExcess, canRequestRefund: false, refund: { state: 'APPROVED', amount: excess, reason: null },
          });
          await expect(ui.chipApproved(excess)).toBeVisible();
          await expect(ui.anyEarlierLine).toHaveCount(0);
        });

        await test.step('the database holds a rejected customer request then an excess request for each Order; the events match', async () => {
          expectSame(refundRows(f.trackingNumber).map((row) => [row.source, row.state]),
            [['CUSTOMER', 'REJECTED'], ['COLLECTION_EXCESS', 'APPROVED']], 'F');
          expectSame(refundRows(g4.trackingNumber).map((row) => [row.source, row.state]),
            [['CUSTOMER', 'REJECTED'], ['COLLECTION_EXCESS', 'PENDING_REVIEW']], 'G4');
          expectSame(refundEventCounts(f.trackingNumber), { REFUND_REQUESTED: 1, REFUND_REJECTED: 1, REFUND_APPROVED: 1 }, 'F events');
          expectSame(refundEventCounts(g4.trackingNumber), { REFUND_REQUESTED: 1, REFUND_REJECTED: 1 },
            'G4 events: no notice for the excess request\'s opening');
        });
      } finally {
        await http.dispose();
        await guest.close();
        await kPage.context.close();
        await m.context.close();
      }
    });
});
