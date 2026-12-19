import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  awaitClosed, closeAccountLink, closeInPage, closureCopy, closureRoutes, closureStateById, closureUi,
  completionAudits, expectClosedAnswer, expectClosureView, expectCompleted, finishingFixture, historyFixture, reopenClosure,
} from './accountClosureSupport';
import { apiStaff } from './apiSession';
import { test, waitForHydration } from './cartSupport';
import { expect } from './catalogSupport';
import { collectionApi, deliveredAt, minuteFloor, moneySum, recordBody, syntheticCollectionNote, syntheticVoidReason, voidBody }
  from './codCollectionSupport';
import { settledGoto, userContext } from './dispatchSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { holdsAny } from './orderHistorySupport';
import { dhakaDay, refundApi, refundRecordBody, reviewBody, syntheticDecisionReason, syntheticRefundReference } from './refundSupport';
import { copyText } from './searchSupport';
import { orderVersion, staffDetailUi, staffOrderRoutes, storedOrderOf } from './staffOrdersSupport';
import { completeLogLines } from './storefrontSupport';
import { signIn } from './support';
import { apiLogPath, closureSweepVariable, frontendUrl } from './testApi';

// Only this evidence-producing demo skips; the T5-T7 specs run without an evidence folder or the sweep.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 47 demonstration');
test.skip(!process.env[closureSweepVariable], 'Set MEDI_WISH_TEST_CLOSURE_SWEEP=PT1S: the waiting account completes through the sweep');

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
 * Ticket 47 T8 demonstration (E2E-47-30): an immediate closure that signs the Customer out and refuses a new sign-in; a
 * waiting closure completed when a refund is recorded and a collection is made (the open count follows); the old tab
 * sent to sign-in; the retained Orders readable by staff; a late correction that changes nothing about the closure; a
 * guest Order still tracked; the API log. Writes `steps.txt` per browser project under `MEDI_WISH_DEMO_DIR` with the
 * revision and one PASS line per step in fixed phrases: never a password, Tracking Number, id, mobile, address, name or
 * product. Needs both variables: `MEDI_WISH_DEMO_DIR` and the sweep opt-in `MEDI_WISH_TEST_CLOSURE_SWEEP`.
 *
 * Written test-first on 2026-12-19. Before the feature it fails at step 1: E1 answers `CLOSURE_REQUESTED`.
 */
test('E2E-47-30 the account closure completion demo runs end to end', { tag: ['@t47', '@t47-T8', '@t47-sweep'] },
  async ({ browser, page, actors, api, playwright }, testInfo) => {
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
    const day = dhakaDay();

    const h = await historyFixture({ api, actors, playwright }, { kinds: ['settled'] });
    const f = await finishingFixture({ api, actors, playwright });
    const admin = await apiStaff(api, 'ADMIN');
    const ui = closureUi(page);
    const guest = await browser.newContext({ baseURL: frontendUrl });
    const s2 = await userContext(browser, f.k);
    const staff = await userContext(browser, f.mod.user, null);
    const ui2 = closureUi(s2.page);
    const secrets = [
      h.k.password, h.k.mobile, h.k.email, f.k.password, f.k.mobile, f.k.email, h.settled!.trackingNumber,
      f.refundable.trackingNumber, f.uncollected.trackingNumber, f.settled.trackingNumber, f.gOrder.trackingNumber,
      f.gOrder.password,
    ];
    try {
      await expect(staff.page, 'M signed in').not.toHaveURL(/\/sign-in/);
      // 1: an account with nothing open is closed at once and signed out.
      await signIn(page, h.k.username, h.k.password);
      await expect(page).toHaveURL(closureRoutes.account);
      await closeAccountLink(page).click();
      await expect(ui.heading).toBeVisible();
      await expect(ui.deletion(0)).toBeVisible();
      await waitForHydration(ui.password);
      await expectClosedAnswer(await closeInPage(page, h.k.password));
      await expect.poll(() => new URL(page.url()).pathname).toBe('/');
      await expect(page.getByRole('status').filter({ hasText: copyText(closureCopy.accountClosed) })).toBeVisible();
      expectCompleted(h.userId);
      record(1, 'closed-at-once-and-signed-out');

      // 2: a new sign-in is refused with the generic failure.
      await signIn(page, h.k.username, h.k.password);
      await expect(page.getByRole('alert').filter({ hasText: copyText(closureCopy.authenticationFailed) })).toBeVisible();
      record(2, 'sign-in-refused-after-closure');

      // 3: a waiting account asks to close and shows its open count, which follows each resolved item.
      await reopenClosure(s2.page);
      await expect(ui2.deletion(f.openItems)).toBeVisible();
      await waitForHydration(ui2.password);
      await expectClosureView(await closeInPage(s2.page, f.k.password), { state: 'CLOSURE_REQUESTED', openItems: f.openItems });
      await expect(ui2.requested(f.openItems)).toBeVisible();
      expect(closureStateById(f.userId).accountState, 'the waiting account is not completed').toBe('CLOSURE_REQUESTED');
      record(3, 'waiting-closure-shows-the-open-count');

      // 4: the refund is approved and recorded, then the collection is recorded: the sweep completes the account.
      const payable = storedOrderOf(f.refundable.trackingNumber).originalTotal;
      const approved = await refundApi(f.mod.session).review(f.refundable.orderId, reviewBody({
        version: orderVersion(f.refundable.trackingNumber), outcome: 'APPROVE', amount: payable,
        reason: syntheticDecisionReason(),
      }));
      expect(approved.status(), 'the approval').toBe(200);
      const refunded = await refundApi(admin.session).record(f.refundable.orderId, refundRecordBody({
        version: orderVersion(f.refundable.trackingNumber), amount: payable, refundedOn: day.today,
        reference: syntheticRefundReference(), note: null,
      }));
      expect(refunded.status(), 'the refund record').toBe(200);
      await reopenClosure(s2.page);
      await expect(ui2.requested(1)).toBeVisible();
      const owed = storedOrderOf(f.uncollected.trackingNumber).originalTotal;
      const collected = await collectionApi(f.mod.session).record(f.uncollected.orderId, recordBody({
        version: orderVersion(f.uncollected.trackingNumber), amount: owed,
        collectedAt: minuteFloor(deliveredAt(f.uncollected.trackingNumber)), note: null,
      }));
      expect(collected.status(), 'the collection record').toBe(200);
      await awaitClosed(f.userId);
      expectCompleted(f.userId);
      record(4, 'waiting-closure-completed-by-refund-and-collection');

      // 5: the old tab, still on the closing page, is sent to sign-in.
      await ui2.viewOpen.click();
      await expect(s2.page).toHaveURL(/\/sign-in/);
      await expect(s2.page.getByText(copyText(closureCopy.sessionExpired))).toBeVisible();
      record(5, 'old-tab-sent-to-sign-in');

      // 6: staff still read the retained Orders.
      for (const order of [f.settled, f.uncollected]) {
        await settledGoto(staff.page, staffOrderRoutes.detailPage(order.orderId));
        await expect(staffDetailUi(staff.page).trackingHeading(order.trackingNumber)).toBeVisible();
      }
      record(6, 'staff-read-the-retained-orders');

      // 7: a late correction (void the collection, record a new one with an excess) leaves the completed account alone.
      const closedAt = closureStateById(f.userId).closedAt;
      const voided = await collectionApi(f.mod.session).void(f.settled.orderId, voidBody({
        version: orderVersion(f.settled.trackingNumber), reason: syntheticVoidReason(),
      }));
      expect(voided.status(), 'the void').toBe(200);
      const total = storedOrderOf(f.settled.trackingNumber).originalTotal;
      const again = await collectionApi(f.mod.session).record(f.settled.orderId, recordBody({
        version: orderVersion(f.settled.trackingNumber), amount: moneySum(total, '4.00'),
        collectedAt: minuteFloor(deliveredAt(f.settled.trackingNumber)), note: syntheticCollectionNote(),
      }));
      expect(again.status(), 'the corrected collection').toBe(200);
      expect(closureStateById(f.userId).closedAt, 'closed_at never moves').toBe(closedAt);
      expectCompleted(f.userId);
      expect(completionAudits(f.userId), 'still one completion audit row').toHaveLength(1);
      record(7, 'late-correction-changes-nothing-about-the-closure');

      // 8: the guest Order that shares the Customer's mobile is still tracked with its own credentials.
      const gPage = await guest.newPage();
      await settledGoto(gPage, guestTrackingRoutes.formPage);
      const tracked = await trackOrder(gPage, f.gOrder.trackingNumber, f.gOrder.password);
      expect(tracked.current?.status(), 'the guest read').toBe(200);
      record(8, 'guest-order-tracked');

      // 9: the API log holds no password, mobile, email or Tracking Number.
      const slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
      expect(holdsAny(slice, secrets), 'the API log is clean').toBe(false);
      record(9, 'log-clean');
    } finally {
      await staff.context.close();
      await s2.context.close();
      await guest.close();
      day.assertSameDay();
    }
  });
