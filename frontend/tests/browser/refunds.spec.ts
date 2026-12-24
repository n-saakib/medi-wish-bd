import { readFileSync, statSync } from 'node:fs';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { recordPage, storedText } from './accountRecoverySupport';
import { ApiSession, apiStaff, apiSuperAdmin, changeRole, expectError, findUser, readUserRoles } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, test } from './cartSupport';
import { syntheticRecipient } from './checkoutSupport';
import {
  collectedExpectation, collectionApi, collectionRows, collectionUi, countCollectionCommands, deliveredAt,
  expectCollectionAnswer, isCollectionRequest, minuteFloor, moneyDifference, moneySum, openCollectionDetail, queueTabOrder,
  recordBody, syntheticCollectionNote, syntheticVoidReason, voidBody,
} from './codCollectionSupport';
import { deliveredOrder } from './deliveryOutcomeSupport';
import { answeredWhere, deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { guestTrackingRoutes } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { expectSame, holdsAny } from './orderHistorySupport';
import { accentColour, encodedForms } from './profileSupport';
import {
  absentFromRefunds, accountSender, approvedPayment, approvedRefund, collectedMoney, collectedPaymentExpectation,
  countRefundCommands, dhakaDay, expectAccountRefundAnswer, expectGuestRefundAnswer, findRefund, isRefundRecordRequest,
  isRefundReviewRequest, logExcess, logSecretAmount, openCustomerOrder, outlivedRequest, pendingCustomer, pendingExcess,
  recordedRows, recordRefundUi, refundableOrder, refundApi, refundCheck, refundCopy, refundEventCounts, refundReasonLimit,
  refundRecordBody, refundRequestUi, refundRoutes, refundRows, reloadGuestOrder, reviewBody, reviewResponseWhere,
  seedRecordProducts, showRefundRow, staffRefundUi, submitResponseWhere, syntheticDecisionReason, syntheticRefundReason,
  syntheticRefundReference, trackWithRefund,
} from './refundSupport';
import {
  expectStaffDetailResponse, expectStaffError, orderEventCounts, orderVersion, queueUi, staffDetailResponseWhere,
  staffOrderRoutes, staffOrdersCopy, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, injection, watchForInjection } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, frontendUrl } from './testApi';

/**
 * Asking for, reviewing and protecting refunds against the real jar, PostgreSQL and the built Next server. Staff queues
 * are global, so each case names its Orders by Tracking Number; each DeliveryPerson is fresh. No Tracking Number, id,
 * password, recipient, amount or reason is written to a title or message. No bare `page.reload()` or `page.goto()`:
 * the page objects and `settledGoto` wait for the network first.
 */

/** `encodedForms` plus the JSON-escaped form, so markup is still found in an answer body or a log line. */
const scanForms = (value: string): string[] => [...encodedForms(value), JSON.stringify(value).slice(1, -1)];

/** The Order routes whose every answer is `no-store`. */
const orderAnswer = /^\/api\/(delivery\/orders|staff\/orders|user\/me\/orders|guest-orders)(\/|$)/;
const widths = [375, 1280] as const;

/** The staff `payment` of an Order collected at `payable` with the refund keys `refund` describes. */
const collectedPayment = (payable: string, refund: Parameters<typeof refundCheck>[0]) =>
  ({ state: 'COLLECTED' as const, collected: payable, entries: 1, refund: refundCheck(refund) });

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

/** Waits for the status line of `requestId` and returns the log since `offset`. */
async function logSince(offset: number, requestId: string): Promise<string> {
  let slice = '';
  await expect.poll(() => {
    slice = completeLogLines(readFileSync(apiLogPath).subarray(offset).toString('utf8'));
    return hasStatusLog(slice, requestId, 200);
  }, { message: 'the API log has the submit status line', timeout: 10_000 }).toBe(true);
  return slice;
}

/** What a refused command must never change: the collected money, the version, the refund rows and the notices. */
function untouched(trackingNumber: string) {
  return {
    money: collectedMoney(trackingNumber), version: orderVersion(trackingNumber), rows: refundRows(trackingNumber),
    recorded: recordedRows(trackingNumber), events: orderEventCounts(trackingNumber),
  };
}

/** The body of an error answer without its `requestId`, so two refusals can be compared. */
async function strip(response: { json(): Promise<unknown> }): Promise<Record<string, unknown>> {
  const { requestId, ...rest } = await response.json() as Record<string, unknown>;
  expect(typeof requestId, 'a correlation id').toBe('string');
  return rest;
}

function outlineColour(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).outlineColor);
}

function focusInside(dialog: Locator): Promise<boolean> {
  return dialog.evaluate((element) => element.contains(document.activeElement));
}

async function expectFocusTrapped(page: Page, dialog: Locator, presses = 8): Promise<void> {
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

test('E2E-35-01 K asks for a refund, M approves less from the Refunds tab, K sees it; reasons stay private', {
  tag: ['@t35', '@t35-T5', '@t35-T6', '@t35-T7', '@smoke', '@security', '@cross-26-35', '@cross-33-35', '@cross-34-35',
    '@cross-42-35'],
}, async ({ browser, actors, api }) => {
  test.setTimeout(420_000);
  const logOffset = statSync(apiLogPath).size;
  const admin = await actors('admin');
  const products = await seedReviewProducts(admin, 'Refund journey', { flagged: '26.00', plain: '250.00' });
  const k = await registerThroughApi(api);
  const d1 = await deliveryPerson(api);
  const m = await staffContext(browser, 'moderator');
  const mSession = await ApiSession.signIn(m.user);
  const [ra, re] = [syntheticRecipient({ addressLine: `${injection.categoryName} Road 7` }), syntheticRecipient()];
  const a = await refundableOrder(mSession, await plainOrder(api, k, products, ra), d1);
  const payable = logSecretAmount(a.amount);
  const partial = moneyDifference(payable, '10.00');
  const withExcess = logSecretAmount(moneySum(payable, logExcess));
  const e = await refundableOrder(mSession, await plainOrder(api, k, products, re), d1,
    { amount: withExcess, note: 'Synthetic: counted twice' });
  const reason = `${injection.categoryName} ${syntheticRefundReason()}`;
  const staffReason = `${injection.categoryName} ${syntheticDecisionReason()}`;
  const before = {
    money: collectedMoney(a.trackingNumber), version: orderVersion(a.trackingNumber),
    events: orderEventCounts(a.trackingNumber),
  };
  const kPage = await userContext(browser, k, null);
  const ui = refundRequestUi(kPage.page);
  const kRecorded = recordPage(kPage.page);
  const mRecorded = recordPage(m.page);
  const caching = recordOrderCaching([m.context, kPage.context]);
  const mWatch = watchForInjection(m.page);
  const kWatch = watchForInjection(kPage.page);
  const requests = countRefundCommands(kPage.page);
  const titles: string[] = [];
  const stored: string[] = [];
  const keep = async (seen: Page): Promise<void> => {
    titles.push(await seen.title());
    stored.push(await storedText(seen));
  };
  let requestedAt = '';
  let requestId = '';
  try {
    await test.step('K opens the Order: the Paid row and Request a refund; the dialog has no amount field', async () => {
      await openCustomerOrder(kPage.page, a, { paid: payable, canRequestRefund: true });
      await ui.expectPaid(payable);
      await expect(ui.anyChip, 'no refund chip yet').toHaveCount(0);
      await ui.open();
      await expect(ui.dialog.getByLabel(/^Amount/), 'the customer names no amount (Q1)').toHaveCount(0);
      await expect(ui.field).toHaveAttribute('maxlength', String(refundReasonLimit));
    });

    await test.step('K types a markup reason and presses Submit: "Refund requested", "Your reason" as text, no button', async () => {
      const answer = await ui.submit(reason);
      requestId = answer.headers()['x-request-id'] ?? '';
      expect(answer.headers()['cache-control'], 'the submit answer is no-store').toMatch(/no-store/);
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
      await kWatch.assertInert();
      await keep(kPage.page);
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

    await test.step('the Refund section shows the totals, the source and the reason as text; Review refund is the action', async () => {
      await refund.expectTotals({ completed: '0.00', open: payable, refundable: '0.00' });
      await expect(refund.sourceLabel('CUSTOMER')).toBeVisible();
      await expect(refund.reasonText(reason)).toBeVisible();
      await expect(refund.refundChip(refundCopy.chipToReview)).toBeVisible();
      await expect(refund.reviewButton).toBeVisible();
      await expect(refund.ownOrderLine, 'M did not place the Order').toHaveCount(0);
      await expect(recordRefundUi(m.page).anyRecord, 'nothing is approved yet, so there is nothing to record').toHaveCount(0);
      await mWatch.assertInert();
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

    const approvedEntry = {
      source: 'CUSTOMER' as const, state: 'APPROVED' as const, requestedAmount: payable, customerReason: reason,
      approvedAmount: partial, decisionReason: staffReason, decidedBy: m.user.username,
    };
    const approved = collectedPayment(payable, { openRefund: partial, refundable: '10.00', refunds: [approvedEntry] });
    await test.step('M approves: the answer, the entry, the totals; no Refunded wording', async () => {
      const answered = reviewResponseWhere(m.page);
      await refund.approveButton(partial).click();
      const answer = await answered;
      expect(answer.headers()['cache-control'], 'the review answer is no-store').toMatch(/no-store/);
      await expectStaffDetailResponse(answer, storedOrderOf(a.trackingNumber),
        { id: a.orderId, version: orderVersion(a.trackingNumber), payment: approved });
      await expect(refund.dialog).toBeHidden();
      expect(await absentFromRefunds(mSession, a.trackingNumber), 'decided: gone from Refunds').toBe(true);
    });

    await test.step('after a reload the detail shows Approved by M, no Void collection and no Refunded wording', async () => {
      await openCollectionDetail(m.page, a, approved, { reload: true });
      await refund.expectTotals({ completed: '0.00', open: partial, refundable: '10.00' });
      await expect(refund.refundChip(refundCopy.chipApprovedStaff)).toBeVisible();
      await expect(refund.main).toContainText(m.user.username);
      await expect(refund.main).toContainText(staffReason);
      await expect(refund.reviewButton, 'decided: nothing left to review').toHaveCount(0);
      await collectionUi(m.page).openPayment();
      await expect(refund.voidButton, 'an approval blocks Void').toHaveCount(0);
      await expect(refund.voidLine).toBeVisible();
      await expect(refund.chip('COLLECTED')).toBeVisible();
      await expect(recordRefundUi(m.page).recordButton, 'an approved entry offers Record refund sent').toBeVisible();
      await expect(refund.main).not.toContainText(/Mark as refunded/);
      await expect(refund.main).not.toContainText(/\bRefunded\b/);
      await mWatch.assertInert();
      await keep(m.page);
    });

    await test.step('K reloads: "Refund approved · ৳X, not sent yet", their reason, the Paid row, no staff reason or reviewer', async () => {
      await openCustomerOrder(kPage.page, a, {
        paid: payable, canRequestRefund: false, refund: { state: 'APPROVED', amount: partial, reason, requestedAt },
      });
      await expect(ui.chipApproved(partial)).toBeVisible();
      await expect(ui.yourReason(reason)).toBeVisible();
      await ui.expectPaid(payable);
      await expect(ui.requestButton, 'an approved request stays open (Q16)').toHaveCount(0);
      const text = await ui.main.innerText();
      expect(holdsAny(text, [staffReason, m.user.username]), 'no staff reason or reviewer name on the page').toBe(false);
      expect(/\bRefunded\b/.test(text), 'never "Refunded"').toBe(false);
      await kWatch.assertInert();
      await keep(kPage.page);
    });

    await test.step('D1\'s review is 403; one APPROVED row by M; the collected money is unchanged; the version moved by 2', async () => {
      await expectStaffError(await refundApi(d1.session).review(a.orderId, reviewBody({
        version: orderVersion(a.trackingNumber), outcome: 'APPROVE', amount: partial, reason: syntheticDecisionReason(),
      })), 403, 'ACCESS_DENIED');
      await kRecorded.settled();
      expect(kRecorded.calls.some((call) => call.text !== ''), 'positive control: K read JSON answers').toBe(true);
      expect(holdsAny(kRecorded.calls.map((call) => call.text).join('\n'), [...scanForms(staffReason), m.user.username]),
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

    await test.step('E\'s excess request shows to K and to M', async () => {
      await openCustomerOrder(kPage.page, e, {
        paid: withExcess, canRequestRefund: false, refund: { state: 'REQUESTED', reason: null },
      });
      await expect(ui.chipRequested).toBeVisible();
      await keep(kPage.page);
      await openCollectionDetail(m.page, e, collectedPaymentExpectation(payable, withExcess));
      await keep(m.page);
      await mWatch.assertInert();
      await kWatch.assertInert();
    });

    const values = [a.trackingNumber, e.trackingNumber, ra.recipientName, ra.mobile, ra.addressLine, re.recipientName,
      k.email, reason, staffReason, payable, partial, logExcess, withExcess].flatMap(scanForms);
    await test.step('no value in a URL, title, stored text or console line; every Order answer no-store', async () => {
      await kRecorded.settled();
      await mRecorded.settled();
      const all = [mRecorded, kRecorded];
      expect(holdsAny(all.flatMap((recorded) => recorded.urls).join('\n'), values), 'no value in a URL').toBe(false);
      expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
      expect(holdsAny(stored.join('\n'), values), 'no value in storage or cookies').toBe(false);
      expect(holdsAny(all.flatMap((recorded) => recorded.console).join('\n'), values), 'no value in the console').toBe(false);
      expect(caching.length > 0, 'positive control: Order reads were recorded').toBe(true);
      for (const answer of caching) {
        expect(answer.cacheControl, `an ${answer.path.match(orderAnswer)?.[1]} answer is no-store`).toBe('no-store');
      }
    });

    await test.step('the API log holds the submit status line and none of the values', async () => {
      expect(holdsAny(await logSince(logOffset, requestId), values), 'the log holds no Order value, reason or log-secret amount')
        .toBe(false);
    });
  } finally {
    await kPage.context.close();
    await m.context.close();
  }
});

test('E2E-35-02 the guest asks, A rejects with a reason, the guest reads it after a reload and asks again',
  { tag: ['@t35', '@t35-T5', '@t35-T6', '@security', '@cross-08-35', '@cross-30-35'] },
  async ({ browser, actors, api, playwright }) => {
    test.setTimeout(420_000);
    const logOffset = statSync(apiLogPath).size;
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Refund guest', { flagged: '26.00', plain: '250.00' });
    const d1 = await deliveryPerson(api);
    const a = await staffContext(browser, 'admin');
    const aSession = await ApiSession.signIn(a.user);
    const rg = syntheticRecipient();
    const g = await guestReviewOrder(playwright, 'plain', products, rg);
    const collected = await refundableOrder(aSession, g, d1);
    const payable = logSecretAmount(collected.amount);
    const [first, second] = [`${injection.categoryName} ${syntheticRefundReason()}`,
      `${injection.categoryName} ${syntheticRefundReason()}`];
    const staffReason = `${injection.categoryName} ${syntheticDecisionReason()}`;
    const before = { money: collectedMoney(g.trackingNumber), version: orderVersion(g.trackingNumber) };
    const guest = await browser.newContext({ baseURL: frontendUrl });
    const gPage = await guest.newPage();
    const ui = refundRequestUi(gPage);
    const refund = staffRefundUi(a.page);
    const guestRecorded = recordPage(gPage);
    const staffRecorded = recordPage(a.page);
    const caching = recordOrderCaching([a.context, guest]);
    const guestWatch = watchForInjection(gPage);
    const staffWatch = watchForInjection(a.page);
    const titles: string[] = [];
    const stored: string[] = [];
    const keep = async (seen: Page): Promise<void> => {
      titles.push(await seen.title());
      stored.push(await storedText(seen));
    };
    let requestId = '';
    try {
      await test.step('the guest tracks G, sees the Paid row and Request a refund, asks and sees the reason as text', async () => {
        await settledGoto(gPage, guestTrackingRoutes.formPage);
        await trackWithRefund(gPage, g, { paid: payable, canRequestRefund: true });
        await ui.expectPaid(payable);
        await ui.open();
        const answer = await ui.submit(first);
        requestId = answer.headers()['x-request-id'] ?? '';
        expect(answer.headers()['cache-control'], 'the submit answer is no-store').toMatch(/no-store/);
        await expectGuestRefundAnswer(answer, g, {
          paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason: first },
        });
        await expect(ui.chipRequested).toBeVisible();
        await expect(ui.yourReason(first)).toBeVisible();
        await guestWatch.assertInert();
        await keep(gPage);
      });

      await test.step('after a reload the guest still sees the request', async () => {
        await reloadGuestOrder(gPage, g, { paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason: first } });
        await expect(ui.chipRequested).toBeVisible();
        await expect(ui.requestButton).toHaveCount(0);
      });

      await test.step('A opens G, sees the reason as text, chooses Reject with a markup reason and presses Reject request', async () => {
        await openCollectionDetail(a.page, g, collectedPayment(payable, {
          openRefund: payable, refundable: '0.00', refunds: [pendingCustomer(payable, first)],
        }));
        await expect(refund.reasonText(first)).toBeVisible();
        await refund.openReview();
        await refund.fillReview({ outcome: 'REJECT', reason: staffReason });
        await expect(refund.amount, 'a rejection has no amount').toHaveCount(0);
        await expect(refund.dialog.getByText(refundCopy.reasonHintReject)).toBeVisible();
        await expect(refund.rejectButton).toBeVisible();
        const answered = reviewResponseWhere(a.page);
        await refund.rejectButton.click();
        const answer = await answered;
        expect(answer.headers()['cache-control'], 'the review answer is no-store').toMatch(/no-store/);
        await expectStaffDetailResponse(answer, storedOrderOf(g.trackingNumber), {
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
        await staffWatch.assertInert();
        await keep(a.page);
      });

      await test.step('the guest reloads: "Refund not approved", "Our reason" as text, and Request a refund is back', async () => {
        await reloadGuestOrder(gPage, g, {
          paid: payable, canRequestRefund: true, refund: { state: 'REJECTED', reason: first, decisionReason: staffReason },
        });
        await expect(ui.chipRejected).toBeVisible();
        await expect(ui.ourReason(staffReason)).toBeVisible();
        await expect(ui.requestButton).toBeVisible();
        const text = await ui.main.innerText();
        expect(holdsAny(text, [a.user.username, 'Review refund']), 'no staff data on the guest page (FR-TRACK-06)').toBe(false);
        await guestWatch.assertInert();
        await keep(gPage);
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
        await staffWatch.assertInert();
        await guestWatch.assertInert();
        await keep(a.page);
        await keep(gPage);
      });

      await test.step('the database holds a rejected and a pending request, no excess row; the money is unchanged', async () => {
        expectSame(refundRows(g.trackingNumber).map((row) => [row.state, row.source]),
          [['REJECTED', 'CUSTOMER'], ['PENDING_REVIEW', 'CUSTOMER']], 'two customer requests');
        expectSame(collectedMoney(g.trackingNumber), before.money, 'collected money is unchanged');
        expect(orderVersion(g.trackingNumber), 'submit, reject, submit').toBe(before.version + 3);
        expectSame(refundEventCounts(g.trackingNumber), { REFUND_REQUESTED: 2, REFUND_REJECTED: 1 }, 'the refund events');
      });

      const values = [g.trackingNumber, rg.recipientName, rg.mobile, rg.addressLine, g.password, first, second, staffReason,
        payable].flatMap(scanForms);
      await test.step('no value in a URL, title, stored text or console line; no staff name in a guest answer', async () => {
        await guestRecorded.settled();
        await staffRecorded.settled();
        const all = [staffRecorded, guestRecorded];
        expect(guestRecorded.calls.some((call) => call.text !== ''), 'positive control: the guest read JSON answers').toBe(true);
        expect(holdsAny(guestRecorded.calls.map((call) => call.text).join('\n'), [a.user.username]),
          'no answer the guest read names the reviewer').toBe(false);
        expect(holdsAny(all.flatMap((recorded) => recorded.urls).join('\n'), values), 'no value in a URL').toBe(false);
        expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
        expect(holdsAny(stored.join('\n'), values), 'no value in storage or cookies').toBe(false);
        expect(holdsAny(all.flatMap((recorded) => recorded.console).join('\n'), values), 'no value in the console').toBe(false);
        expect(caching.length > 0, 'positive control: Order reads were recorded').toBe(true);
        for (const answer of caching) {
          expect(answer.cacheControl, `an ${answer.path.match(orderAnswer)?.[1]} answer is no-store`).toBe('no-store');
        }
      });

      await test.step('the API log holds the submit status line and none of the values', async () => {
        expect(holdsAny(await logSince(logOffset, requestId), values), 'the log holds no Order value, password, reason or amount')
          .toBe(false);
      });
    } finally {
      await guest.close();
      await a.context.close();
    }
  });

test('E2E-35-04 the cash changes while the refund dialog of K is open; K gets the excess request, not a second one',
  { tag: ['@chrome-only', '@t35', '@t35-T5', '@regression', '@cross-42-35'] }, async ({ browser, actors, api }) => {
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

test('E2E-35-12 two staff members review one request; the second decision is refused and the first stays',
  { tag: ['@chrome-only', '@t35', '@t35-T6', '@concurrency', '@cross-34-35'] }, async ({ browser, actors, api }) => {
    test.setTimeout(360_000);
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Refund stale');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const a = await staffContext(browser, 'admin');
    const mSession = await ApiSession.signIn(m.user);
    const kSession = await ApiSession.signIn(k);
    const o = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
    const payable = o.amount;
    const reason = syntheticRefundReason();
    await accountSender(kSession)(o, reason, { paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason } });
    const pending = collectedPayment(payable, { openRefund: payable, refundable: '0.00', refunds: [pendingCustomer(payable, reason)] });
    const [mRefund, aRefund] = [staffRefundUi(m.page), staffRefundUi(a.page)];
    try {
      await openCollectionDetail(m.page, o, pending);
      await openCollectionDetail(a.page, o, pending);
      await mRefund.openReview();
      await aRefund.openReview();

      await test.step('A chooses Approve, types the amount and a reason and approves', async () => {
        await aRefund.fillReview({ outcome: 'APPROVE', amount: payable, reason: syntheticDecisionReason() });
        const answered = reviewResponseWhere(a.page);
        await aRefund.approveButton(payable).click();
        expect((await answered).status(), 'A\'s decision is accepted').toBe(200);
      });

      await test.step('M\'s stale page rejects with a reason: 409, the page reloads with the stale alert and A\'s approval', async () => {
        await mRefund.fillReview({ outcome: 'REJECT', reason: syntheticDecisionReason() });
        const answered = reviewResponseWhere(m.page);
        const reloaded = answeredWhere(m.page, (url, method) => method === 'GET'
          && url.pathname === staffOrderRoutes.detail(o.orderId));
        await mRefund.rejectButton.click();
        expect((await answered).status(), 'the stale decision is refused').toBe(409);
        await reloaded;
        await expect(mRefund.stale).toBeVisible();
        await expect(mRefund.dialog, 'the dialog closed on 409').toBeHidden();
        await expect(mRefund.refundChip(refundCopy.chipApprovedStaff)).toBeVisible();
        await expect(mRefund.reviewButton).toHaveCount(0);
        await expect(mRefund.main).toContainText(a.user.username);
      });

      await test.step('the database holds one decision, A\'s', async () => {
        expectSame(refundRows(o.trackingNumber).map((row) => [row.state, row.decidedBy]), [['APPROVED', a.user.username]],
          'one approval by A');
        expectSame(refundEventCounts(o.trackingNumber), { REFUND_REQUESTED: 1, REFUND_APPROVED: 1 }, 'no rejection notice');
      });
    } finally {
      await a.context.close();
      await m.context.close();
    }
  });

test('E2E-35-11 E2E-36-11 E2E-42-14 a Moderator demoted with Review refund, Record collection and Record refund open in three tabs is refused in each, goes to sign-in and writes nothing',
  { tag: ['@chrome-only', '@t35', '@t36', '@t42', '@t35-T6', '@t36-T6', '@security', '@cross-03-35', '@cross-45-35', '@cross-08-42'] },
  async ({ browser, actors, api }) => {
    test.setTimeout(480_000);
    const admin = await actors('admin');
    const products = await seedRecordProducts(admin, 'Refund demotion');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const owner = await apiSuperAdmin(api);
    const m2 = await apiStaff(api, 'MODERATOR');
    const adm = await apiStaff(api, 'ADMIN');
    const kSession = await ApiSession.signIn(k);
    const m2Id = (await findUser(owner.session, m2.user.username)).id;
    // One Order for each dialog: a pending request, an uncollected delivery and an approval still to send.
    const toReview = await refundableOrder(m2.session, await plainOrder(api, k, products), d1);
    const reason = syntheticRefundReason();
    await accountSender(kSession)(toReview, reason, {
      paid: toReview.amount, canRequestRefund: false, refund: { state: 'REQUESTED', reason },
    });
    const toCollect = await deliveredOrder(m2.session, await plainOrder(api, k, products), d1);
    const toSend = await refundableOrder(m2.session, await plainOrder(api, k, products), d1);
    const approval = await approvedRefund(m2.session, m2.user.username, accountSender(kSession), toSend, toSend,
      { amount: '200.00' });
    const before = [untouched(toReview.trackingNumber), untouched(toSend.trackingNumber)];
    const m2Page = await userContext(browser, m2.user, '/staff');
    let demoted = false;
    try {
      const [reviewTab, collectTab, sendTab] = [m2Page.page, await m2Page.context.newPage(), await m2Page.context.newPage()];
      const review = staffRefundUi(reviewTab);
      const collection = collectionUi(collectTab);
      const commands = countCollectionCommands(collectTab);
      const record = recordRefundUi(sendTab);

      await test.step('M2 opens Review refund, Record cash collected and Record refund sent, each in its own tab', async () => {
        await openCollectionDetail(reviewTab, toReview, collectedPayment(toReview.amount, {
          openRefund: toReview.amount, refundable: '0.00', refunds: [pendingCustomer(toReview.amount, reason)],
        }));
        await review.openReview();
        await review.fillReview({ outcome: 'APPROVE', amount: toReview.amount, reason: syntheticDecisionReason() });
        await openCollectionDetail(collectTab, toCollect);
        await collection.openRecord(toCollect.trackingNumber);
        await openCollectionDetail(sendTab, toSend, approvedPayment(approval));
        await record.open();
        await record.fill({ reference: syntheticRefundReference() });
      });

      const refusedIn = async (tab: Page, command: (url: URL, method: string) => boolean, press: () => Promise<void>) => {
        const statuses: number[] = [];
        tab.on('response', (response) => {
          if (command(new URL(response.url()), response.request().method())) statuses.push(response.status());
        });
        await press();
        await expect(tab, 'the revoked session goes to sign-in').toHaveURL(/\/sign-in(?:\?|$)/);
        expect(statuses.length > 0, 'the command reached the server').toBe(true);
        expect(statuses.every((status) => status === 401), 'every answer is 401, not 403').toBe(true);
      };

      await test.step('the Super Admin demotes M2', async () => {
        await changeRole(owner.session, m2Id, 'CUSTOMER', (await readUserRoles(owner.session, m2Id)).rolesVersion);
        demoted = true;
      });

      await test.step('the review answers 401, goes to sign-in and leaves the request pending', async () => {
        await refusedIn(reviewTab, isRefundReviewRequest, () => review.primary.click());
        expectSame(refundRows(toReview.trackingNumber).map((row) => row.state), ['PENDING_REVIEW'], 'still pending');
        expectSame(untouched(toReview.trackingNumber), before[0], 'nothing was decided');
      });

      await test.step('the collection record answers 401, goes to sign-in and writes no row', async () => {
        await refusedIn(collectTab, isCollectionRequest, () => collection.recordSubmit.click());
        expect(collectionRows(toCollect.trackingNumber).length, 'no row').toBe(0);
        expect(commands.sent('record') > 0, 'the page sent the request').toBe(true);
      });

      await test.step('the refund record answers 401, goes to sign-in and records nothing', async () => {
        await refusedIn(sendTab, isRefundRecordRequest, () => record.primary('200.00').click());
        expect(recordedRows(toSend.trackingNumber).length, 'nothing recorded').toBe(0);
        expectSame(untouched(toSend.trackingNumber), before[1], 'nothing was recorded');
      });

      await test.step('positive control: an Admin records the same collection', async () => {
        const payable = storedOrderOf(toCollect.trackingNumber).originalTotal;
        await expectCollectionAnswer(await collectionApi(adm.session).record(toCollect.orderId, recordBody({
          version: orderVersion(toCollect.trackingNumber), amount: payable,
          collectedAt: minuteFloor(deliveredAt(toCollect.trackingNumber)),
        })), toCollect, collectedExpectation(payable, payable, { actor: adm.user.username }));
        expectSame(collectionRows(toCollect.trackingNumber).map((row) => row.actor), [adm.user.username], 'one row, the Admin\'s');
      });
    } finally {
      if (demoted) await changeRole(owner.session, m2Id, 'MODERATOR', (await readUserRoles(owner.session, m2Id)).rolesVersion);
      await m2Page.context.close();
      await owner.session.dispose();
    }
  });

test('E2E-35-15 a staff member can neither review nor record the refund of their own Order; another one can',
  { tag: ['@chrome-only', '@t35', '@t36', '@t35-T6', '@t36-T6', '@security', '@cross-08-35', '@cross-34-35', '@cross-08-36'] }, async ({ browser, actors, api }) => {
    test.setTimeout(480_000);
    const day = dhakaDay();
    const admin = await actors('admin');
    const products = await seedRecordProducts(admin, 'Refund own order');
    const s = await apiStaff(api, 'MODERATOR');
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(m.user);
    const o = await refundableOrder(mSession, await plainOrder(api, s.user, products), d1);
    const payable = o.amount;
    const reason = syntheticRefundReason();
    await accountSender(s.session)(o, reason, { paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason } });
    const before = untouched(o.trackingNumber);
    const own = collectedPayment(payable, {
      openRefund: payable, refundable: '0.00', ownOrder: true, refunds: [pendingCustomer(payable, reason)],
    });
    const sPage = await userContext(browser, s.user, null);
    const sRefund = staffRefundUi(sPage.page);
    const mRefund = staffRefundUi(m.page);
    try {
      await test.step('(1) S selects Refunds, shows O\'s row and opens it: the pending entry and the muted line, no Review refund', async () => {
        const queue = queueUi(sPage.page);
        await queue.load(() => settledGoto(sPage.page, staffOrderRoutes.queuePage));
        await queue.selectTab('REFUNDS');
        await showRefundRow(sPage.page, s.session, o.trackingNumber);
        const opened = staffDetailResponseWhere(sPage.page);
        await queue.rowLink(o.trackingNumber).click();
        await expectStaffDetailResponse(await opened, storedOrderOf(o.trackingNumber), {
          id: o.orderId, version: orderVersion(o.trackingNumber), payment: own,
        });
        await expect(sRefund.sourceLabel('CUSTOMER')).toBeVisible();
        await expect(sRefund.ownOrderLine).toBeVisible();
        await expect(sRefund.anyReview, 'no Review refund control').toHaveCount(0);
        await expect(sPage.page.getByRole('alert').filter({ hasText: refundCopy.ownOrderLine }), 'the line is text, not an alert')
          .toHaveCount(0);
        await openCollectionDetail(sPage.page, o, own, { reload: true });
        await expect(sRefund.ownOrderLine).toBeVisible();
        await expect(sRefund.anyReview, 'no Review refund control after a reload').toHaveCount(0);
      });

      await test.step('(2) S\'s crafted approve and D1\'s review answer the same 403 and change nothing', async () => {
        const request = () => reviewBody({
          version: orderVersion(o.trackingNumber), outcome: 'APPROVE', amount: payable, reason: syntheticDecisionReason(),
        });
        const [fromS, fromD] = [await refundApi(s.session).review(o.orderId, request()),
          await refundApi(d1.session).review(o.orderId, request())];
        await expectStaffError(fromS, 403, 'ACCESS_DENIED');
        await expectStaffError(fromD, 403, 'ACCESS_DENIED');
        expectSame(await strip(fromS), await strip(fromD), 'S\'s body equals D1\'s apart from requestId');
        expectSame(untouched(o.trackingNumber), before, 'nothing was decided');
      });

      await test.step('(3) M opens O, sees Review refund and approves P; O leaves the Refunds tab', async () => {
        await openCollectionDetail(m.page, o, collectedPayment(payable, {
          openRefund: payable, refundable: '0.00', ownOrder: false, refunds: [pendingCustomer(payable, reason)],
        }));
        await expect(mRefund.reviewButton).toBeVisible();
        await expect(mRefund.ownOrderLine).toHaveCount(0);
        await mRefund.openReview();
        await mRefund.fillReview({ outcome: 'APPROVE', amount: payable, reason: syntheticDecisionReason() });
        const answered = reviewResponseWhere(m.page);
        await mRefund.approveButton(payable).click();
        expect((await answered).status(), 'M\'s decision is accepted').toBe(200);
        expect(await findRefund(mSession, o.trackingNumber), 'decided: gone from Refunds').toBeNull();
      });

      await test.step('(4) S reloads: the Approved entry by M, no Review refund, no Record refund sent and the own-Order line (the approval is still open)', async () => {
        await openCollectionDetail(sPage.page, o, collectedPayment(payable, {
          openRefund: payable, refundable: '0.00', ownOrder: true,
          refunds: [{ source: 'CUSTOMER', state: 'APPROVED', requestedAmount: payable, approvedAmount: payable,
            decidedBy: m.user.username }],
        }), { reload: true });
        await expect(sRefund.refundChip(refundCopy.chipApprovedStaff)).toBeVisible();
        await expect(sRefund.main).toContainText(m.user.username);
        await expect(sRefund.anyReview).toHaveCount(0);
        // Ticket 36 [Q3]: the line now covers both commands, so it stays while the approval is open, and S cannot record.
        await expect(sRefund.ownOrderLine).toBeVisible();
        await expect(recordRefundUi(sPage.page).anyRecord, 'S cannot record a refund on their own Order').toHaveCount(0);
      });

      await test.step('S\'s and D1\'s crafted record answer the same 403 and record nothing', async () => {
        const ownBefore = untouched(o.trackingNumber);
        const reference = syntheticRefundReference();
        const request = () => refundRecordBody({
          version: orderVersion(o.trackingNumber), amount: payable, refundedOn: day.today, reference,
        });
        const fromS = await refundApi(s.session).record(o.orderId, request());
        const fromD = await refundApi(d1.session).record(o.orderId, request());
        await expectStaffError(fromS, 403, 'ACCESS_DENIED');
        await expectStaffError(fromD, 403, 'ACCESS_DENIED');
        expectSame(await strip(fromS), await strip(fromD), 'S\'s body equals D1\'s apart from requestId');
        expect(recordedRows(o.trackingNumber).length, 'nothing was recorded').toBe(0);
        expectSame(untouched(o.trackingNumber), ownBefore, 'and nothing changed');
        day.assertSameDay();
      });

      await test.step('the database holds one APPROVED row by M, one approval notice and unchanged collected money', async () => {
        expectSame(refundRows(o.trackingNumber).map((row) => [row.state, row.decidedBy]), [['APPROVED', m.user.username]],
          'one approval, by M');
        expectSame(refundEventCounts(o.trackingNumber), { REFUND_REQUESTED: 1, REFUND_APPROVED: 1 }, 'the refund events');
        expectSame(collectedMoney(o.trackingNumber), before.money, 'collected money is unchanged');
      });
    } finally {
      await sPage.context.close();
      await m.context.close();
      await s.session.dispose();
    }
  });

test('E2E-35-21 request, approve and reject work by keyboard, with labels, announcements, 44 px targets and no overflow',
  { tag: ['@t35', '@t35-T7', '@a11y', '@compat'] }, async ({ browser, actors, api, playwright }) => {
    test.setTimeout(360_000);
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Refund access');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(m.user);
    const kSession = await ApiSession.signIn(k);
    const r0 = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
    const r1 = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
    const payable = r0.amount;
    const rejectReason = syntheticDecisionReason();
    const [reasonOne, reasonTwo] = [syntheticRefundReason(), syntheticRefundReason()];
    const excess = '4.00';
    const withExcess = moneySum(payable, excess);
    const kPage = await userContext(browser, k, null);
    const ui = refundRequestUi(kPage.page);
    const commands = countRefundCommands(kPage.page);
    const refund = staffRefundUi(m.page);
    const mCommands = countRefundCommands(m.page);
    const queue = queueUi(m.page);
    await kPage.page.setViewportSize({ width: 375, height: 812 });
    await m.page.setViewportSize({ width: 375, height: 812 });
    const accent = await accentColour(m.page);
    const pending = (order: { amount: string }, reason: string) => ({
      state: 'COLLECTED' as const, collected: order.amount, entries: 1,
      refund: refundCheck({ openRefund: order.amount, refundable: '0.00', refunds: [pendingCustomer(order.amount, reason)] }),
    });

    /** Reaches the Refunds-tab row by keyboard (Tab to the tab and to Next, Enter) and opens it with Enter. */
    const openFromTab = async (trackingNumber: string, orderId: string): Promise<void> => {
      await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
      const labels = (await m.page.getByRole('main').getByRole('button').allInnerTexts()).map((text) => text.trim());
      const planned: string[] = [
        ...queueTabOrder.slice(0, 6), refundCopy.tab, refundCopy.tabToSend, staffOrdersCopy.tabs.MESSAGES, ...queueTabOrder.slice(6),
      ];
      expect(labels.filter((name) => planned.includes(name)), 'Refunds and Refunds to send follow Cash to record, in page order')
        .toEqual(planned);
      await tabTo(m.page, queue.tab('REFUNDS'), 120);
      expect(await outlineColour(queue.tab('REFUNDS')), 'amber focus ring on Refunds').toBe(accent);
      await queue.load(() => m.page.keyboard.press('Enter'));
      // The caption is worded by the implementer (impl plan 8.3 gives none): present and not blank.
      await expect(queue.caption).toHaveText(/\S/);
      await expectTargets([queue.tab('REFUNDS')]);
      await expectNoOverflow(m.page, 'the Refunds tab');
      const hit = await findRefund(mSession, trackingNumber);
      expect(hit, 'the Order is under Refunds (API)').not.toBeNull();
      for (let page = 0; page < hit!.pageIndex; page += 1) {
        await tabTo(m.page, queue.next, 200);
        await queue.load(() => m.page.keyboard.press('Enter'));
      }
      await expect(queue.rowLink(trackingNumber)).toBeVisible();
      const opened = staffDetailResponseWhere(m.page);
      await tabTo(m.page, queue.rowLink(trackingNumber), 200);
      await m.page.keyboard.press('Enter');
      await opened;
      await expect(m.page).toHaveURL(new RegExp(`/staff/orders/${orderId}$`));
    };

    try {
      await test.step('375 px keyboard: Request a refund is reachable with an amber ring; the dialog traps focus and labels its field', async () => {
        await openCustomerOrder(kPage.page, r0, { paid: payable, canRequestRefund: true });
        await expectNoOverflow(kPage.page, 'the account detail with the button');
        await tabTo(kPage.page, ui.requestButton, 80);
        expect(await outlineColour(ui.requestButton), 'amber focus ring on Request a refund').toBe(accent);
        await expectTargets([ui.requestButton]);
        await kPage.page.keyboard.press('Enter');
        await expect(ui.heading).toBeVisible();
        await expect.poll(() => focusInside(ui.dialog), 'focus moves into the dialog').toBe(true);
        await expect(ui.field, 'the field is labelled').toHaveAccessibleName(refundCopy.field);
        await expectFocusTrapped(kPage.page, ui.dialog);
        await expectTargets([ui.close, ui.submitButton]);
        await expectNoOverflow(kPage.page, 'the request dialog');
      });

      await test.step('375 px keyboard: an empty Submit is an alert described by the field and sends nothing; Escape returns focus', async () => {
        await tabTo(kPage.page, ui.submitButton, 12);
        await kPage.page.keyboard.press('Enter');
        await expect(ui.dialogAlerts.first(), 'an empty reason is an alert').toBeVisible();
        await expect(ui.field).toHaveAccessibleDescription(/\S/);
        expect(commands.sent('submit'), 'no request while the reason is empty').toBe(0);
        await expectNoOverflow(kPage.page, 'the request dialog with an error');
        await kPage.page.keyboard.press('Escape');
        await expect(ui.dialog).toBeHidden();
        await expect(ui.requestButton, 'focus returns to the trigger').toBeFocused();
        expect(commands.sent('submit'), 'Escape sends nothing').toBe(0);
      });

      await test.step('375 px keyboard: the reason is typed and submitted with Enter; the result is announced and the state is text', async () => {
        await kPage.page.keyboard.press('Enter');
        await expect(ui.heading).toBeVisible();
        await tabTo(kPage.page, ui.field, 8);
        await kPage.page.keyboard.type(reasonOne);
        await tabTo(kPage.page, ui.submitButton, 8);
        const answered = submitResponseWhere(kPage.page);
        await kPage.page.keyboard.press('Enter');
        expect((await answered).status(), 'the keyboard submit').toBe(200);
        await expect(ui.status.filter({ hasText: refundCopy.requestSent }), 'announced in a polite region').toBeVisible();
        await expect(ui.chipRequested, 'state is text').toHaveText(refundCopy.chipRequested);
        await expectNoOverflow(kPage.page, 'the account detail, Refund requested');
      });

      await test.step('375 px keyboard: M reaches Refunds, the row and Review refund; the dialog is labelled and traps focus', async () => {
        await openFromTab(r0.trackingNumber, r0.orderId);
        await expect(refund.reviewButton).toBeVisible();
        await expectNoOverflow(m.page, 'the staff detail');
        await tabTo(m.page, refund.reviewButton, 160);
        expect(await outlineColour(refund.reviewButton), 'amber focus ring on Review refund').toBe(accent);
        await expectTargets([refund.reviewButton]);
        await m.page.keyboard.press('Enter');
        await expect.poll(() => focusInside(refund.dialog), 'focus moves into the dialog').toBe(true);
        await expect(refund.group, 'the Decision group is labelled').toBeVisible();
        await expect(refund.amount).toHaveCount(0);
        await expectFocusTrapped(m.page, refund.dialog);
        await expectTargets([refund.closeButton, refund.primary]);
        await expectNoOverflow(m.page, 'the review dialog');
      });

      await test.step('375 px keyboard: the Decision moves with the arrow keys and the primary label follows; Approve needs an amount', async () => {
        await tabTo(m.page, refund.approveRadio, 12);
        await m.page.keyboard.press('Space');
        await expect(refund.approveRadio).toBeChecked();
        await expect(refund.primary).toHaveText(/^Approve\b/);
        await expect(refund.amount, 'the amount shows for Approve').toBeVisible();
        await expect(refund.amount, 'a customer request has no prefilled amount').toHaveValue('');
        await expect(refund.primary, 'Approve is disabled until an amount is typed').toBeDisabled();
        await expect(refund.amount).toHaveAccessibleName(/^Amount/);
        await expect(refund.reason).toHaveAccessibleName(/^Reason/);
        await m.page.keyboard.press('ArrowDown');
        await expect(refund.rejectRadio, 'ArrowDown moves the choice').toBeChecked();
        await expect(refund.primary).toHaveText(refundCopy.rejectLabel);
        await expect(refund.amount, 'a rejection has no amount').toHaveCount(0);
        await m.page.keyboard.press('ArrowUp');
        await expect(refund.approveRadio, 'ArrowUp moves it back').toBeChecked();
        await expect(refund.primary).toHaveText(/^Approve\b/);
      });

      await test.step('375 px keyboard: an empty reason is an alert; Escape returns focus to Review refund and sends nothing', async () => {
        await m.page.keyboard.press('ArrowDown');
        await tabTo(m.page, refund.primary, 12);
        await m.page.keyboard.press('Enter');
        await expect(refund.dialogAlerts.first(), 'a missing reason is an alert').toBeVisible();
        await expect(refund.reason).toHaveAccessibleDescription(/\S/);
        expect(mCommands.sent('review'), 'no request while the reason is empty').toBe(0);
        await expectNoOverflow(m.page, 'the review dialog with an error');
        await m.page.keyboard.press('Escape');
        await expect(refund.dialog).toBeHidden();
        await expect(refund.reviewButton, 'focus returns to the trigger').toBeFocused();
        expect(mCommands.sent('review'), 'Escape sends nothing').toBe(0);
      });

      await test.step('375 px keyboard: M approves with the amount typed; the decision is announced', async () => {
        await m.page.keyboard.press('Enter');
        await tabTo(m.page, refund.approveRadio, 12);
        await m.page.keyboard.press('Space');
        await tabTo(m.page, refund.amount, 8);
        await m.page.keyboard.type(payable);
        await expect(refund.primary).toBeEnabled();
        await tabTo(m.page, refund.reason, 8);
        await m.page.keyboard.type(syntheticDecisionReason());
        await tabTo(m.page, refund.primary, 8);
        const answered = reviewResponseWhere(m.page);
        await m.page.keyboard.press('Enter');
        expect((await answered).status(), 'the keyboard approval').toBe(200);
        await expect(refund.status.filter({ hasText: refundCopy.refundApproved }), 'announced in a polite region').toBeVisible();
        await expect(refund.refundChip(refundCopy.chipApprovedStaff), 'state is text').toBeVisible();
        await expectNoOverflow(m.page, 'the staff detail after a decision');
      });

      await test.step('375 px: K reads the approval; the account detail has no overflow in the Approved state', async () => {
        await openCustomerOrder(kPage.page, r0, {
          paid: payable, canRequestRefund: false, refund: { state: 'APPROVED', amount: payable, reason: reasonOne },
        });
        await expect(ui.chipApproved(payable), 'state is text').toBeVisible();
        await expectNoOverflow(kPage.page, 'the account detail, Refund approved');
      });

      await test.step('375 px keyboard: M rejects the second request by arrow keys; the Rejected state fits at 375 px', async () => {
        await accountSender(kSession)(r1, reasonTwo, { paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason: reasonTwo } });
        await openCollectionDetail(m.page, r1, pending(r1, reasonTwo));
        await tabTo(m.page, refund.reviewButton, 160);
        await m.page.keyboard.press('Enter');
        await tabTo(m.page, refund.approveRadio, 12);
        await m.page.keyboard.press('Space');
        await m.page.keyboard.press('ArrowDown');
        await expect(refund.rejectRadio).toBeChecked();
        await expect(refund.dialog.getByText(refundCopy.reasonHintReject)).toBeVisible();
        await tabTo(m.page, refund.reason, 8);
        await m.page.keyboard.type(rejectReason);
        await tabTo(m.page, refund.primary, 8);
        const answered = reviewResponseWhere(m.page);
        await m.page.keyboard.press('Enter');
        expect((await answered).status(), 'the keyboard rejection').toBe(200);
        await expect(refund.status.filter({ hasText: refundCopy.refundRejected }), 'announced in a polite region').toBeVisible();
        await expect(refund.refundChip(refundCopy.chipRejectedStaff)).toBeVisible();
        await openCustomerOrder(kPage.page, r1, {
          paid: payable, canRequestRefund: true,
          refund: { state: 'REJECTED', reason: reasonTwo, decisionReason: rejectReason },
        });
        await expect(ui.chipRejected, 'state is text').toHaveText(refundCopy.chipRejected);
        await expectNoOverflow(kPage.page, 'the account detail, Refund not approved');
      });

      await test.step('a request that outlived a void (cap 0): Approve is disabled with its hint and Reject still works', async () => {
        const cap0 = await plainOrder(api, k, products);
        const made = await outlivedRequest(mSession, cap0, d1, accountSender(kSession), { actor: m.user.username });
        await openCollectionDetail(m.page, cap0, {
          entries: 1, voided: 1,
          refund: refundCheck({ openRefund: '0.00', refundable: '0.00', minApproval: '0.01', refunds: [pendingCustomer(made.payable, made.reason)] }),
        });
        await refund.openReview();
        await expect(refund.approveRadio, 'Approve is disabled at cap 0').toBeDisabled();
        await expect(refund.hint(refundCopy.rejectOnly)).toBeVisible();
        await expect(refund.amount, 'no Amount without Approve').toHaveCount(0);
        await expect(refund.dialog.getByText(/Rejecting opens a separate request/), 'no floor, no excess request').toHaveCount(0);
        await refund.rejectRadio.check();
        const cap0Reason = syntheticDecisionReason();
        await refund.reason.fill(cap0Reason);
        await expect(refund.primary).toBeEnabled();
        const rejected = reviewResponseWhere(m.page);
        await refund.primary.click();
        const answer = await rejected;
        expect(answer.status(), 'Reject still works at cap 0').toBe(200);
        await expectStaffDetailResponse(answer, storedOrderOf(cap0.trackingNumber), {
          id: cap0.orderId, version: orderVersion(cap0.trackingNumber),
          payment: { entries: 1, voided: 1, refund: refundCheck({ refunds: [{ ...pendingCustomer(made.payable, made.reason),
            state: 'REJECTED', decisionReason: cap0Reason, decidedBy: m.user.username }] }) },
        });
        await expect(refund.status.filter({ hasText: refundCopy.refundRejected }), 'announced in a polite region').toBeVisible();
      });

      await test.step('a request with a floor (Q23): the hint adds the excess; the primary is disabled at 3.99 and enabled at 4.00', async () => {
        const floor = await plainOrder(api, k, products);
        const made = await outlivedRequest(mSession, floor, d1, accountSender(kSession), { excess, actor: m.user.username });
        await openCollectionDetail(m.page, floor, collectedExpectation(made.payable, withExcess, {
          entries: 2, voided: 1,
          refund: refundCheck({ openRefund: made.payable, refundable: excess, minApproval: excess, refunds: [pendingCustomer(made.payable, made.reason)] }),
        }));
        await refund.openReview();
        await refund.approveRadio.check();
        await expect(refund.hint(refundCopy.atLeast(excess))).toBeVisible();
        await refund.amount.fill('3.99');
        await refund.reason.fill(syntheticDecisionReason());
        await expect(refund.primary, 'below the floor').toBeDisabled();
        await refund.amount.fill(excess);
        await expect(refund.primary, 'at the floor').toBeEnabled();
        await refund.rejectRadio.check();
        await expect(refund.hint(refundCopy.rejectOpensExcess(excess))).toBeVisible();
        await expectNoOverflow(m.page, 'the review dialog with the floor hint');
        await refund.closeButton.click();
        await expect(refund.dialog).toBeHidden();
        expect(mCommands.sent('review'), 'only the two keyboard decisions and the cap-0 rejection were sent').toBe(3);
      });

      await test.step('the guest tracking page has no overflow at 375 and 1280 px', async () => {
        const g = await guestReviewOrder(playwright, 'plain', products);
        const collected = await refundableOrder(mSession, g, d1);
        const guest = await browser.newContext({ baseURL: frontendUrl });
        try {
          const page = await guest.newPage();
          const reason = syntheticRefundReason();
          const guestUi = refundRequestUi(page);
          for (const width of widths) {
            await page.setViewportSize({ width, height: 900 });
            await settledGoto(page, guestTrackingRoutes.formPage);
            await trackWithRefund(page, g, { paid: collected.amount, canRequestRefund: true });
            await expect(guestUi.requestButton).toBeVisible();
            await expectNoOverflow(page, `guest tracking at ${width} px`);
            if (width === 375) {
              await guestUi.open();
              await expectNoOverflow(page, 'the guest request dialog');
              await guestUi.close.click();
            }
          }
          await guestUi.open();
          await guestUi.submit(reason);
          await reloadGuestOrder(page, g, { paid: collected.amount, canRequestRefund: false, refund: { state: 'REQUESTED', reason } });
          await expectNoOverflow(page, 'guest tracking, Refund requested at 1280 px');
        } finally {
          await guest.close();
        }
      });

      await test.step('1280 px: the account detail, the Refunds tab, the staff detail and the dialogs keep their layout', async () => {
        for (const page of [kPage.page, m.page]) await page.setViewportSize({ width: 1280, height: 900 });
        const wide = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
        await openCustomerOrder(kPage.page, wide, { paid: wide.amount, canRequestRefund: true });
        await ui.open();
        await expectNoOverflow(kPage.page, 'the request dialog at 1280 px');
        const wideReason = syntheticRefundReason();
        await ui.submit(wideReason);
        await expect(ui.chipRequested).toBeVisible();
        await expectNoOverflow(kPage.page, 'the account detail at 1280 px');
        await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
        await queue.selectTab('REFUNDS');
        await showRefundRow(m.page, mSession, wide.trackingNumber);
        await expectNoOverflow(m.page, 'the Refunds tab at 1280 px');
        const opened = staffDetailResponseWhere(m.page);
        await queue.rowLink(wide.trackingNumber).click();
        await expectStaffDetailResponse(await opened, storedOrderOf(wide.trackingNumber), {
          id: wide.orderId, version: orderVersion(wide.trackingNumber),
          payment: { state: 'COLLECTED', collected: wide.amount, entries: 1, refund: refundCheck({
            openRefund: wide.amount, refundable: '0.00', refunds: [pendingCustomer(wide.amount, wideReason)],
          }) },
        });
        await expectNoOverflow(m.page, 'the staff detail at 1280 px');
        await refund.openReview();
        await expectNoOverflow(m.page, 'the review dialog at 1280 px');
        await refund.closeButton.click();
      });
    } finally {
      await kPage.context.close();
      await m.context.close();
    }
  });
