import { apiStaff } from './apiSession';
import { expect } from './catalogSupport';
import { signInWithCart, test } from './cartSupport';
import {
  cancelApi, cancellationRow, cancelInPage, cancelUi, defaultCutoff, expectCancelledDetail, expectCancelState,
  isCustomerCancelRequest, openCustomerOrder, readCutoff,
} from './cancellationSupport';
import { plainOrder, seedReviewProducts } from './manualReviewSupport';
import { ProfileApi } from './profileSupport';
import { expectStaffError } from './staffOrdersSupport';
import { registerThroughApi } from './support';

/**
 * Ticket 38 T7 smoke (E2E-38-20), part of the post-merge Sanity set with N-38-01 and `npm run probe` (e2e plan §11): a
 * fresh Customer cancels a Placed Order in the browser and reloads; another Customer's cancel of it is `404`; one
 * customer `PLACED→CANCELLED` row; the Admin reads the default cutoff. The duration is attached, not asserted.
 *
 * Written test-first on 2026-12-13. Before the feature it fails at its first positive control: the Order page has no
 * **Cancel order**.
 */
test('E2E-38-20 a Customer cancels a Placed Order and it stays Cancelled after reload',
  { tag: ['@t38', '@t38-T7', '@smoke'] }, async ({ page, actors, api }, testInfo) => {
    test.setTimeout(240_000);
    const started = Date.now();
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Cancel smoke');
    const k = await registerThroughApi(api);
    const k2 = await registerThroughApi(api);
    const adm = await apiStaff(api, 'ADMIN');
    const p = await plainOrder(api, k, products);
    try {
      await test.step('K signs in, opens the Order, cancels it and reloads: Cancelled', async () => {
        await signInWithCart(page, k);
        await openCustomerOrder(page, p, 'SELF_SERVICE');
        await expectCancelledDetail(await cancelInPage(page, isCustomerCancelRequest), p);
        await expect(cancelUi(page).cancelled).toBeVisible();
        await openCustomerOrder(page, p, 'NONE');
        await expect(cancelUi(page).chip('CANCELLED')).toBeVisible();
        await expectCancelState(page, 'NONE');
      });

      await test.step('K2\'s cancel is 404; one customer row; the Admin reads the default cutoff', async () => {
        await expectStaffError(await cancelApi.customer(ProfileApi.forUser(api, k2), p.orderId), 404, 'NOT_FOUND');
        expect(cancellationRow(p.trackingNumber), 'one PLACED→CANCELLED customer row').toMatchObject({
          fromStatus: 'PLACED', byCustomer: true, actor: null, note: null });
        expect((await readCutoff(adm.session)).cutoff, 'the cutoff').toBe(defaultCutoff);
      });
    } finally {
      await testInfo.attach('duration', { body: `${Date.now() - started} ms`, contentType: 'text/plain' });
    }
  });
