import { apiCustomer } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import {
  expectGuestPage, formatMobile, guestOrderRoutes, guestOrdersApi, guestOrdersLink, guestOrdersUi, placeAccountOrder,
  placeGuestOrder, searchGuestOrders, seedGuestOrdersProduct,
} from './guestOrdersSupport';
import { orderIdOf } from './checkoutSupport';
import { expectStaffError, staffDetailUi, staffOrderRoutes } from './staffOrdersSupport';
import { syntheticMobile } from './profileSupport';
import { signedInModerator } from './support';

/**
 * Ticket 44 T7 smoke (E2E-44-20), part of the post-merge sanity set: a Moderator signs in with the password, follows
 * **Guest orders** from `/staff`, filters by a fresh mobile and finds exactly the guest Order placed under it and opens it; the
 * Customer's Order under the same mobile is absent; the route refuses a Customer with `403` and a caller without a
 * token with `401`. The body's duration is recorded as an annotation, not asserted. No Tracking Number, mobile or
 * password is written to a title or message.
 *
 * Written test-first on 2026-12-08. Before the feature the test fails at its first positive control: `/staff` has no
 * **Guest orders** link.
 */
test.describe('E2E-44-20 smoke', () => {
  test('E2E-44-20 a Moderator finds the guest Order by mobile and opens it; the route refuses a Customer and a caller without a token',
    { tag: ['@t44', '@t44-T7', '@smoke'] }, async ({ page, actors, api, playwright }) => {
      const admin = await actors('admin');
      const p = await seedGuestOrdersProduct(admin);
      const mobile = syntheticMobile();
      const customer = await apiCustomer(api);
      const g1 = (await placeGuestOrder(playwright, p, mobile)).trackingNumber;
      const a = await placeAccountOrder(api, customer.user, p, mobile);
      const ui = guestOrdersUi(page);
      const started = Date.now();

      await signedInModerator(page);
      await expect(guestOrdersLink(page), '/staff shows Guest orders').toBeVisible();
      await ui.load(() => guestOrdersLink(page).click());
      await expect(page).toHaveURL(guestOrderRoutes.page);
      await expect(ui.heading).toBeVisible();

      const shown = await ui.filterBy({ mobile: formatMobile(mobile) });
      expectGuestPage(shown, { page: 0, mobile });
      expect(shown.items.map((item) => item.trackingNumber), 'exactly the one guest Order').toEqual([g1]);
      await expect(ui.rowLink(g1)).toBeVisible();
      await expect(ui.rowLink(a), 'the Customer\'s Order is not listed').toHaveCount(0);
      await ui.rowLink(g1).click();
      await expect(page, 'the row opens the staff detail').toHaveURL(staffOrderRoutes.detailPage(orderIdOf(g1)));
      await expect(staffDetailUi(page).trackingHeading(g1)).toBeVisible();

      try {
        await expectStaffError(await guestOrdersApi(customer.session).search({ mobile }), 403, 'ACCESS_DENIED');
      } finally {
        await customer.session.dispose();
      }
      await expectStaffError(await searchGuestOrders(api, null, { mobile }), 401, 'AUTHENTICATION_REQUIRED');
      test.info().annotations.push({ type: 'smoke body duration (ms)', description: String(Date.now() - started) });
    });
});
