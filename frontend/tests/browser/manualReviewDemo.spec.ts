import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
import { ApiSession, apiCustomer } from './apiSession';
import { expect, getProduct, staffContext, updateProduct } from './catalogSupport';
import { test } from './cartSupport';
import { guestTrackingRoutes, trackingUi, trackOrder } from './guestTrackingSupport';
import {
  approveInPage, countReviewCommands, flaggedOrder, guestReviewOrder, manualReviewCopy, mixedOrder, plainOrder,
  rejectInPage, reviewApi, reviewRows, reviewUi, seedReviewProducts, syntheticReason,
} from './manualReviewSupport';
import { awaitDeliveryState, parseCapturedMessage } from './notificationStatus';
import { orderHistoryCopy } from './orderHistorySupport';
import {
  captureNames, confirmInPage, expectStaffDetailResponse, expectStaffError, findInQueue, newCaptures, openStaffDetail,
  orderVersion, queueUi, signInFor, staffOrderRoutes, staffOrdersApi, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi, signedInModerator, signIn } from './support';
import { apiUrl, frontendUrl, testNotificationCaptureVariable } from './testApi';

// Only this evidence-producing demo skips; the T5–T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 37 demonstration');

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
 * Ticket 37 T8 demonstration (E2E-37-30): the plan's demo steps in the browser and API with synthetic values. Writes
 * `steps.txt` per browser project under `MEDI_WISH_DEMO_DIR` with the revision and one PASS line per step in fixed
 * phrases: never a Tracking Number, Order id, password, mobile, address or reason.
 *
 * Written test-first on 2026-12-09. Before the feature it fails at step 1: the Review queue answers 400.
 */
test('E2E-37-30 the manual Order review demo runs end to end', { tag: ['@t37', '@t37-T8'] },
  async ({ page, browser, actors, api, playwright }, testInfo) => {
    test.setTimeout(600_000);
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
    const captures = process.env[testNotificationCaptureVariable];
    expect(captures, 'the run capture directory from the test API setup').toBeTruthy();

    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Demo');
    const k = await registerThroughApi(api);
    const a = await flaggedOrder(api, k, products);
    const c = await mixedOrder(api, k, products);
    const n = await plainOrder(api, k, products);
    const d = await flaggedOrder(api, k, products);
    const g = await guestReviewOrder(playwright, 'flagged', products);
    const m = await signedInModerator(page);
    const mSession = await ApiSession.signIn(m);
    const queue = queueUi(page);
    const review = reviewUi(page);
    const x = await staffContext(browser, 'admin');
    const signInX = signInFor(x.user);
    const guest = await browser.newContext({ baseURL: frontendUrl });
    try {
      // 1: flagged and mixed Orders wait in the Review tab; a plain Order does not.
      await queue.open();
      await queue.selectTab('REVIEW');
      for (const order of [a, c]) expect(await findInQueue(mSession, order.trackingNumber, 'REVIEW'), 'waits').not.toBeNull();
      expect(await findInQueue(mSession, n.trackingNumber, 'REVIEW'), 'the plain Order does not wait').toBeNull();
      await queue.showRow(a.trackingNumber, 'REVIEW');
      record(1, 'flagged-and-mixed-orders-wait-in-review-plain-does-not');

      // 2: a Moderator approves A; the approval survives a confirmation.
      await openStaffDetail(page, a.orderId, storedOrderOf(a.trackingNumber),
        { review: 'PENDING', version: orderVersion(a.trackingNumber) });
      expect((await approveInPage(page)).status(), 'the approval').toBe(200);
      await expect(review.approvedStatus).toBeVisible();
      const confirmed = await expectStaffDetailResponse(await confirmInPage(page), storedOrderOf(a.trackingNumber),
        { id: a.orderId, review: 'APPROVED', version: orderVersion(a.trackingNumber) });
      expect([confirmed.status, confirmed.review], 'Confirmed and still Approved').toEqual(['CONFIRMED', 'APPROVED']);
      record(2, 'moderator-approval-survives-confirmation');

      // 3: an Admin rejects guest G with a reason; G is Cancelled and the guest gets one SMS notice.
      await awaitDeliveryState(signInX, g.trackingNumber, 'SMS', 'SENT', 30_000, apiUrl, 'ORDER_PLACED');
      const baseline = captureNames(captures!);
      const reason = syntheticReason();
      await openStaffDetail(x.page, g.orderId, storedOrderOf(g.trackingNumber),
        { review: 'PENDING', version: orderVersion(g.trackingNumber) });
      const rejected = await expectStaffDetailResponse(await rejectInPage(x.page, reason), storedOrderOf(g.trackingNumber),
        { id: g.orderId, review: 'REJECTED', version: orderVersion(g.trackingNumber) });
      expect(rejected.status, 'G is Cancelled').toBe('CANCELLED');
      await awaitDeliveryState(signInX, g.trackingNumber, 'SMS', 'SENT', 30_000, apiUrl, 'ORDER_REJECTED');
      const ours = newCaptures(captures!, baseline).filter((file) => file.text.includes(g.trackingNumber));
      expect(ours, 'one new capture for G').toHaveLength(1);
      expect(parseCapturedMessage(ours[0]).text === manualReviewCopy.rejectionText(g.trackingNumber, reason),
        'the rejection SMS').toBe(true);
      const guestPage = await guest.newPage();
      await guestPage.goto(guestTrackingRoutes.formPage);
      await trackOrder(guestPage, g.trackingNumber, g.password);
      await expect(trackingUi(guestPage).chip).toHaveText(orderHistoryCopy.statusCancelled);
      record(3, 'admin-rejection-cancels-guest-order-and-sends-one-sms');

      // 4: a blank reason is refused in the dialog and sends nothing.
      const commands = countReviewCommands(page);
      await openStaffDetail(page, d.orderId, storedOrderOf(d.trackingNumber),
        { review: 'PENDING', version: orderVersion(d.trackingNumber) });
      await review.reject.click();
      await review.reason.fill('   ');
      await review.dialogReject.click();
      await expect(review.reasonError).toBeVisible();
      expect(commands.all(), 'no request').toBe(0);
      await review.keepOrder.click();
      record(4, 'blank-reason-refused-without-a-request');

      // 5: clearing the Product's review flag does not approve the existing Order.
      await updateProduct(admin, await getProduct(admin, products.flagged.id), { requireValidation: false });
      await openStaffDetail(page, d.orderId, storedOrderOf(d.trackingNumber),
        { review: 'PENDING', version: orderVersion(d.trackingNumber) });
      await expect(review.cardHeading).toBeVisible();
      expect(reviewRows(d.trackingNumber), 'no review row').toEqual([]);
      const f2 = await flaggedOrder(api, k, products);
      expect((await findInQueue(mSession, f2.trackingNumber, 'PLACED'))?.item.review,
        'a new Order of F is not reviewed (the flag edit took effect)').toBe('NOT_REQUIRED');
      record(5, 'product-flag-change-does-not-approve-existing-order');

      // 6: a Customer is refused on the staff page and the review routes.
      const customer = await apiCustomer(api);
      try {
        await expectStaffError(await staffOrdersApi(customer.session).queue(), 403, 'ACCESS_DENIED');
        await expectStaffError(await reviewApi(customer.session).approve(d.orderId, orderVersion(d.trackingNumber)), 403,
          'ACCESS_DENIED');
      } finally {
        await customer.session.dispose();
      }
      const customerContext = await browser.newContext({ baseURL: frontendUrl });
      try {
        const customerPage = await customerContext.newPage();
        await signIn(customerPage, k.username, k.password);
        await expect(customerPage, 'K is signed in').not.toHaveURL(/\/sign-in(?:\?|$)/);
        for (const target of [staffOrderRoutes.queuePage, staffOrderRoutes.detailPage(d.orderId)]) {
          await customerPage.goto(target);
          await expect(customerPage, 'the Customer is sent to the account page').toHaveURL('/account');
        }
      } finally {
        await customerContext.close();
      }
      record(6, 'customer-refused-on-staff-routes');
    } finally {
      await mSession.dispose();
      await guest.close();
      await x.context.close();
    }
  });
