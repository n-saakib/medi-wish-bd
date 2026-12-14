import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { ApiSession, apiStaff } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { collectionUi, openCollectionDetail } from './codCollectionSupport';
import { dateOffset } from './discountSupport';
import { deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { seedDeliveryOutcome } from './notificationFailureSeeds';
import { plainOrder } from './manualReviewSupport';
import { expectSame, holdsAny } from './orderHistorySupport';
import {
  dhakaDay, absentFromRefundsToSend, accountSender, approvedCustomer, approvedPayment, approvedRefund, collectedMoney, expectedRecord,
  moveCollectionBack, openCustomerOrder, recordRefundUi, recordedPayment, recordedRows, refundDateLabel, refundEventCounts,
  refundRequestUi, refundableOrder, refundedCustomer, seedRecordProducts, showRefundToSendRow, staffRefundUi,
  syntheticRefundNote, syntheticRefundReference,
} from './refundSupport';
import { queueUi, staffOrderRoutes } from './staffOrdersSupport';
import { completeLogLines } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath } from './testApi';

// Only this evidence-producing demo skips; the T5-T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 36 demonstration');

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
 * Ticket 36 T8 demonstration (E2E-36-30): implementation plan section 2 Demo steps 1-8 with synthetic users. The
 * Order's collection is moved back 3 days (the Delivered status change stays) so "yesterday" is within the date input's
 * `min`. Writes `steps.txt` per browser project under `MEDI_WISH_DEMO_DIR` with the revision and one PASS line per step
 * in fixed phrases: never a Tracking Number, id, amount, reference, note, password, mobile, address or name.
 *
 * Written test-first on 2026-12-14. Before the feature it fails at step 3: there is no **Record refund sent**.
 */
test('E2E-36-30 the recorded refund demo runs end to end', { tag: ['@t36', '@t36-T8'] },
  async ({ browser, actors, api }, testInfo) => {
    test.setTimeout(900_000);
    const day = dhakaDay();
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
    const products = await seedRecordProducts(admin, 'Refund record demo');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const b = await apiStaff(api, 'ADMIN');
    const mSession = await ApiSession.signIn(m.user);
    const kSession = await ApiSession.signIn(k);
    const kPage = await userContext(browser, k, null);
    const second = await m.context.newPage();
    const ui = refundRequestUi(kPage.page);
    const mine = recordRefundUi(m.page);
    const stale = recordRefundUi(second);
    const secondRefund = staffRefundUi(second);
    const queue = queueUi(m.page);
    try {
      // 1: a collected account Order; the customer asks; Moderator A approves 200.
      const a = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
      const payable = a.amount;
      moveCollectionBack(a.trackingNumber, 3);
      const today = day.today;
      const yesterday = dateOffset(today, -1);
      const money = collectedMoney(a.trackingNumber);
      const approval = await approvedRefund(mSession, m.user.username, accountSender(kSession), a, a, { amount: '200.00' });
      await openCustomerOrder(kPage.page, a, approvedCustomer(payable, approval));
      await expect(ui.chipApproved('200.00')).toBeVisible();
      record(1, 'collected-order-request-approved');

      // 2: the Order shows on Refunds to send.
      await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
      await queue.selectTab('REFUNDS_TO_SEND');
      await showRefundToSendRow(m.page, mSession, a.trackingNumber);
      record(2, 'order-listed-under-refunds-to-send');

      // 3: A records 200 dated yesterday with a reference.
      const reference = syntheticRefundReference();
      await openCollectionDetail(m.page, a, approvedPayment(approval));
      await openCollectionDetail(second, a, approvedPayment(approval));
      await mine.open();
      const answer = await mine.record({ date: yesterday, reference }, '200.00');
      expect(answer.status(), 'the record is accepted').toBe(200);
      await expect(mine.recordedNotice).toBeVisible();
      expect(await absentFromRefundsToSend(mSession, a.trackingNumber), 'recorded: gone from Refunds to send').toBe(true);
      record(3, 'moderator-recorded-the-refund-with-date-and-reference');

      // 4: the customer sees Refunded and the date; the Refunded row; Paid stays.
      const first = expectedRecord(approval, m.user.username, { amount: '200.00', refundedOn: yesterday, reference });
      await openCustomerOrder(kPage.page, a, refundedCustomer(payable, first, approval.reason));
      await expect(ui.chipRefunded('200.00')).toBeVisible();
      await expect(kPage.page.getByRole('main').getByText(new RegExp(`Sent on ${refundDateLabel(yesterday)}`))).toBeVisible();
      await ui.expectRefundedRow('200.00');
      await ui.expectPaid(payable);
      record(4, 'customer-sees-refunded-sent-on-date-and-paid-unchanged');

      // 5: staff see the totals, the evidence line and the refunded void line.
      await openCollectionDetail(m.page, a, recordedPayment(payable, first), { reload: true });
      await expect(mine.evidence('200.00', refundDateLabel(yesterday), m.user.username, reference)).toBeVisible();
      await mine.staff.expectTotals({ completed: '200.00', open: '0.00', refundable: '840.00' });
      await collectionUi(m.page).openPayment();
      await expect(mine.staff.refundedVoidLine).toBeVisible();
      await expect(mine.staff.voidButton).toHaveCount(0);
      record(5, 'staff-see-totals-evidence-and-refunded-void-line');

      // 6: Record in a stale tab gets the stale alert; one Refund exists.
      await expect(stale.recordButton).toBeVisible();
      await stale.open();
      await stale.fill({ date: yesterday, reference: syntheticRefundReference() });
      const refused = await stale.press('200.00');
      expect(refused.status(), 'the stale record is refused').toBe(409);
      await expect(secondRefund.stale).toBeVisible();
      expectSame(recordedRows(a.trackingNumber).map((row) => row.amount), ['200.00'], 'one Refund');
      record(6, 'stale-tab-refused-one-refund');

      // 7: the customer asks again; B approves 300; A records 250 with a note and the rest closes.
      const again = await approvedRefund(b.session, b.user.username, accountSender(kSession), a, a, { amount: '300.00', earlier: first.entries });
      const note = syntheticRefundNote();
      const secondReference = syntheticRefundReference();
      await openCollectionDetail(m.page, a, approvedPayment(again), { reload: true });
      await mine.open();
      await mine.fill({ amount: '250.00', reference: secondReference, note });
      await expect(mine.restCloses('50.00')).toBeVisible();
      const recorded = await mine.press('250.00');
      expect(recorded.status(), 'the second record is accepted').toBe(200);
      const both = expectedRecord(again, m.user.username, { amount: '250.00', refundedOn: today, reference: secondReference, note });
      await mine.staff.expectTotals({ completed: '450.00', open: '0.00', refundable: '590.00' });
      await openCustomerOrder(kPage.page, a, refundedCustomer(payable, both, again.reason));
      await ui.expectRefundedRow('450.00');
      expectSame(recordedRows(a.trackingNumber).map((row) => row.amount), ['200.00', '250.00'], 'two Refunds, oldest first');
      record(7, 'second-cycle-recorded-short-with-note-rest-closed');

      // 8: the notices exist; a failed send leaves both Refunds unchanged.
      expectSame(refundEventCounts(a.trackingNumber), { REFUND_REQUESTED: 2, REFUND_APPROVED: 2, REFUND_COMPLETED: 2 }, 'A events');
      const failed = await seedDeliveryOutcome(a.trackingNumber, 'REFUND_COMPLETED', 'SMS', 'REJECTED', { occurrence: 1 });
      expect(failed.state, 'the stand-in SMS failed').toBe('FAILED');
      expectSame(recordedRows(a.trackingNumber).map((row) => row.amount), ['200.00', '250.00'], 'both Refunds are unchanged');
      expectSame(collectedMoney(a.trackingNumber), money, 'the collected money is unchanged');
      const slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
      expect(holdsAny(slice, [reference, secondReference, note, a.trackingNumber, k.email]),
        'the API log holds no reference, note, Tracking Number or email').toBe(false);
      record(8, 'notices-listed-failed-send-leaves-refunds-unchanged-log-clean');
    } finally {
      for (const context of [kPage.context, m.context].reverse()) await context.close();
      day.assertSameDay();
    }
  });
