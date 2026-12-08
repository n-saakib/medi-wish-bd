import { ApiSession } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import {
  commandAs, expectRegenerationError, expectRegenerationResponse, guestPasswordRoutes, guestPasswordUi,
  placeRegenerationOrder, regenerateBody, regenerateInPage, regenerationAudit, sendRaw, syntheticNote,
} from './guestPasswordSupport';
import { seedGuestOrdersProduct } from './guestOrdersSupport';
import { expectRefusedTrack, expectTracked, guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { syntheticMobile } from './profileSupport';
import { openStaffDetail, storedOrderOf } from './staffOrdersSupport';
import { signedInModerator } from './support';

/**
 * Ticket 45 T7 smoke (E2E-45-20), part of the post-merge sanity set, on Chrome and Edge: a Moderator signs in, opens a
 * guest Order's detail, regenerates its password with **Verified**, sees the password once and presses **Done**; `/track`
 * in a fresh guest context refuses the old password and opens the Order with the new one; then an anonymous API command
 * answers `401` and a blank-note command by the Moderator answers `400`, and neither writes an audit row. The body's
 * duration is recorded as an annotation, not asserted. No password, note, mobile or Tracking Number is written to a title
 * or message.
 *
 * Written test-first on 2026-12-08. Before the feature the test fails at its first positive control: the detail of a guest
 * Order has no **Guest password** section.
 */
test.describe('E2E-45-20 smoke', () => {
  test('E2E-45-20 a Moderator regenerates a guest password once and the guest tracks with it; an anonymous and a blank-note command are refused',
    { tag: ['@t45', '@t45-T7', '@smoke'] }, async ({ page, actors, api, playwright, browser }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const product = await seedGuestOrdersProduct(admin);
      const order = await placeRegenerationOrder(playwright, product, syntheticMobile());
      const ui = guestPasswordUi(page);
      const started = Date.now();

      const moderator = await signedInModerator(page);
      const session = await ApiSession.signIn(moderator);
      const guestContext = await browser.newContext();
      try {
        await test.step('the Moderator opens the detail, regenerates with Verified and sees the password once', async () => {
          await openStaffDetail(page, order.orderId, storedOrderOf(order.trackingNumber));
          await expect(ui.sectionHeading, 'the Guest password section is shown').toBeVisible();
          const { response, password } = await regenerateInPage(page,
            { methods: ['PRODUCTS'], outcome: 'VERIFIED', note: syntheticNote });
          const answered = await expectRegenerationResponse(response, { outcome: 'VERIFIED', replayed: false, version: 2 });
          expect(password === answered.password, 'the panel shows the answered password').toBe(true);
          expect(password === order.password, 'the new password differs from the placement password').toBe(false);
          await expect(ui.shownOnce).toBeVisible();
          await ui.done.click();
          await expect(ui.dialog, 'Done closes the dialog').toBeHidden();
          expect(await ui.anyPassword(page.locator('body')).count(), 'no password text remains after Done').toBe(0);

          const guest = await guestContext.newPage();
          await guest.goto(guestTrackingRoutes.formPage);
          await expectRefusedTrack(await trackOrder(guest, order.trackingNumber, order.password), 401);
          await expectTracked(await trackOrder(guest, order.trackingNumber, password!), storedOrderOf(order.trackingNumber),
            order.placedAt);
        });

        await test.step('an anonymous command answers 401 and a blank-note command answers 400, writing nothing', async () => {
          const anonymous = await sendRaw(api, 'POST', guestPasswordRoutes.regenerate(order.orderId), {
            data: JSON.stringify(regenerateBody(2)), headers: { 'Content-Type': 'application/json' },
          });
          await expectRegenerationError(anonymous, 401, 'AUTHENTICATION_REQUIRED');
          const blank = await commandAs(session, order.orderId, regenerateBody(2, { note: '   ' }));
          await expectRegenerationError(blank, 400, 'INVALID_REQUEST');
          const audit = regenerationAudit(order.orderId);
          expect(audit.rows, 'only the one regeneration is recorded').toBe(1);
          expect(audit.verified, 'it is the verified one').toBe(1);
        });
      } finally {
        await guestContext.close();
        await session.dispose();
      }
      test.info().annotations.push({ type: 'smoke body duration (ms)', description: String(Date.now() - started) });
    });
});
