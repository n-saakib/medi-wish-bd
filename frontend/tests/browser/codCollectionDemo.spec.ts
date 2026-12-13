import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { ApiSession, apiCustomer, apiStaff } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { signInWithCart, test } from './cartSupport';
import {
  collectedExpectation, collectionApi, collectionCopy, collectionRoutes, collectionRows, collectionTotal, collectionUi,
  deliveredAt, dispatchedAt, expectCollectionAnswer, minuteFloor, moneyDifference, moneySum, moneyTimes,
  openCollectionDetail, queueTabOrder, recordBody, shiftMinutes,
} from './codCollectionSupport';
import { deliveredOrder, expectCustomerOrder, expectGuestView } from './deliveryOutcomeSupport';
import { deliveryPerson, settledGoto } from './dispatchSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { guestReviewOrder, moneyFingerprint, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { expectSame, holdsAny } from './orderHistorySupport';
import {
  expectStaffError, expectStaleAnswer, findInQueue, orderEventCounts, orderVersion, queueUi, staffOrderRoutes,
  staffOrdersCopy, storedOrderOf,
} from './staffOrdersSupport';
import { pendingExcess, refundCheck, refundRequestUi, type RefundEntryExpectation } from './refundSupport';
import { completeLogLines } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, apiUrl, frontendUrl } from './testApi';

// Only this evidence-producing demo skips; the T5–T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 42 demonstration');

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
 * Ticket 42 T8 demonstration (E2E-42-30): implementation plan §2 Demo steps 1-8 with synthetic users. Browser
 * adaptations (one schema is shared by Chrome and Edge): usernames are random per run and the `curl.exe` steps are API
 * requests. Writes `steps.txt` per browser project under `MEDI_WISH_DEMO_DIR` with the revision and one PASS line per
 * step in fixed phrases: never a Tracking Number, id, amount, note, reason, password, mobile, address or name.
 *
 * Written test-first on 2026-12-10. Before the feature it fails at step 2: there is no **Cash to record** tab.
 */
test('E2E-42-30 the cash collection demo runs end to end', { tag: ['@t42', '@t42-T8'] },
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
    const products = await seedReviewProducts(admin, 'Collection demo');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const x = await staffContext(browser, 'admin');
    const mSession = await ApiSession.signIn(m.user);
    const guest = await browser.newContext({ baseURL: frontendUrl });
    const contexts = [m.context, x.context, guest];
    const mine = collectionUi(m.page);
    const theirs = collectionUi(x.page);
    try {
      // 1: account Order A and guest Order G are Delivered; no collection row; the payment reads NOT_COLLECTED.
      const a = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
      const gPlaced = await guestReviewOrder(playwright, 'plain', products);
      const g = await deliveredOrder(mSession, gPlaced, d1);
      const payableA = storedOrderOf(a.trackingNumber).originalTotal;
      const payableG = storedOrderOf(g.trackingNumber).originalTotal;
      const total = collectionTotal();
      expect(collectionRows(a.trackingNumber).length, 'delivery wrote no collection for A').toBe(0);
      expect(collectionRows(g.trackingNumber).length, 'delivery wrote no collection for G').toBe(0);
      await openCollectionDetail(m.page, a);
      await expect(mine.chip('NOT_COLLECTED')).toBeVisible();
      record(1, 'orders-delivered-and-nothing-collected');

      // 2: M finds A and G, oldest first, under Cash to record.
      const queue = queueUi(m.page);
      await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
      await queue.selectTab('CASH_TO_RECORD');
      await expect(queue.caption).toHaveText(staffOrdersCopy.caption.CASH_TO_RECORD);
      for (const order of [a, g]) {
        expect(await findInQueue(mSession, order.trackingNumber, 'CASH_TO_RECORD'), 'listed under Cash to record').not.toBeNull();
      }
      expect([...queueTabOrder].at(-1), 'All stays the last tab').toBe(staffOrdersCopy.tabs.ALL);
      record(2, 'cash-to-record-lists-both-orders');

      // 3: A's detail: one primary action, chip not collected.
      await openCollectionDetail(m.page, a);
      await expect(mine.recordButton).toBeVisible();
      await expect(mine.recordButton).toHaveClass(/btn-primary/);
      await expect(mine.chip('NOT_COLLECTED')).toBeVisible();
      record(3, 'record-action-offered-and-state-not-collected');

      // 4: record with the prefilled amount and time; reload keeps COLLECTED; status Delivered; no outbox row.
      const events = orderEventCounts(a.trackingNumber);
      const money = moneyFingerprint(a.trackingNumber);
      await mine.openRecord(a.trackingNumber);
      await expect(mine.amount).toHaveValue(payableA);
      await expectCollectionAnswer(await mine.record(), a, collectedExpectation(payableA, payableA, { actor: m.user.username }));
      await expect(mine.recordedNotice).toBeVisible();
      expect(await findInQueue(mSession, a.trackingNumber, 'CASH_TO_RECORD'), 'A left Cash to record').toBeNull();
      await openCollectionDetail(m.page, a, collectedExpectation(payableA, payableA, { actor: m.user.username }), { reload: true });
      await expect(mine.chip('COLLECTED')).toBeVisible();
      await mine.openPayment();
      await mine.expectRow(collectionCopy.collected, payableA);
      expect(storedOrderOf(a.trackingNumber).status, 'still Delivered').toBe('DELIVERED');
      expect(orderEventCounts(a.trackingNumber), 'no new notice').toEqual(events);
      expectSame(moneyFingerprint(a.trackingNumber).accepted, money.accepted, 'the accepted money is unchanged');
      record(4, 'collection-recorded-and-kept-after-reload');

      // 5: a second tab at the old version is refused with the stale alert; one active row.
      const second = await staffContext(browser, 'moderator');
      contexts.push(second.context);
      const other = collectionUi(second.page);
      await openCollectionDetail(x.page, g);
      await openCollectionDetail(second.page, g);
      await expectCollectionAnswer(await collectionApi(mSession).record(g.orderId, recordBody({
        version: orderVersion(g.trackingNumber), amount: payableG, collectedAt: minuteFloor(deliveredAt(g.trackingNumber)),
      })), g, collectedExpectation(payableG, payableG, { actor: m.user.username }));
      await other.openRecord(g.trackingNumber);
      await other.fillRecord({ amount: moneySum(payableG, '1.00') });
      const stale = await other.record({ note: 'Synthetic: stale tab' });
      await expectStaleAnswer(stale);
      await expect(other.stale).toBeVisible();
      expect(collectionRows(g.trackingNumber).filter((row) => !row.voided).length, 'one active row for G').toBe(1);
      record(5, 'stale-second-tab-refused-one-active-row');

      // 6: the mistaken amount on G is voided with a reason and recorded again with an excess and a note.
      await expectCollectionAnswer(await collectionApi(mSession).void(g.orderId, {
        version: orderVersion(g.trackingNumber), reason: 'Synthetic: recorded by mistake',
      }), g, { entries: 1, voided: 1 });
      const mistaken = moneyTimes(payableG, 10);
      await openCollectionDetail(m.page, g, { entries: 1, voided: 1 });
      await mine.openRecord(g.trackingNumber);
      await mine.fillRecord({ amount: mistaken });
      await expect(mine.hint(moneyDifference(mistaken, payableG), 'more')).toBeVisible();
      await expect(mine.noteLabel('required')).toBeVisible();
      await mine.recordSubmit.click();
      await expect(mine.recordError(collectionCopy.noteError)).toBeVisible();
      await mine.fillRecord({ note: 'Synthetic: paid in full' });
      await expectCollectionAnswer(await mine.record(), g,
        collectedExpectation(payableG, mistaken, { entries: 2, voided: 1, actor: m.user.username, note: 'Synthetic: paid in full' }));
      await openCollectionDetail(x.page, g, collectedExpectation(payableG, mistaken,
        { entries: 2, voided: 1, actor: m.user.username, note: 'Synthetic: paid in full' }));
      await theirs.openPayment();
      await theirs.openVoid();
      // Ticket 35 (D14, A7): X's void withdraws the mistake's excess request; the record below opens a new one for 4.00.
      const withdrawn: RefundEntryExpectation = {
        source: 'COLLECTION_EXCESS', state: 'WITHDRAWN', requestedAmount: moneyDifference(mistaken, payableG), decidedBy: x.user.username,
      };
      await expectCollectionAnswer(await theirs.void('Synthetic: typed ten times the amount'), g,
        { entries: 2, voided: 2, refund: refundCheck({ refundable: '0.00', refunds: [withdrawn] }) });
      await expect(theirs.voidedNotice).toBeVisible();
      expect(await findInQueue(mSession, g.trackingNumber, 'CASH_TO_RECORD'), 'G is back under Cash to record').not.toBeNull();
      const right = moneySum(payableG, '4.00');
      await theirs.openRecord(g.trackingNumber);
      await theirs.fillRecord({ amount: right, receivedAt: undefined });
      await expectCollectionAnswer(await theirs.record({ note: 'Synthetic: no change returned' }), g,
        collectedExpectation(payableG, right, {
          entries: 3, voided: 2, actor: x.user.username, note: 'Synthetic: no change returned',
          refund: refundCheck({ openRefund: '4.00', refundable: payableG, refunds: [withdrawn, pendingExcess('4.00')] }),
        }));
      await theirs.openPayment();
      await theirs.expectRow(collectionCopy.more, '4.00');
      record(6, 'mistake-voided-and-recorded-again-with-excess');

      // 7: API refusals.
      const customer = await apiCustomer(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const c = await deliveredOrder(mod.session, await plainOrder(api, k, products), d1);
      const at = minuteFloor(deliveredAt(c.trackingNumber));
      const payableC = storedOrderOf(c.trackingNumber).originalTotal;
      const own = collectionApi(mod.session);
      await expectStaleAnswer(await own.record(a.orderId, recordBody({ version: orderVersion(a.trackingNumber), amount: payableA, collectedAt: at })));
      await expectStaffError(await collectionApi(d1.session).record(c.orderId, recordBody({
        version: orderVersion(c.trackingNumber), amount: payableC, collectedAt: at })), 403, 'ACCESS_DENIED');
      await expectStaffError(await collectionApi(customer.session).record(c.orderId, recordBody({
        version: orderVersion(c.trackingNumber), amount: payableC, collectedAt: at })), 403, 'ACCESS_DENIED');
      await expectStaffError(await api.post(`${apiUrl}${collectionRoutes.record(c.orderId)}`, {
        headers: { 'Content-Type': 'application/json' }, data: '{}' }), 401, 'AUTHENTICATION_REQUIRED');
      const version = orderVersion(c.trackingNumber);
      for (const body of [
        { version, amount: '0', collectedAt: at, note: null }, { version, amount: '-1', collectedAt: at, note: null },
        { version, amount: '1.234', collectedAt: at, note: null },
        { version, amount: payableC, collectedAt: shiftMinutes(Date.now(), 60), note: null },
        { version, amount: payableC, collectedAt: shiftMinutes(dispatchedAt(c.trackingNumber), -10), note: null },
        { version, amount: moneyDifference(payableC, '1.00'), collectedAt: at, note: null },
      ]) {
        await expectStaffError(await own.raw('POST', collectionRoutes.record(c.orderId), JSON.stringify(body),
          { 'Content-Type': 'application/json' }), 400, 'INVALID_REQUEST');
      }
      expect(collectionRows(c.trackingNumber).length, 'no refusal wrote a row').toBe(0);
      record(7, 'wrong-actors-states-and-bodies-refused');

      // 8: K's account view shows Delivered; G's guest tracking shows Delivered and the excess refund request; the log holds no amount, note or reason.
      await signInWithCart(page, k);
      await expectCustomerOrder(page, a, 'DELIVERED', [m.user.username]);
      const gPage = await guest.newPage();
      await settledGoto(gPage, guestTrackingRoutes.formPage);
      await trackOrder(gPage, g.trackingNumber, gPlaced.password);
      await expectGuestView(gPage, 'DELIVERED', ['Synthetic: no change returned', x.user.username]);
      const gRefund = refundRequestUi(gPage);
      await expect(gRefund.chipRequested, 'the 4.00 excess shows the guest a refund request').toBeVisible();
      await expect(gRefund.anyYourReason, 'an excess request has no customer reason').toHaveCount(0);
      const slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
      expect(holdsAny(slice, ['Synthetic: paid in full', 'Synthetic: no change returned', 'Synthetic: typed ten times the amount',
        'Synthetic: recorded by mistake', 'Synthetic: stale tab', mistaken, right]), 'the API log holds no amount, note or reason')
        .toBe(false);
      expect(collectionTotal().rows, 'two more active collections were counted').toBe(total.rows + 2);
      record(8, 'customer-view-delivered-guest-refund-requested-log-clean');
    } finally {
      for (const context of contexts.reverse()) await context.close();
    }
  });
