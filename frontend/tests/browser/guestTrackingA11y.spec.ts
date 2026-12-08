import type { Locator, Page } from '@playwright/test';
import { expectFieldError, otherCode } from './accountRecoverySupport';
import { createCategory, expect, tabTo, token } from './catalogSupport';
import { expectTargets, horizontalOverflow, seedCartProduct, signInWithCart, test } from './cartSupport';
import { placeGuestOrderThroughApi, storedOrders, syntheticRecipient } from './checkoutSupport';
import {
  expectAccessNotice, expectEmptyForm, expectOpened, expectTrackedView, guestPromptLink, guestTrackingCopy,
  guestTrackingRoutes, isCurrentRequest, isEndRequest, isLookupRequest, lookupAttemptLimit, mainTrackingLinks, placeGuestOrderInBrowser,
  trackingApi, trackingResponseWhere, trackingUi, expectTrackingHeading,
} from './guestTrackingSupport';
import { expectHistoryResponse, openOrdersFromAccount, orderHistoryCopy } from './orderHistorySupport';
import { accentColour } from './profileSupport';
import { word } from './searchSupport';
import { registerThroughApi } from './support';
import { apiUrl } from './testApi';

/**
 * Ticket 30 T7 accessibility and layout (E2E-30-21): `/track` and the tracked Order by keyboard only at 320 px, their
 * labels, focus and amber focus ring, and the 44 px targets and no horizontal overflow at 320 px and 1280 px for the
 * form, the mismatch (A7), limit (A8) and in-place notice (A10) states and the Order view with the disclosure open.
 * Each state is measured at both widths while it is shown, with no new lookup. Budget: G 2, H 6.
 *
 * Written test-first on 2026-12-08. Before the feature the test fails at its first positive control: the header has no
 * **Track order** link to Tab to.
 */
const widths = [320, 1280] as const;

/** The computed outline colour of a focused control. */
function outlineColour(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).outlineColor);
}

/** How many distinct text lines the element's text occupies (by `Range.getClientRects`). */
function textLines(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return new Set(Array.from(range.getClientRects()).map((rect) => Math.round(rect.top))).size;
  });
}

/** Measures the shown state at 320 px and 1280 px (targets and overflow), then returns to 320 px. */
async function measure(page: Page, what: string, targets: () => Locator[]): Promise<void> {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await expect(trackingUi(page).headerLink, `the header Track order link at ${width} px`)
      .toHaveAttribute('href', guestTrackingRoutes.formPage);
    await expectTargets([trackingUi(page).headerLink, ...targets()]);
    expect(await horizontalOverflow(page), `${what} has no horizontal overflow at ${width} px`).toBe(0);
  }
  await page.setViewportSize({ width: 320, height: 800 });
}

test.describe('E2E-30-21 keyboard, focus, labels and layouts', () => {
  test('E2E-30-21 /track and the tracked Order work by keyboard with labels and focus; 44 px targets and no overflow at 320 and 1280 px',
    { tag: ['@t30', '@t30-T7', '@a11y', '@compat'] }, async ({ page, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Keys ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} keys`, '18.00');
      const q = await seedCartProduct(admin, category.id, `${word()} more`, '7.00');
      const g = await placeGuestOrderThroughApi(playwright,
        [{ productId: p.id, quantity: 1 }, { productId: q.id, quantity: 2 }], syntheticRecipient());
      const [stored] = storedOrders({ trackingNumbers: [g.trackingNumber] });
      const k = await registerThroughApi(api);
      const ui = trackingUi(page);
      const lookups: string[] = [];
      page.on('request', (request) => {
        if (isLookupRequest(new URL(request.url()), request.method())) lookups.push(request.method());
      });

      await page.setViewportSize({ width: 320, height: 800 });
      const h = await test.step('H is placed through browser checkout at 320 px; its Order placed view has no tracking link',
        async () => {
          const placed = await placeGuestOrderInBrowser(page, category.id, p, syntheticRecipient());
          await expect(mainTrackingLinks(page), 'no tracking link on the guest Order placed view').toHaveCount(0);
          return placed;
        });
      const accent = await accentColour(page);

      await test.step('320 px keyboard: Tab to the header Track order link and press Enter; the h1 has focus', async () => {
        await page.goto('/');
        await tabTo(page, ui.headerLink);
        expect(await outlineColour(ui.headerLink), 'amber focus ring on Track order').toBe(accent);
        await page.keyboard.press('Enter');
        await expectEmptyForm(page);
        await expect(ui.formHeading, 'the /track h1 has focus on arrival').toBeFocused();
      });

      await test.step('the fields are labelled, autocomplete is off, the password is masked; the support line replaces Forgot password',
        async () => {
          for (const [field, label] of [[ui.trackingNumber, guestTrackingCopy.trackingNumberLabel],
            [ui.password, guestTrackingCopy.passwordLabel]] as const) {
            await expect(ui.main.locator('label').filter({ hasText: label }).first(), `the ${label} label is visible`)
              .toBeVisible();
            await expect(field).toHaveAttribute('autocomplete', 'off');
          }
          await expect(ui.password).toHaveAttribute('type', 'password');
          await expect(ui.lostPassword).toBeVisible();
          await expect(ui.forgotPassword, 'no Forgot password? link while Ticket 31 is on hold').toHaveCount(0);
          await tabTo(page, ui.myOrders);
          expect(await outlineColour(ui.myOrders), 'amber focus ring on My orders').toBe(accent);
          await expect(ui.myOrders).toHaveAttribute('href', '/account/orders');
          await measure(page, 'the form', () => [ui.track]);
        });

      await test.step('Enter on the empty form sends nothing, marks both fields and focuses the Tracking Number', async () => {
        await tabTo(page, ui.trackingNumber);
        const before = lookups.length;
        await page.keyboard.press('Enter');
        await expectFieldError(ui.trackingNumber, guestTrackingCopy.trackingNumberInvalid);
        await expectFieldError(ui.password, guestTrackingCopy.passwordInvalid);
        await expect(ui.trackingNumber).toBeFocused();
        await expect(ui.alertWith(guestTrackingCopy.mismatch), 'the mismatch alert is not used for blank input').toHaveCount(0);
        expect(lookups.length, 'no lookup for a blank form').toBe(before);
      });

      await test.step('a wrong password by keyboard shows the mismatch alert (A7)', async () => {
        await page.keyboard.type(g.trackingNumber);
        await tabTo(page, ui.password);
        await page.keyboard.type(otherCode(g.password));
        const looked = trackingResponseWhere(page, isLookupRequest);
        await page.keyboard.press('Enter');
        expect((await looked).status(), 'the wrong pair').toBe(401);
        await expect(ui.alertWith(guestTrackingCopy.mismatch)).toBeVisible();
        await measure(page, 'the mismatch state', () => [ui.track]);
      });

      await test.step('the right pair by keyboard opens G with focus on its h1; the disclosure opens by keyboard', async () => {
        await tabTo(page, ui.password);
        await page.keyboard.type(g.password);
        const looked = trackingResponseWhere(page, isLookupRequest);
        const read = trackingResponseWhere(page, isCurrentRequest);
        await page.keyboard.press('Enter');
        await expectOpened(await looked);
        expect((await read).status(), 'the read').toBe(200);
        await expectTrackedView(page, stored, g.placedAt);
        await expectTrackingHeading(page, g.trackingNumber);
        await expect(ui.heading, 'the Order h1 has focus on arrival').toBeFocused();
        await expect(ui.chip, 'status is text, not colour alone').toHaveText(orderHistoryCopy.statusPlaced);
        await tabTo(page, ui.disclosureSummary);
        expect(await outlineColour(ui.disclosureSummary), 'amber focus ring on the disclosure').toBe(accent);
        await page.keyboard.press('Enter');
        expect(await ui.disclosure.evaluate((element) => (element as HTMLDetailsElement).open), 'opened by keyboard').toBe(true);
        await measure(page, 'the Order view with the disclosure open', () => [ui.disclosureSummary, ui.trackAnother]);
        expect(await textLines(ui.heading), 'the Tracking Number on one line at 320 px').toBe(1);
        await tabTo(page, ui.trackAnother);
        expect(await outlineColour(ui.trackAnother), 'amber focus ring on Track another order').toBe(accent);
      });

      await test.step('Track another order by keyboard, then /track/order shows the notice in place (A10)', async () => {
        await expect(ui.trackAnother).toBeFocused();
        const ended = trackingResponseWhere(page, isEndRequest);
        await page.keyboard.press('Enter');
        expect((await ended).status(), 'DELETE current').toBe(204);
        await expectEmptyForm(page);
        const read = trackingResponseWhere(page, isCurrentRequest);
        await page.goto(guestTrackingRoutes.orderPage);
        expect((await read).status(), 'no access').toBe(401);
        await expectAccessNotice(page);
        await measure(page, 'the in-place notice', () => [ui.track]);
      });

      await test.step('the attempt after the limit by keyboard shows the limit alert (A8)', async () => {
        const http = await playwright.request.newContext({ baseURL: apiUrl });
        try {
          const spend = trackingApi(http);
          for (let attempt = 0; attempt < lookupAttemptLimit; attempt += 1) {
            const response = await spend.lookup({ trackingNumber: h.trackingNumber, password: otherCode(h.password) });
            expect(response.status(), `spent attempt ${attempt + 1}`).toBe(401);
          }
        } finally {
          await http.dispose();
        }
        await page.goto(guestTrackingRoutes.formPage);
        await expect(ui.formHeading).toBeFocused();
        await tabTo(page, ui.trackingNumber);
        await page.keyboard.type(h.trackingNumber);
        await tabTo(page, ui.password);
        await page.keyboard.type(h.password);
        const looked = trackingResponseWhere(page, isLookupRequest);
        await page.keyboard.press('Enter');
        expect((await looked).status(), 'the sixth attempt').toBe(429);
        await expect(ui.alertWith(guestTrackingCopy.tooManyAttempts)).toBeVisible();
        await measure(page, 'the limit state', () => [ui.track]);
      });

      await test.step('My orders\' Track it here link is keyboard-reachable with the amber ring and leads to /track', async () => {
        await signInWithCart(page, k);
        const body = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
        expect(body.totalItems, 'K has no Orders').toBe(0);
        await tabTo(page, guestPromptLink(page));
        expect(await outlineColour(guestPromptLink(page)), 'amber focus ring on Track it here').toBe(accent);
        await expect(guestPromptLink(page)).toHaveAttribute('href', guestTrackingRoutes.formPage);
        expect(await horizontalOverflow(page), 'My orders has no overflow at 320 px').toBe(0);
      });
    });
});
