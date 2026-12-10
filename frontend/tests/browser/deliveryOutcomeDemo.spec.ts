import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { formatDateTime } from './accountRecoverySupport';
import { ApiSession, apiCustomer } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { signInWithCart, test } from './cartSupport';
import {
  catalogFingerprint, expectCustomerOrder, expectGuestView, expectOutcomeResponse, outcomeApi, outcomeCopy, outcomeUi,
  outOrder, retryInPage, returnInPage, staffOutcomeUi, syntheticNote,
} from './deliveryOutcomeSupport';
import { deliveryPerson, openDispatchDetail, settledGoto, userContext } from './dispatchSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { guestReviewOrder, moneyFingerprint, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { expectSame, historyUi, holdsAny, openOrdersFromAccount, orderHistoryCopy } from './orderHistorySupport';
import {
  expectStaffDetailResponse, expectStaffError, expectStaleAnswer, findInQueue, orderEventCounts, orderVersion, queueUi,
  staffOrderRoutes, staffOrdersApi, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, apiUrl, frontendUrl } from './testApi';

// Only this evidence-producing demo skips; the T5–T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 41 demonstration');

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
 * Ticket 41 T8 demonstration (E2E-41-30): implementation plan §2 Demo steps 1–10 with synthetic users. Browser
 * adaptations (one schema is shared by Chrome and Edge): usernames are random per run and the `curl.exe` steps are API
 * requests. Writes `steps.txt` per browser project under `MEDI_WISH_DEMO_DIR` with the revision and one PASS line per
 * step in fixed phrases: never a Tracking Number, id, password, mobile, address, name or note.
 *
 * Written test-first on 2026-12-10. Before the feature it fails at step 3: the delivery card has no **Delivered**.
 */
test('E2E-41-30 the delivery outcomes demo runs end to end', { tag: ['@t41', '@t41-T8'] },
  async ({ page, browser, actors, api, playwright }, testInfo) => {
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
    const products = await seedReviewProducts(admin, 'Outcome demo');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const d2 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(m.user);
    const staff = staffOutcomeUi(m.page);
    const guest = await browser.newContext({ baseURL: frontendUrl });
    const contexts = [m.context, guest];
    try {
      // 1: account Order A and guest Order G are confirmed, ready and picked up for D1.
      const a = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const gPlaced = await guestReviewOrder(playwright, 'plain', products);
      const g = await outOrder(mSession, gPlaced, d1);
      record(1, 'account-and-guest-orders-out-for-delivery');

      // 2: D1 sees A and G under To deliver.
      const d1Page = await userContext(browser, d1.user);
      contexts.push(d1Page.context);
      const delivery = outcomeUi(d1Page.page);
      const listed = await delivery.openFromAccount();
      expect(listed.items.map((item) => item.id).sort(), 'A and G to deliver').toEqual([a.orderId, g.orderId].sort());
      await expect(delivery.deliveredButton(a.trackingNumber)).toBeVisible();
      await expect(delivery.failedButton(g.trackingNumber)).toBeVisible();
      record(2, 'delivery-person-sees-both-orders-to-deliver');

      // 3: Delivered on A: the message, the list, the reload, the rows, K's chip and tracker.
      const outcome = await delivery.deliver(a.trackingNumber);
      await expectOutcomeResponse(outcome.answer, { id: a.orderId, status: 'DELIVERED', version: orderVersion(a.trackingNumber) });
      await expect(delivery.markedDelivered).toBeVisible();
      expect((await delivery.reload()).items.map((item) => item.id), 'A left To deliver').toEqual([g.orderId]);
      expect(statusEvents(a.trackingNumber).filter((event) => event.toStatus === 'DELIVERED').map((event) => event.actor),
        'one Delivered row by D1').toEqual([d1.user.username]);
      expect(orderEventCounts(a.trackingNumber).ORDER_DELIVERED, 'one delivered notice').toBe(1);
      const aStaff = await expectStaffDetailResponse(await staffOrdersApi(mSession).detail(a.orderId),
        storedOrderOf(a.trackingNumber), { id: a.orderId, version: orderVersion(a.trackingNumber) });
      expect(aStaff.payment.state, 'delivery collected nothing').toBe('NOT_COLLECTED');
      await signInWithCart(page, k);
      await settledGoto(page, '/account');
      await openOrdersFromAccount(page);
      await expect(historyUi(page).row(a.trackingNumber)).toContainText(orderHistoryCopy.statusDelivered);
      await expectCustomerOrder(page, a, 'DELIVERED', [d1.user.username]);
      record(3, 'delivered-recorded-list-reload-rows-and-customer-view');

      // 4: Couldn't deliver on G with a note.
      const note = syntheticNote();
      const failed = await delivery.fail(g.trackingNumber, note);
      await expectOutcomeResponse(failed.answer, { id: g.orderId, status: 'FAILED_DELIVERY', previousAttempt: { note } });
      await expect(delivery.failedRecorded).toBeVisible();
      expect(failed.list.items, 'G left To deliver').toEqual([]);
      record(4, 'failed-attempt-recorded-with-note');

      // 5: M sees G in the Failed delivery tab and its detail.
      const queue = queueUi(m.page);
      await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
      await queue.selectTab('FAILED_DELIVERY');
      expect(await findInQueue(mSession, g.trackingNumber, 'FAILED_DELIVERY'), 'G in the Failed delivery tab').not.toBeNull();
      await queue.showRow(g.trackingNumber, 'FAILED_DELIVERY');
      const gDetail = await openDispatchDetail(m.page, g);
      const failedAt = gDetail.history.find((entry) => entry.status === 'FAILED_DELIVERY')!.at;
      await expect(staff.lastAttempt).toHaveText(outcomeCopy.lastAttempt(formatDateTime(failedAt), note));
      await staff.open(staff.history);
      await expect(staff.history).toContainText(outcomeCopy.failedEntry(formatDateTime(failedAt), d1.user.username, note));
      await expect(staff.arrangeRetry, 'Arrange retry is the primary action').toHaveClass(/btn-primary/);
      await expect(staff.recordReturn).toBeVisible();
      record(5, 'staff-see-failed-order-with-note-and-actions');

      // 6: retry keeping D1: Out, a second out-for-delivery notice, and D1 sees the Retry chip and previous attempt.
      await expectStaffDetailResponse(await retryInPage(m.page, { keep: d1.user.username }), storedOrderOf(g.trackingNumber),
        { id: g.orderId, version: orderVersion(g.trackingNumber) });
      await expect(staff.retrySent).toBeVisible();
      expect(orderEventCounts(g.trackingNumber).ORDER_OUT_FOR_DELIVERY, 'a second out-for-delivery notice').toBe(2);
      const again = await delivery.reload();
      expect(again.items.map((item) => item.id), 'G is back with D1').toEqual([g.orderId]);
      await expect(delivery.retryChip(g.trackingNumber)).toBeVisible();
      await expect(delivery.previousAttempt(g.trackingNumber)).toContainText(note);
      record(6, 'retry-sent-out-again-with-retry-chip');

      // 7: failed again, then Record return: Returned and no money, refund or product row changed.
      const secondNote = syntheticNote();
      await expectOutcomeResponse((await delivery.fail(g.trackingNumber, secondNote)).answer,
        { id: g.orderId, status: 'FAILED_DELIVERY' });
      const money = moneyFingerprint(g.trackingNumber);
      const catalog = catalogFingerprint(g.trackingNumber);
      await openDispatchDetail(m.page, g);
      const returned = await expectStaffDetailResponse(await returnInPage(m.page), storedOrderOf(g.trackingNumber),
        { id: g.orderId, version: orderVersion(g.trackingNumber) });
      expect(returned.status, 'Returned').toBe('RETURNED');
      await expect(staff.returnRecorded).toBeVisible();
      expectSame(moneyFingerprint(g.trackingNumber), money, 'the accepted money is unchanged');
      expectSame(catalogFingerprint(g.trackingNumber), catalog, 'the catalog is unchanged');
      record(7, 'second-failure-then-return-recorded-nothing-refunded');

      // 8: two tabs for D1: Delivered in one, the stale Couldn't deliver in the other.
      const b = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const second = await userContext(browser, d1.user);
      contexts.push(second.context);
      const other = outcomeUi(second.page);
      await delivery.reload();
      await other.openFromAccount();
      await expectOutcomeResponse((await delivery.deliver(b.trackingNumber)).answer, { id: b.orderId, status: 'DELIVERED' });
      await expectStaleAnswer((await other.fail(b.trackingNumber, syntheticNote())).answer);
      await expect(other.alreadyUpdated).toBeVisible();
      expect(statusEvents(b.trackingNumber).map((event) => event.toStatus), 'only one outcome was written')
        .toEqual(['CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'DELIVERED']);
      record(8, 'stale-second-tab-told-already-updated');

      // 9: API refusals: Delivered again 409, another DeliveryPerson 404, a Customer 403, retry by D1 403, anonymous 401.
      const customer = await apiCustomer(api);
      await expectStaleAnswer(await outcomeApi(d1.session).delivered(a.orderId, orderVersion(a.trackingNumber)));
      await expectStaffError(await outcomeApi(d2.session).delivered(a.orderId, orderVersion(a.trackingNumber)), 404, 'NOT_FOUND');
      await expectStaffError(await outcomeApi(customer.session).delivered(a.orderId, orderVersion(a.trackingNumber)), 403,
        'ACCESS_DENIED');
      await expectStaffError(await outcomeApi(d1.session).retry(g.orderId, orderVersion(g.trackingNumber), d1.id), 403,
        'ACCESS_DENIED');
      await expectStaffError(await api.post(`${apiUrl}/api/delivery/orders/${a.orderId}/delivered`, {
        headers: { 'Content-Type': 'application/json' }, data: JSON.stringify({ version: orderVersion(a.trackingNumber) }),
      }), 401, 'AUTHENTICATION_REQUIRED');
      record(9, 'wrong-actors-and-states-refused');

      // 10: G's tracking shows Returned and no tracker; the log holds no note, recipient, mobile or address.
      const gPage = await guest.newPage();
      await settledGoto(gPage, guestTrackingRoutes.formPage);
      await trackOrder(gPage, g.trackingNumber, gPlaced.password);
      await expectGuestView(gPage, 'RETURNED', [note, secondNote, d1.user.username]);
      const stored = [a, b, g].map((order) => storedOrderOf(order.trackingNumber));
      const slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
      expect(holdsAny(slice, [note, secondNote, ...stored.flatMap((order) => [order.recipientName, order.mobile, order.addressLine])]),
        'the API log holds no note, recipient, mobile or address').toBe(false);
      record(10, 'guest-sees-returned-without-tracker-log-clean');
    } finally {
      for (const context of contexts.reverse()) await context.close();
    }
  });
