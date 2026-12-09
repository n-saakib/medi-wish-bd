import { ApiSession } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import { approveInPage, flaggedOrder, reviewRows, reviewUi, seedReviewProducts } from './manualReviewSupport';
import {
  expectStaffDetailResponse, findInQueue, orderVersion, queueHit, queueUi, staffDetailResponseWhere, staffOrderRoutes,
  staffOrdersCopy, staffOrdersLink, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi, signedInModerator } from './support';

/**
 * Ticket 37 T7 smoke (E2E-37-20), part of the post-merge sanity set: a Moderator signs in, opens **Orders** → **Review**,
 * opens a fresh Customer's flagged Order, approves it and reloads. The body's duration is recorded as an annotation, not
 * asserted. No Tracking Number, Order id or password is written to a title or message.
 *
 * Written test-first on 2026-12-09. Before the feature the test fails at its first positive control: the queue has no
 * **Review** tab.
 */
test.describe('E2E-37-20 smoke', () => {
  test('E2E-37-20 a Moderator approves a flagged Order from the Review tab; it persists and leaves the Review queue',
    { tag: ['@t37', '@t37-T7', '@smoke'] }, async ({ page, actors, api }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Smoke');
      const k = await registerThroughApi(api);
      const a = await flaggedOrder(api, k, products);
      const queue = queueUi(page);
      const review = reviewUi(page);
      const started = Date.now();

      const m = await signedInModerator(page);
      const mSession = await ApiSession.signIn(m);
      try {
        await queue.load(() => staffOrdersLink(page).click());
        await expect(page).toHaveURL(staffOrderRoutes.queuePage);
        await queue.selectTab('REVIEW');
        await expect(queue.caption).toHaveText(staffOrdersCopy.caption.REVIEW);
        const hit = await queueHit(mSession, a.trackingNumber, 'REVIEW');
        const shown = await queue.showRow(a.trackingNumber, 'REVIEW');
        expect(shown.pageIndex, 'the row is on the page findInQueue reports').toBe(hit.pageIndex);

        const opened = staffDetailResponseWhere(page);
        await queue.rowLink(a.trackingNumber).click();
        await expect(page).toHaveURL(staffOrderRoutes.detailPage(a.orderId));
        await expectStaffDetailResponse(await opened, storedOrderOf(a.trackingNumber),
          { id: a.orderId, review: 'PENDING', version: orderVersion(a.trackingNumber) });
        await expect(review.reviewChip('PENDING'), 'Review pending before').toBeVisible();

        const approved = await approveInPage(page);
        expect(approved.status(), 'the approve answer').toBe(200);
        await expect(review.approvedStatus).toBeVisible();

        const reloaded = staffDetailResponseWhere(page);
        await page.reload();
        const after = await expectStaffDetailResponse(await reloaded, storedOrderOf(a.trackingNumber),
          { id: a.orderId, review: 'APPROVED', version: orderVersion(a.trackingNumber) });
        expect(after.status, 'still Placed').toBe('PLACED');
        await expect(review.reviewChip('APPROVED'), 'Approved after the reload').toBeVisible();

        expect(await findInQueue(mSession, a.trackingNumber, 'REVIEW'), 'A left the Review queue').toBeNull();
        await queue.open();
        await queue.selectTab('REVIEW');
        await expect(queue.rowLink(a.trackingNumber), 'A is not on the shown Review page').toHaveCount(0);
        expect(reviewRows(a.trackingNumber).map((row) => row.contentsRevision), 'one review row at revision 1')
          .toEqual([1]);
      } finally {
        await mSession.dispose();
      }
      test.info().annotations.push({ type: 'smoke body duration (ms)', description: String(Date.now() - started) });
    });
});
