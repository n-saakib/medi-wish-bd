import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { ApiSession, apiCustomer, expectError } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import {
  collectedExpectation, collectionApi, collectionRows, collectionUi, expectCollectionAnswer, moneySum, openCollectionDetail,
  syntheticCollectionNote, syntheticVoidReason, voidBody,
} from './codCollectionSupport';
import { deliveredOrder } from './deliveryOutcomeSupport';
import { deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { guestTrackingRoutes } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { expectSame, holdsAny } from './orderHistorySupport';
import {
  absentFromRefunds, accountSender, collectedMoney, expectGuestRefundAnswer, findRefund, openCustomerOrder, pendingCustomer,
  pendingExcess, refundApi, refundCheck, refundEventCounts, refundRequestUi, refundRows, refundableOrder, reloadGuestOrder,
  reviewBody, reviewResponseWhere, showRefundRow, staffRefundUi, submitBody, syntheticDecisionReason, syntheticRefundReason,
  trackWithRefund,
} from './refundSupport';
import {
  expectStaffDetailResponse, expectStaffError, orderVersion, queueUi, staffDetailResponseWhere, staffOrderRoutes,
  storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, frontendUrl } from './testApi';

// Only this evidence-producing demo skips; the T5-T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 35 demonstration');

/** The checked-out revision, with a marker when the working tree has changes; `unknown` when git is unavailable. */
function revision(): string {
  try {
    const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim() !== '';
    return dirty ? `${head}+working-changes` : head;
  } catch {
    return 'unknown';
  }
}

/**
 * Ticket 35 T8 demonstration (E2E-35-30): implementation plan section 2 Demo steps 1-11 with synthetic users, extended
 * with the refusals the e2e plan lists. Browser adaptations (one schema is shared by Chrome and Edge): usernames are
 * random per run. Writes `steps.txt` per browser project under `MEDI_WISH_DEMO_DIR` with the revision and one PASS line
 * per step in fixed phrases: never a Tracking Number, id, amount, reason, password, mobile, address or name.
 *
 * Written test-first on 2026-12-13. Before the feature it fails at step 1: there is no **Request a refund**.
 */
test('E2E-35-30 the refund request demo runs end to end', { tag: ['@t35', '@t35-T8'] },
  async ({ browser, actors, api, playwright }, testInfo) => {
    test.setTimeout(900_000);
    const root = process.env.MEDI_WISH_DEMO_DIR!;
    expect(path.isAbsolute(root), 'MEDI_WISH_DEMO_DIR must be an absolute path').toBe(true);
    const fromRepository = path.relative(path.resolve(import.meta.dirname, '../../..'), root);
    expect(fromRepository.startsWith('..') || path.isAbsolute(fromRepository),
      'MEDI_WISH_DEMO_DIR must be outside the repository').toBe(true);
    const project = path.join(root, testInfo.project.name);
    mkdirSync(project, { recursive: true });
    const directory = mkdtempSync(path.join(project, 'run-'));
    const rev = revision();
    const record = (step: number, observed: string) => appendFileSync(path.join(directory, 'steps.txt'),
      `${new Date().toISOString()} revision=${rev} step=${step} result=PASS observed=${observed}\n`, 'utf8');
    const logOffset = statSync(apiLogPath).size;

    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Refund demo');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const x = await staffContext(browser, 'admin');
    const mSession = await ApiSession.signIn(m.user);
    const kSession = await ApiSession.signIn(k);
    const kPage = await userContext(browser, k, null);
    const guest = await browser.newContext({ baseURL: frontendUrl });
    const contexts = [m.context, x.context, kPage.context, guest];
    const ui = refundRequestUi(kPage.page);
    const mine = staffRefundUi(m.page);
    const theirs = staffRefundUi(x.page);
    const collection = collectionUi(m.page);
    try {
      // 1-5: a delivered and collected Order; K asks; M finds it under Refunds and approves part of it; K reloads.
      const a = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
      const payable = a.amount;
      const partial = moneySum(payable, '0.00').replace(/^(\d+)\.\d\d$/, (_, whole: string) => `${Number(whole) - 5}.00`);
      const reason = 'Synthetic: box arrived damaged';
      const staffReason = syntheticDecisionReason();
      const before = collectedMoney(a.trackingNumber);
      await openCustomerOrder(kPage.page, a, { paid: payable, canRequestRefund: true });
      await ui.open();
      await ui.submit(reason);
      await expect(ui.chipRequested).toBeVisible();
      record(1, 'collected-order-request-submitted');
      record(2, 'chip-shows-refund-requested');

      const queue = queueUi(m.page);
      await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
      await queue.selectTab('REFUNDS');
      await showRefundRow(m.page, mSession, a.trackingNumber);
      record(3, 'order-listed-under-refunds-tab');

      const opened = staffDetailResponseWhere(m.page);
      await queue.rowLink(a.trackingNumber).click();
      await opened;
      await mine.openReview();
      await mine.fillReview({ outcome: 'APPROVE', amount: partial, reason: staffReason });
      const approved = reviewResponseWhere(m.page);
      await mine.approveButton(partial).click();
      expect((await approved).status(), 'the approval is accepted').toBe(200);
      expect(await absentFromRefunds(mSession, a.trackingNumber), 'decided: gone from Refunds').toBe(true);
      record(4, 'moderator-approved-part-of-the-request');

      await openCustomerOrder(kPage.page, a, {
        paid: payable, canRequestRefund: false, refund: { state: 'APPROVED', amount: partial, reason },
      });
      await expect(ui.chipApproved(partial)).toBeVisible();
      expect(/\bRefunded\b/.test(await ui.main.innerText()), 'never "Refunded"').toBe(false);
      record(5, 'customer-sees-approved-not-sent-yet');

      // 6: collected money is unchanged and no completed refund record exists.
      expectSame(collectedMoney(a.trackingNumber), before, 'approval is not a refund: collected money is unchanged');
      expect(collectionRows(a.trackingNumber).length, 'still one collection row').toBe(1);
      record(6, 'collected-money-unchanged-no-refund-record');

      // 7: an uncollected Order shows no button and the API refuses.
      const u = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
      await openCustomerOrder(kPage.page, u, { paid: null, canRequestRefund: false });
      await expect(ui.requestButton).toHaveCount(0);
      await expectError(await refundApi(kSession).submit(u.orderId, submitBody({ reason })), 409, 'STALE_UPDATE');
      expect(refundRows(u.trackingNumber).length, 'no request was written').toBe(0);
      record(7, 'uncollected-order-no-button-and-refused');

      // 8: a repeat returns the one request.
      const b = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
      const first = await accountSender(kSession)(b, reason, { paid: b.amount, canRequestRefund: false, refund: { state: 'REQUESTED', reason } });
      await accountSender(kSession)(b, syntheticRefundReason(), {
        paid: b.amount, canRequestRefund: false, refund: { state: 'REQUESTED', reason, requestedAt: first.refund!.requestedAt },
      });
      expect(refundRows(b.trackingNumber).length, 'one request').toBe(1);
      record(8, 'repeat-returns-one-request');

      // 9-10: excess cash opens an Excess cash request; voiding the collection withdraws it.
      const e = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
      const payableE = storedOrderOf(e.trackingNumber).originalTotal;
      const withExcess = moneySum(payableE, '60.00');
      await openCollectionDetail(m.page, e);
      await collection.openRecord(e.trackingNumber);
      await collection.fillRecord({ amount: withExcess });
      await expectCollectionAnswer(await collection.record({ note: syntheticCollectionNote() }), e, collectedExpectation(payableE, withExcess, {
        actor: m.user.username, note: undefined,
        refund: refundCheck({ openRefund: '60.00', refundable: payableE, refunds: [pendingExcess('60.00')] }),
      }));
      await expect(mine.sourceLabel('COLLECTION_EXCESS')).toBeVisible();
      expect(await findRefund(mSession, e.trackingNumber), 'the excess request is under Refunds').not.toBeNull();
      record(9, 'excess-record-opens-excess-cash-request');

      await collection.openPayment();
      await collection.openVoid();
      await expectCollectionAnswer(await collection.void(syntheticVoidReason()), e, {
        entries: 1, voided: 1,
        refund: refundCheck({ refundable: '0.00', refunds: [{ source: 'COLLECTION_EXCESS', state: 'WITHDRAWN', requestedAmount: '60.00' }] }),
      });
      expect(await absentFromRefunds(mSession, e.trackingNumber), 'withdrawn: gone from Refunds').toBe(true);
      record(10, 'void-withdraws-the-excess-request');

      // 11: with an approved request open, Void is hidden and a crafted void is refused.
      await openCollectionDetail(m.page, a, collectedExpectation(payable, payable, {
        actor: m.user.username,
        refund: refundCheck({ openRefund: partial, refundable: '5.00', refunds: [{ source: 'CUSTOMER', state: 'APPROVED',
          requestedAmount: payable, approvedAmount: partial, decidedBy: m.user.username }] }),
      }));
      await expect(collection.voidButton).toHaveCount(0);
      await expect(mine.voidLine).toBeVisible();
      await expectError(await collectionApi(mSession).void(a.orderId,
        voidBody({ version: orderVersion(a.trackingNumber), reason: syntheticVoidReason() })), 400, 'INVALID_REQUEST');
      record(11, 'approved-request-hides-void-and-void-refused');

      // 12: a guest submits through tracking, an Admin rejects with a reason, the guest asks again.
      const gPlaced = await guestReviewOrder(playwright, 'plain', products);
      const g = await refundableOrder(mSession, gPlaced, d1);
      const gPage = await guest.newPage();
      const guestUi = refundRequestUi(gPage);
      await settledGoto(gPage, guestTrackingRoutes.formPage);
      await trackWithRefund(gPage, gPlaced, { paid: g.amount, canRequestRefund: true });
      await guestUi.open();
      await expectGuestRefundAnswer(await guestUi.submit(reason), g, {
        paid: g.amount, canRequestRefund: false, refund: { state: 'REQUESTED', reason },
      });
      await openCollectionDetail(x.page, g, {
        state: 'COLLECTED', collected: g.amount, entries: 1,
        refund: refundCheck({ openRefund: g.amount, refundable: '0.00', refunds: [pendingCustomer(g.amount, reason)] }),
      });
      await theirs.openReview();
      await theirs.fillReview({ outcome: 'REJECT', reason: staffReason });
      const rejected = reviewResponseWhere(x.page);
      await theirs.rejectButton.click();
      expect((await rejected).status(), 'the rejection is accepted').toBe(200);
      await reloadGuestOrder(gPage, g, {
        paid: g.amount, canRequestRefund: true, refund: { state: 'REJECTED', reason, decisionReason: staffReason },
      });
      await guestUi.open();
      await guestUi.submit(syntheticRefundReason());
      await expect(guestUi.chipRequested).toBeVisible();
      record(12, 'guest-request-rejection-with-reason-and-second-request');

      // 13: a stale second staff tab is refused.
      const c = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
      await accountSender(kSession)(c, reason, { paid: c.amount, canRequestRefund: false, refund: { state: 'REQUESTED', reason } });
      const pending = {
        state: 'COLLECTED' as const, collected: c.amount, entries: 1,
        refund: refundCheck({ openRefund: c.amount, refundable: '0.00', refunds: [pendingCustomer(c.amount, reason)] }),
      };
      await openCollectionDetail(m.page, c, pending);
      await openCollectionDetail(x.page, c, pending);
      await mine.openReview();
      await theirs.openReview();
      await theirs.fillReview({ outcome: 'APPROVE', amount: c.amount, reason: staffReason });
      const decided = reviewResponseWhere(x.page);
      await theirs.approveButton(c.amount).click();
      expect((await decided).status(), 'the first decision is accepted').toBe(200);
      await mine.fillReview({ outcome: 'REJECT', reason: staffReason });
      const stale = reviewResponseWhere(m.page);
      await mine.rejectButton.click();
      expect((await stale).status(), 'the stale decision is refused').toBe(409);
      record(13, 'stale-second-staff-tab-refused');

      // 14: a Customer is refused on the staff routes.
      const customer = await apiCustomer(api);
      await expectStaffError(await refundApi(customer.session).review(c.orderId, reviewBody({
        version: orderVersion(c.trackingNumber), outcome: 'APPROVE', amount: c.amount, reason: staffReason,
      })), 403, 'ACCESS_DENIED');
      await expectStaffError(await refundApi(customer.session).tab(), 403, 'ACCESS_DENIED');
      record(14, 'customer-refused-on-the-staff-routes');

      // 15: the outbox rows exist, collected money is unchanged and the log holds no reason.
      expectSame(refundEventCounts(a.trackingNumber), { REFUND_REQUESTED: 1, REFUND_APPROVED: 1 }, 'A events');
      expectSame(refundEventCounts(g.trackingNumber), { REFUND_REQUESTED: 2, REFUND_REJECTED: 1 }, 'G events');
      expectSame(collectedMoney(a.trackingNumber), before, 'collected money is still unchanged');
      const slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
      expect(holdsAny(slice, [reason, staffReason, a.trackingNumber, g.trackingNumber, gPlaced.password]),
        'the API log holds no reason, Tracking Number or password').toBe(false);
      record(15, 'outbox-rows-listed-money-unchanged-log-clean');
      expect(expectStaffDetailResponse, 'the staff detail checker is part of the helpers').toBeDefined();
    } finally {
      for (const context of contexts.reverse()) await context.close();
    }
  });
