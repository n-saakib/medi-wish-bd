import { ApiSession, apiCustomer } from './apiSession';
import { createCategory, expect, token } from './catalogSupport';
import { seedCartProduct, test } from './cartSupport';
import { orderIdOf, placeGuestOrderThroughApi, syntheticRecipient } from './checkoutSupport';
import { word } from './searchSupport';
import {
  confirmInPage, expectStaffDetailResponse, expectStaffError, queueHit, queueUi, staffDetailResponseWhere,
  staffDetailUi, staffOrderRoutes, staffOrdersApi, staffOrdersLink, storedOrderOf,
} from './staffOrdersSupport';
import { taka } from './storefrontSupport';
import { signedInModerator } from './support';

/**
 * Ticket 34 T7 smoke (E2E-34-20), part of the post-merge sanity set: a Moderator signs in with the password, follows
 * **Orders** from `/staff`, shows and opens a new guest Order's row, confirms it and reloads; the queue refuses a
 * Customer with `403` and a caller without a token with `401`. The body's duration is recorded as an annotation, not
 * asserted. No Tracking Number, Order id or password is written to a title or message.
 *
 * Written test-first on 2026-12-08. Before the feature the test fails at its first positive control: `/staff` has no
 * **Orders** link.
 */
test.describe('E2E-34-20 smoke', () => {
  test('E2E-34-20 a Moderator confirms a guest Order from the queue; the queue refuses a Customer and a caller without a token',
    { tag: ['@t34', '@t34-T7', '@smoke'] }, async ({ page, actors, api, playwright }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Smoke ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} smoke`, '34.00');
      const { trackingNumber } = await placeGuestOrderThroughApi(playwright, [{ productId: p.id, quantity: 1 }],
        syntheticRecipient());
      const orderId = orderIdOf(trackingNumber);
      const placed = storedOrderOf(trackingNumber);
      const queue = queueUi(page);
      const detail = staffDetailUi(page);
      const started = Date.now();

      const m = await signedInModerator(page);
      const mSession = await ApiSession.signIn(m);
      try {
        await expect(staffOrdersLink(page), '/staff shows Orders').toBeVisible();
        await queue.load(() => staffOrdersLink(page).click());
        await expect(page).toHaveURL(staffOrderRoutes.queuePage);
        const hit = await queueHit(mSession, trackingNumber, 'PLACED');
        const shown = await queue.showRow(trackingNumber, 'PLACED');
        expect(shown.pageIndex, 'the row is on the page findInQueue reports').toBe(hit.pageIndex);
        await expect(queue.totalCell(trackingNumber)).toContainText(taka(placed.originalTotal));

        const opened = staffDetailResponseWhere(page);
        await queue.rowLink(trackingNumber).click();
        await expect(page).toHaveURL(staffOrderRoutes.detailPage(orderId));
        await expectStaffDetailResponse(await opened, placed, { id: orderId });
        await expect(detail.trackingHeading(trackingNumber)).toBeVisible();
        await expect(detail.main, 'the stored Total').toContainText(taka(placed.originalTotal));

        const confirmed = await confirmInPage(page);
        expect(confirmed.status(), 'the confirm answer').toBe(200);
        await expect(detail.success).toBeVisible();

        const reloaded = staffDetailResponseWhere(page);
        await page.reload();
        const after = await expectStaffDetailResponse(await reloaded, storedOrderOf(trackingNumber), { id: orderId });
        expect(after.status, 'confirmed after the reload').toBe('CONFIRMED');
        await expect(detail.statusChip('CONFIRMED')).toBeVisible();
        await expect(detail.confirm, 'no confirm control once confirmed').toHaveCount(0);
      } finally {
        await mSession.dispose();
      }

      const customer = await apiCustomer(api);
      try {
        await expectStaffError(await staffOrdersApi(customer.session).queue(), 403, 'ACCESS_DENIED');
      } finally {
        await customer.session.dispose();
      }
      await expectStaffError(await api.get(staffOrderRoutes.queue), 401, 'AUTHENTICATION_REQUIRED');
      test.info().annotations.push({ type: 'smoke body duration (ms)', description: String(Date.now() - started) });
    });
});
