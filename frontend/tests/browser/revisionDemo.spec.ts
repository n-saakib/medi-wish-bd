import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { apiStaff } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { signInWithCart, test } from './cartSupport';
import { openCustomerOrder, staffCancelInPage, staffCancelUi, syntheticCancelReason } from './cancellationSupport';
import {
  collectedExpectation, collectionApi, deliveredAt, minuteFloor, recordBody,
} from './codCollectionSupport';
import { catalogFingerprint, outcomeApi } from './deliveryOutcomeSupport';
import {
  confirmOrder, deliveryPerson, deliveryUi, openDispatchDetail, pickUpInPage, readyOrder, settledGoto, userContext,
} from './dispatchSupport';
import { expectTrackedOrder, guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { moneyFingerprint } from './manualReviewSupport';
import { expectSame, holdsAny } from './orderHistorySupport';
import {
  accountRevisionOrder, approveRevisedInPage, expectedRevisedTotals, expectRevisedCustomerView, expectRevisionRefusal,
  guestRevisionOrder, reviseInPage, reviseUi, revisedOrder, revisionApi, revisionRows, seedRevisionProducts,
  syntheticAgreementNote,
} from './revisionSupport';
import {
  expectStaffDetailResponse, orderVersion, staffDetailResponseWhere, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, frontendUrl } from './testApi';

// Only this evidence-producing demo skips; the T5–T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 39 demonstration');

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
 * Ticket 39 T8 demonstration (E2E-39-30): three packs to two in the browser, the replay refused, a second reduction to
 * one, the customer and guest views after a reload, a material flagged change back to review and re-approval, pickup,
 * delivery and the collection of the revised payable (Ticket 42), reduce-to-empty refused then Cancel order, a stale page
 * refused and the R1 fingerprints. Writes `steps.txt` per browser project under `MEDI_WISH_DEMO_DIR` with the revision and
 * one PASS line per step in fixed phrases: never a Tracking Number, id, password, mobile, address, name, product or note.
 *
 * Written test-first on 2026-12-13. Before the feature it fails at step 1: the staff detail has no **Reduce or remove**.
 */
test('E2E-39-30 the revision demo runs end to end', { tag: ['@t39', '@t39-T8'] },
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
    const products = await seedRevisionProducts(admin, 'Revise demo');
    const k = await registerThroughApi(api);
    const mod = await apiStaff(api, 'MODERATOR');
    const m2 = await apiStaff(api, 'MODERATOR');
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const dp = await userContext(browser, d1.user);
    const guest = await browser.newContext({ baseURL: frontendUrl });
    const contexts = [m.context, dp.context, guest];
    const note = syntheticAgreementNote();
    try {
      // 1: three packs to two in the browser; R1 fingerprints of the accepted snapshot and the catalog.
      const p = await accountRevisionOrder(api, k, 'threePack', products);
      const stored = storedOrderOf(p.trackingNumber);
      const money = moneyFingerprint(p.trackingNumber);
      const catalog = catalogFingerprint(p.trackingNumber);
      await openDispatchDetail(m.page, p);
      const staleVersion = orderVersion(p.trackingNumber);
      await expectStaffDetailResponse(await reviseInPage(m.page, { [products.pack.name]: 2 }, note, 2), stored,
        { id: p.orderId, version: orderVersion(p.trackingNumber), revised: { revisions: 1, quantities: [2, 1] } });
      await expect(reviseUi(m.page).revised).toBeVisible();
      record(1, 'three-packs-reduced-to-two-in-the-browser');

      // 2: the replay of the same request at the old version is refused.
      await expectRevisionRefusal(await revisionApi(mod.session).revise(p, staleVersion, [{ line: 1, quantity: 2 }], note));
      expect(revisionRows(p.trackingNumber), 'the replay wrote nothing').toHaveLength(1);
      record(2, 'replay-refused');

      // 3: a second reduction, to one.
      await openDispatchDetail(m.page, p, { revised: { revisions: 1, quantities: [2, 1] } });
      await expectStaffDetailResponse(await reviseInPage(m.page, { [products.pack.name]: 1 }, syntheticAgreementNote(), 3), stored,
        { id: p.orderId, version: orderVersion(p.trackingNumber), revised: { revisions: 2, quantities: [1, 1] } });
      record(3, 'second-reduction-to-one');

      // 4: the customer and the guest views after a reload.
      await signInWithCart(page, k);
      await openCustomerOrder(page, p, 'SELF_SERVICE', { quantities: [1, 1] });
      await expectRevisedCustomerView(page, { names: [products.pack.name, products.plain.name], originals: [3, 1],
        quantities: [1, 1], figures: expectedRevisedTotals(stored, [1, 1]) });
      const g = await guestRevisionOrder(playwright, 'twoPackOnePlain', products);
      await revisedOrder(mod.session, g, { 2: 0 });
      const gPage = await guest.newPage();
      await settledGoto(gPage, guestTrackingRoutes.formPage);
      const tracked = await trackOrder(gPage, g.trackingNumber, g.password);
      expectTrackedOrder(await tracked.current!.json(), storedOrderOf(g.trackingNumber),
        { placedAt: g.placedAt, cancellation: 'SELF_SERVICE', quantities: [2, 0] });
      record(4, 'customer-and-guest-views-show-the-revision');

      // 5: a material change to an approved flagged Order goes back to review; re-approval; pickup.
      const f = await accountRevisionOrder(api, k, 'flaggedTwoPackTwo', products);
      await readyOrder(mod.session, f, d1, { approve: true });
      await openDispatchDetail(m.page, f, { review: 'APPROVED' });
      await expectStaffDetailResponse(await reviseInPage(m.page, { [products.flagged.name]: 1 }, syntheticAgreementNote(), 2),
        storedOrderOf(f.trackingNumber), { id: f.orderId, version: orderVersion(f.trackingNumber), review: 'PENDING',
          revised: { revisions: 1, quantities: [1, 2] } });
      const delivery = deliveryUi(dp.page);
      await delivery.open();
      await delivery.selectTab('READY_FOR_DELIVERY');
      await expect(delivery.pickedUp(f.trackingNumber)).toHaveCount(0);
      await expect(delivery.notReady(f.trackingNumber)).toBeVisible();
      await openDispatchDetail(m.page, f, { review: 'PENDING', revised: { revisions: 1, quantities: [1, 2] } });
      expect((await approveRevisedInPage(m.page, 2)).status(), 'the re-approval').toBe(200);
      await delivery.reload();
      await delivery.selectTab('READY_FOR_DELIVERY');
      expect((await pickUpInPage(dp.page, f.trackingNumber)).status(), 'the pickup').toBe(200);
      record(5, 'flagged-change-back-to-review-reapproved-and-picked-up');

      // 6: delivery and the collection of the revised payable (Ticket 42).
      const figures = expectedRevisedTotals(storedOrderOf(f.trackingNumber), [1, 2]);
      const delivered = await outcomeApi(d1.session).delivered(f.orderId, orderVersion(f.trackingNumber));
      expect(delivered.status(), 'the delivery').toBe(200);
      const answer = await collectionApi(mod.session).record(f.orderId, recordBody({ version: orderVersion(f.trackingNumber),
        amount: figures.total, collectedAt: minuteFloor(deliveredAt(f.trackingNumber)) }));
      await expectStaffDetailResponse(answer, storedOrderOf(f.trackingNumber), { id: f.orderId,
        version: orderVersion(f.trackingNumber), review: 'APPROVED', revised: { revisions: 1, quantities: [1, 2] },
        payment: collectedExpectation(figures.total, figures.total) });
      record(6, 'revised-payable-collected');

      // 7: reduce-to-empty is refused and points to Cancel order, which works.
      const e = await accountRevisionOrder(api, k, 'threePack', products);
      await confirmOrder(mod.session, e);
      await openDispatchDetail(m.page, e);
      const ui = reviseUi(m.page);
      await ui.reduceAction.click();
      await ui.input(products.pack.name).fill('0');
      await ui.input(products.plain.name).fill('0');
      await ui.note.fill(syntheticAgreementNote());
      await expect(ui.removeAll).toBeVisible();
      await expect(ui.anySave).toBeDisabled();
      await ui.keep.click();
      const reason = syntheticCancelReason();
      await expectStaffDetailResponse(await staffCancelInPage(m.page, reason), storedOrderOf(e.trackingNumber), { id: e.orderId });
      await expect(staffCancelUi(m.page).statusChip('CANCELLED')).toBeVisible();
      expect(revisionRows(e.trackingNumber), 'no revision record').toEqual([]);
      record(7, 'reduce-to-empty-refused-and-cancel-order-used');

      // 8: a stale page is refused.
      const s = await accountRevisionOrder(api, k, 'threePack', products);
      await openDispatchDetail(m.page, s);
      const reread = staffDetailResponseWhere(m.page);
      await expectRevisionRefusal(await reviseInPage(m.page, { [products.pack.name]: 1 }, syntheticAgreementNote(), 2, async () => {
        await revisedOrder(m2.session, s, { 1: 2 });
      }));
      await reread;
      await expect(ui.staleNotice).toBeVisible();
      record(8, 'stale-page-refused');

      // 9: R1: the accepted snapshot (with its money) and the catalog of the first Order are unchanged. Only the
      // `accepted` part is compared: the global money-table counts grew with the step 6 collection.
      expectSame(moneyFingerprint(p.trackingNumber).accepted, money.accepted, 'the accepted money is unchanged');
      expectSame(catalogFingerprint(p.trackingNumber), catalog, 'the catalog is unchanged');
      record(9, 'accepted-snapshot-money-and-catalog-unchanged');

      // 10: the API log holds no note, password or Tracking Number.
      const slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
      expect(holdsAny(slice, [note, g.password, p.trackingNumber, g.trackingNumber, f.trackingNumber]), 'the API log is clean')
        .toBe(false);
      record(10, 'log-clean');
    } finally {
      for (const context of contexts.reverse()) await context.close();
    }
  });
