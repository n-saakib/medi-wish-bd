import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { openDispatchDetail } from './dispatchSupport';
import { moneyFingerprint, seedReviewProducts } from './manualReviewSupport';
import { expectSame } from './orderHistorySupport';
import {
  contentsCopy, contentsUi, expectedRevisedTotals, expectTotalsLine, plainThreeOrder, reviseInPage, reviseUi,
  revisionRows, syntheticAgreementNote,
} from './revisionSupport';
import { expectStaffDetailResponse, orderVersion, storedOrderOf } from './staffOrdersSupport';
import { registerThroughApi } from './support';

/**
 * Ticket 39 T7 smoke (E2E-39-20), part of the post-merge Sanity set with N-39-01 and `npm run probe` (e2e plan §11): a
 * fresh Moderator reduces a Customer's Placed `plain` x 3 Order (no Discount seeded) to 2 in the browser and reloads;
 * one revision record, the accepted snapshot unchanged. The `403` failure path belongs to N-39-01. The duration is
 * attached, not asserted.
 *
 * Written test-first on 2026-12-13. Before the feature it fails at its first positive control: the staff detail has
 * no **Reduce or remove**.
 */
test('E2E-39-20 a Moderator reduces plain x 3 to 2 and the revised Order survives a reload',
  { tag: ['@t39', '@t39-T7', '@smoke'] }, async ({ browser, actors, api }, testInfo) => {
    test.setTimeout(240_000);
    const started = Date.now();
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Revise smoke');
    const k = await registerThroughApi(api);
    const p = await plainThreeOrder(api, k, products);
    const stored = storedOrderOf(p.trackingNumber);
    const figures = expectedRevisedTotals(stored, [2]);
    const money = moneyFingerprint(p.trackingNumber);
    const m = await staffContext(browser, 'moderator');
    try {
      await test.step('M opens the Order, reduces plain to 2 with a note, saves and reloads: plain x 2 and the revised total', async () => {
        await openDispatchDetail(m.page, p);
        const answer = await reviseInPage(m.page, { [products.plain.name]: 2 }, syntheticAgreementNote(), 2);
        await expectStaffDetailResponse(answer, stored,
          { id: p.orderId, version: orderVersion(p.trackingNumber), revised: { revisions: 1, quantities: [2] } });
        await expect(reviseUi(m.page).revised).toBeVisible();
        await openDispatchDetail(m.page, p, { revised: { revisions: 1, quantities: [2] } });
        await expect(contentsUi(m.page).changeText(products.plain.name, 3, 2)).toBeVisible();
        await expectTotalsLine(m.page, contentsCopy.currentTotal, figures.total);
      });

      await test.step('SQL: one revision record; the accepted snapshot is unchanged', async () => {
        expect(revisionRows(p.trackingNumber), 'one revision record').toHaveLength(1);
        expectSame(moneyFingerprint(p.trackingNumber), money, 'the accepted snapshot is unchanged');
      });
    } finally {
      await m.context.close();
      await testInfo.attach('duration', { body: `${Date.now() - started} ms`, contentType: 'text/plain' });
    }
  });
