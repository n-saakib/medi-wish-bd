import { apiStaff } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import { expectOutcomeResponse, outcomeApi, outcomeUi, outOrder } from './deliveryOutcomeSupport';
import { deliveryItems, deliveryPerson, userContext } from './dispatchSupport';
import { plainOrder, seedReviewProducts } from './manualReviewSupport';
import { expectDetailResponse, historyApi } from './orderHistorySupport';
import { ProfileApi } from './profileSupport';
import {
  expectStaffDetailResponse, expectStaffError, orderVersion, staffOrdersApi, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';

/**
 * Ticket 41 T7 smoke (E2E-41-20), part of the post-merge Sanity set with N-41-01 and `npm run probe` (e2e plan §11):
 * D1 signs in, opens My deliveries, records an Order Delivered and reloads; D2's Delivered is `404`; the Customer reads
 * Delivered; one Delivered row by D1 and the payment still not collected. The duration is attached to the report, not
 * asserted.
 *
 * Written test-first on 2026-12-10. Before the feature it fails at its first positive control: the delivery card has no
 * **Delivered**.
 */
test('E2E-41-20 a DeliveryPerson records an Order Delivered and the Customer reads it',
  { tag: ['@t41', '@t41-T7', '@smoke'] }, async ({ browser, actors, api }, testInfo) => {
    test.setTimeout(240_000);
    const started = Date.now();
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Outcome smoke');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const d2 = await deliveryPerson(api);
    const mod = await apiStaff(api, 'MODERATOR');
    const p = await outOrder(mod.session, await plainOrder(api, k, products), d1);
    const dp = await userContext(browser, d1.user);
    try {
      const delivery = outcomeUi(dp.page);
      await test.step('D1 opens My deliveries, records the Order Delivered and reloads: it is on no tab', async () => {
        const listed = await delivery.openFromAccount();
        expect(listed.items.map((item) => item.id), 'D1 sees exactly the Order under To deliver').toEqual([p.orderId]);
        const outcome = await delivery.deliver(p.trackingNumber);
        await expectOutcomeResponse(outcome.answer, { id: p.orderId, status: 'DELIVERED', version: orderVersion(p.trackingNumber) });
        await expect(delivery.markedDelivered).toBeVisible();
        expect((await delivery.reload()).items, 'To deliver after reload').toEqual([]);
        expect(await deliveryItems(d1.session, 'READY_FOR_DELIVERY'), 'nothing to pick up').toEqual([]);
      });

      await test.step('D2\'s Delivered is 404; the Customer reads DELIVERED; one Delivered row by D1; payment not collected', async () => {
        await expectStaffError(await outcomeApi(d2.session).delivered(p.orderId, orderVersion(p.trackingNumber)), 404, 'NOT_FOUND');
        const read = await expectDetailResponse(await historyApi(ProfileApi.forUser(api, k)).detail(p.orderId),
          storedOrderOf(p.trackingNumber), { id: p.orderId, placedAt: p.placedAt });
        expect(read.status, 'the Customer reads Delivered').toBe('DELIVERED');
        expect(statusEvents(p.trackingNumber).filter((event) => event.toStatus === 'DELIVERED').map((event) => event.actor),
          'one Delivered row by D1').toEqual([d1.user.username]);
        const staff = await expectStaffDetailResponse(await staffOrdersApi(mod.session).detail(p.orderId),
          storedOrderOf(p.trackingNumber), { id: p.orderId, version: orderVersion(p.trackingNumber) });
        expect(staff.payment.state, 'the payment is not collected by delivery').toBe('NOT_COLLECTED');
      });
    } finally {
      await testInfo.attach('duration', { body: `${Date.now() - started} ms`, contentType: 'text/plain' });
      await dp.context.close();
    }
  });
