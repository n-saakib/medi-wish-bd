import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { apiStaff } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { signInWithCart, test } from './cartSupport';
import {
  cancelInPage, cancelUi, cutoffAudit, cutoffUi, expectCancelledDetail, expectCancelledHistory, expectCancelledTracked,
  expectCancelState, expectRefusal, isCustomerCancelRequest, isGuestCancelRequest, openCustomerOrder, openDetails,
  openSettings, saveCutoffInPage, staffCancelInPage, staffCancelUi, syntheticCancelReason, withCutoff,
} from './cancellationSupport';
import { catalogFingerprint } from './deliveryOutcomeSupport';
import {
  confirmOrder, deliveryPerson, deliveryUi, openDispatchDetail, pickUpInPage, readyOrder, settledGoto, userContext,
} from './dispatchSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { guestReviewOrder, moneyFingerprint, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { expectSame, holdsAny } from './orderHistorySupport';
import {
  expectStaffDetailResponse, expectStaffError, staffDetailResponseWhere, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, frontendUrl } from './testApi';

// Only this evidence-producing demo skips; the T5–T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 38 demonstration');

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
 * Ticket 38 T8 demonstration (E2E-38-30): customer cancel, guest cancel, the support line after the cutoff, an Admin
 * change applied to an open Order and audited, a staff support cancellation with a reason, a stale page refused, cancel
 * × pickup, and the R1 fingerprints (money and catalog unchanged by a cancel). Writes `steps.txt` per browser project
 * under `MEDI_WISH_DEMO_DIR` with the revision and one PASS line per step in fixed phrases: never a Tracking Number, id,
 * password, mobile, address, name or reason.
 *
 * Written test-first on 2026-12-13. Before the feature it fails at step 1: the Order page has no **Cancel order**.
 */
test('E2E-38-30 the cancellation demo runs end to end', { tag: ['@t38', '@t38-T8'] },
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
    const products = await seedReviewProducts(admin, 'Cancel demo');
    const k = await registerThroughApi(api);
    const mod = await apiStaff(api, 'MODERATOR');
    const adm = await apiStaff(api, 'ADMIN');
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const a = await staffContext(browser, 'admin');
    const dp = await userContext(browser, d1.user);
    const guest = await browser.newContext({ baseURL: frontendUrl });
    const contexts = [m.context, a.context, dp.context, guest];
    const reason = syntheticCancelReason();
    try {
      // 1: K cancels a Placed Order; money and catalog are unchanged (R1).
      const p1 = await plainOrder(api, k, products);
      const money = moneyFingerprint(p1.trackingNumber);
      const catalog = catalogFingerprint(p1.trackingNumber);
      await signInWithCart(page, k);
      await openCustomerOrder(page, p1, 'SELF_SERVICE');
      await expectCancelledDetail(await cancelInPage(page, isCustomerCancelRequest), p1);
      await expect(cancelUi(page).cancelled).toBeVisible();
      expectSame(moneyFingerprint(p1.trackingNumber), money, 'the money is unchanged');
      expectSame(catalogFingerprint(p1.trackingNumber), catalog, 'the catalog is unchanged');
      record(1, 'customer-cancelled-placed-order-money-and-catalog-unchanged');

      // 2: the guest cancels a Confirmed Order.
      const g = await guestReviewOrder(playwright, 'plain', products);
      await confirmOrder(mod.session, g);
      const gPage = await guest.newPage();
      await settledGoto(gPage, guestTrackingRoutes.formPage);
      await trackOrder(gPage, g.trackingNumber, g.password);
      await expectCancelledTracked(await cancelInPage(gPage, isGuestCancelRequest), g);
      record(2, 'guest-cancelled-confirmed-order');

      // 3–4: a Ready Order shows the support line; the Admin moves the cutoff; the open Order follows; audited.
      const p2 = await readyOrder(mod.session, await plainOrder(api, k, products), d1);
      await withCutoff(adm.session, 'READY_FOR_DELIVERY', async () => {
        await openCustomerOrder(page, p2, 'SUPPORT');
        await expectCancelState(page, 'SUPPORT');
        record(3, 'support-line-after-the-cutoff');
        const audit = cutoffAudit().length;
        await openSettings(a.page);
        await saveCutoffInPage(a.page, 'OUT_FOR_DELIVERY');
        await openCustomerOrder(page, p2, 'SELF_SERVICE');
        await expectCancelState(page, 'SELF_SERVICE');
        await openDetails(cutoffUi(a.page).history);
        await expect(cutoffUi(a.page).historyRows.first()).toContainText(a.user.username);
        expect(cutoffAudit().length, 'one audit row').toBe(audit + 1);
        record(4, 'admin-cutoff-change-applied-to-open-order-and-audited');
      });

      // 5: M cancels a Ready Order with a reason; the History shows it.
      const p3 = await readyOrder(mod.session, await plainOrder(api, k, products), d1);
      await openDispatchDetail(m.page, p3);
      await expectStaffDetailResponse(await staffCancelInPage(m.page, reason), storedOrderOf(p3.trackingNumber), { id: p3.orderId });
      const detail = await openDispatchDetail(m.page, p3);
      expectCancelledHistory(detail, { byCustomer: false, actor: m.user.username, note: reason });
      record(5, 'staff-support-cancellation-with-reason');

      // 6: a stale customer page is refused (the Order became Ready after K opened it).
      const p4 = await plainOrder(api, k, products);
      await confirmOrder(mod.session, p4);
      await openCustomerOrder(page, p4, 'SELF_SERVICE');
      await readyOrder(mod.session, p4, d1);
      await expectRefusal(await cancelInPage(page, isCustomerCancelRequest));
      await expect(cancelUi(page).changed).toBeVisible();
      record(6, 'stale-customer-page-refused');

      // 7: cancel × pickup: D1 picks up while M's dialog is open; M's cancel is 409.
      const p5 = await readyOrder(mod.session, await plainOrder(api, k, products), d1);
      const delivery = deliveryUi(dp.page);
      await delivery.open();
      await delivery.selectTab('READY_FOR_DELIVERY');
      await openDispatchDetail(m.page, p5);
      const reread = staffDetailResponseWhere(m.page);
      await expectStaffError(await staffCancelInPage(m.page, syntheticCancelReason(), async () => {
        expect((await pickUpInPage(dp.page, p5.trackingNumber)).status(), 'the pickup').toBe(200);
      }), 409, 'STALE_UPDATE');
      await reread;
      await expect(staffCancelUi(m.page).statusChip('OUT_FOR_DELIVERY')).toBeVisible();
      record(7, 'pickup-won-over-staff-cancel');

      // 8: the API log holds no reason, password or Tracking Number.
      const slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
      expect(holdsAny(slice, [reason, g.password, p1.trackingNumber, g.trackingNumber]), 'the API log is clean').toBe(false);
      record(8, 'log-clean');
    } finally {
      for (const context of contexts.reverse()) await context.close();
    }
  });
