import { ApiSession } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import {
  confirmOrder, deliveryPerson, deliveryUi, dispatchApi, expectDeliveryItemResponse, markReadyInPage, openDispatchDetail,
  pickUpInPage, userContext,
} from './dispatchSupport';
import { plainOrder, seedReviewProducts } from './manualReviewSupport';
import { expectStaffDetailResponse, expectStaffError, orderVersion, statusEvents, storedOrderOf } from './staffOrdersSupport';
import { registerThroughApi } from './support';

/**
 * Ticket 40 T7 smoke (E2E-40-20), part of the post-merge Sanity set with N-40-01 and `npm run probe` (e2e plan §10):
 * a Moderator marks a confirmed Order ready for D1 in the browser; D1 picks it up and reloads; D2's pickup is `404`.
 * The duration is attached to the report, not asserted.
 *
 * Written test-first on 2026-12-09. Before the feature it fails at its first positive control: the staff detail has no
 * **Mark ready for delivery**.
 */
test('E2E-40-20 a Moderator marks an Order ready and its DeliveryPerson picks it up',
  { tag: ['@t40', '@t40-T7', '@smoke'] }, async ({ browser, actors, api }, testInfo) => {
    test.setTimeout(240_000);
    const started = Date.now();
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Dispatch smoke');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const d2 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(m.user);
    const p = await plainOrder(api, k, products);
    await confirmOrder(mSession, p);
    const dp = await userContext(browser, d1.user);
    try {
      await test.step('M marks the confirmed Order ready for D1', async () => {
        await openDispatchDetail(m.page, p);
        const ready = await expectStaffDetailResponse(await markReadyInPage(m.page, d1.user.username),
          storedOrderOf(p.trackingNumber), { id: p.orderId, version: orderVersion(p.trackingNumber) });
        expect(ready.status, 'Ready for delivery').toBe('READY_FOR_DELIVERY');
      });

      const delivery = deliveryUi(dp.page);
      await test.step('D1 picks it up; after reload it is under To deliver', async () => {
        await delivery.openFromAccount();
        const listed = await delivery.selectTab('READY_FOR_DELIVERY');
        expect(listed.items.map((item) => item.id), 'D1 sees exactly the Order').toEqual([p.orderId]);
        await expectDeliveryItemResponse(await pickUpInPage(dp.page, p.trackingNumber),
          { id: p.orderId, status: 'OUT_FOR_DELIVERY' });
        await expect(delivery.done).toBeVisible();
        const out = await delivery.reload();
        expect(out.items.map((item) => item.id), 'To deliver after reload').toEqual([p.orderId]);
      });

      await test.step('D2\'s pickup is 404; one pickup status row by D1', async () => {
        await expectStaffError(await dispatchApi(d2.session).pickup(p.orderId, orderVersion(p.trackingNumber)), 404,
          'NOT_FOUND');
        expect(statusEvents(p.trackingNumber).filter((event) => event.toStatus === 'OUT_FOR_DELIVERY')
          .map((event) => event.actor), 'one pickup by D1').toEqual([d1.user.username]);
      });
    } finally {
      await testInfo.attach('duration', { body: `${Date.now() - started} ms`, contentType: 'text/plain' });
      await dp.context.close();
      await m.context.close();
    }
  });
