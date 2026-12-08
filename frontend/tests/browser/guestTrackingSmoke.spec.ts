import { otherCode } from './accountRecoverySupport';
import { createCategory, expect, token } from './catalogSupport';
import { seedCartProduct, test } from './cartSupport';
import { placeGuestOrderThroughApi, secretForms, storedOrders, syntheticRecipient } from './checkoutSupport';
import {
  expectEmptyForm, expectSameRefusal, expectTracked, expectTrackedView, trackingApi, trackingUi, trackOrder,
} from './guestTrackingSupport';
import { apiUrl } from './testApi';

/**
 * Ticket 30 T7 smoke (E2E-30-20), the post-merge sanity case: one API-placed guest Order is tracked from the header
 * link, and a wrong password is the generic `401` at the API.
 *
 * Written test-first on 2026-12-08. Before the feature it fails at its first positive control: the header has no
 * **Track order** link.
 */
test('E2E-30-20 smoke: the header Track order link opens the guest Order; a wrong password is the generic 401',
  { tag: ['@t30', '@t30-T7', '@smoke'] }, async ({ page, actors, playwright }) => {
    const started = performance.now();
    const admin = await actors('admin');
    const category = await createCategory(admin, `Smoke ${token()}`);
    const p = await seedCartProduct(admin, category.id, `Smoke ${token()}`, '24.00');
    const g = await placeGuestOrderThroughApi(playwright, [{ productId: p.id, quantity: 1 }], syntheticRecipient());
    const [stored] = storedOrders({ trackingNumbers: [g.trackingNumber] });
    const ui = trackingUi(page);

    await page.goto('/');
    await ui.headerLink.click();
    await expectEmptyForm(page);
    await expectTracked(await trackOrder(page, g.trackingNumber, g.password), stored, g.placedAt);
    await expectTrackedView(page, stored, g.placedAt);
    await expect(ui.line(p.name)).toBeVisible();

    const http = await playwright.request.newContext({ baseURL: apiUrl });
    try {
      const refused = await trackingApi(http).lookup({ trackingNumber: g.trackingNumber, password: otherCode(g.password) });
      await expectSameRefusal([refused], { status: 401, code: 'AUTHENTICATION_FAILED' },
        [g.trackingNumber, ...secretForms(g.password)]);
    } finally {
      await http.dispose();
    }
    test.info().annotations.push({ type: 'duration', description: `${Math.round(performance.now() - started)} ms` });
  });
