import { randomUUID } from 'node:crypto';
import type { Locator, Page } from '@playwright/test';
import { holdNext } from './accountRecoverySupport';
import { createCategory, expect, tabTo, token } from './catalogSupport';
import { expectTargets, horizontalOverflow, seedCartProduct, signInWithCart, signOutOfAccount, test } from './cartSupport';
import { placeAccountOrderThroughApi, syntheticRecipient } from './checkoutSupport';
import {
  accountOrdersLink, detailResponseWhere, detailUi, expectHistoryResponse, historyResponseWhere, historyUi,
  isHistoryRequest, openOrdersFromAccount, orderHistoryCopy, orderHistoryRoutes,
} from './orderHistorySupport';
import { accentColour } from './profileSupport';
import { word } from './searchSupport';
import { registerThroughApi } from './support';

/**
 * Ticket 33 T7 accessibility and layout (E2E-33-21): the history and details by keyboard only at 375 px, their names,
 * focus and amber focus ring, and the 44 px targets and no horizontal overflow at 375 px and 1280 px for the list, the
 * empty state, the details with the disclosure open, the not-found view and a failed load.
 *
 * Written test-first on 2026-12-07. Before the feature the test fails at its first positive control: `/account` has no
 * **My orders** link to Tab to.
 */
const widths = [375, 1280] as const;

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

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

/** Presses Shift+Tab until `target` has focus. */
async function shiftTabTo(page: Page, target: Locator, limit = 20): Promise<void> {
  for (let presses = 0; presses < limit; presses += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Shift+Tab');
  }
  throw new Error(`Not reachable with ${limit} Shift+Tab presses`);
}

test.describe('E2E-33-21 keyboard, focus, labels and layouts', () => {
  test('E2E-33-21 the history and details work by keyboard with labels and focus; 44 px targets and no overflow at 375 and 1280 px',
    { tag: ['@t33', '@t33-T7', '@a11y', '@compat'] }, async ({ page, actors, api }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Access ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} access`, '23.00');
      const k = await registerThroughApi(api);
      const e = await registerThroughApi(api);
      const recipient = syntheticRecipient();
      const trackingNumber = (await placeAccountOrderThroughApi(api, k, [{ productId: p.id, quantity: 1 }], recipient))
        .order.trackingNumber;
      const history = historyUi(page);
      const details = detailUi(page);

      await page.setViewportSize({ width: 375, height: 812 });
      await signInWithCart(page, k);
      const accent = await accentColour(page);

      await test.step('375 px keyboard: Tab to My orders on /account and press Enter; the table is labelled', async () => {
        await tabTo(page, accountOrdersLink(page));
        expect(await outlineColour(accountOrdersLink(page)), 'amber focus ring on My orders').toBe(accent);
        const listed = historyResponseWhere(page);
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(orderHistoryRoutes.listPage);
        await expectHistoryResponse(await listed, { page: 0 });
        await expect(history.caption, 'the table has a caption').toHaveCount(1);
        await expect(history.caption).not.toHaveText('');
        await expect(history.columnHeaders).toHaveText([orderHistoryCopy.colOrder, orderHistoryCopy.colStatus,
          orderHistoryCopy.colTotal]);
        await expect(history.rowLink(trackingNumber)).toHaveAccessibleName(trackingNumber);
        await expect(history.row(trackingNumber).locator('.chip'), 'status is text, not colour alone')
          .toHaveText(orderHistoryCopy.statusPlaced);
      });

      await test.step('375 px keyboard: Tab to the row, open it, open the disclosure, Shift+Tab back to My orders', async () => {
        await tabTo(page, history.rowLink(trackingNumber));
        expect(await outlineColour(history.rowLink(trackingNumber)), 'amber focus ring on the row link').toBe(accent);
        const opened = detailResponseWhere(page);
        await page.keyboard.press('Enter');
        expect((await opened).status(), 'the detail read').toBe(200);
        await expect(details.trackingHeading(trackingNumber)).toBeVisible();
        await tabTo(page, details.disclosureSummary);
        expect(await outlineColour(details.disclosureSummary), 'amber focus ring on the disclosure').toBe(accent);
        await page.keyboard.press('Enter');
        expect(await details.disclosure.evaluate((element) => (element as HTMLDetailsElement).open), 'opened by keyboard')
          .toBe(true);
        await expect(details.disclosure).toContainText(recipient.recipientName);
        await expect(details.disclosure).toContainText(recipient.addressLine);
        await shiftTabTo(page, details.backLink);
        expect(await outlineColour(details.backLink), 'amber focus ring on the back link').toBe(accent);
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL(orderHistoryRoutes.listPage);
        await expect(history.rowLink(trackingNumber)).toBeVisible();
      });

      for (const width of widths) {
        await test.step(`${width} px: targets and overflow for the list, the details, the not-found view and a failed load`, async () => {
          await page.setViewportSize({ width, height: 900 });
          await page.goto('/account');
          await expectTargets([accountOrdersLink(page)]);
          await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
          await expectTargets([history.rowLink(trackingNumber)]);
          await expectNoOverflow(page, 'the list');
          if (width === 375) expect(await textLines(history.rowLink(trackingNumber)), 'the row Tracking Number on one line').toBe(1);

          const opened = detailResponseWhere(page);
          await history.rowLink(trackingNumber).click();
          expect((await opened).status(), 'the detail read').toBe(200);
          await details.disclosureSummary.click();
          await expect(details.placedTime).toBeVisible();
          await expectTargets([details.backLink, details.disclosureSummary]);
          await expectNoOverflow(page, 'the details with the disclosure open');
          if (width === 375) {
            expect(await textLines(details.trackingHeading(trackingNumber)), 'the details Tracking Number on one line').toBe(1);
          }

          const missing = detailResponseWhere(page);
          await page.goto(orderHistoryRoutes.detailPage(randomUUID()));
          expect((await missing).status(), 'an unknown id answers 404').toBe(404);
          await expect(details.notFoundHeading).toBeFocused();
          await expectTargets([details.backLink]);
          await expectNoOverflow(page, 'the not-found view');

          const release = await holdNext(page, isHistoryRequest);
          const requested = page.waitForRequest((request) => isHistoryRequest(new URL(request.url()), request.method()));
          await page.goto(orderHistoryRoutes.listPage);
          await requested;
          release(true);
          await expect(history.alert, 'the failure is announced by role="alert"').toBeVisible();
          await expectTargets([history.tryAgain]);
          await expectNoOverflow(page, 'the failure state');
        });
      }

      await test.step('E\'s empty state at 375 and 1280 px', async () => {
        await signOutOfAccount(page);
        await signInWithCart(page, e);
        for (const width of widths) {
          await page.setViewportSize({ width, height: 900 });
          const body = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
          expect(body.totalItems, 'E has no Orders').toBe(0);
          await expect(history.empty).toBeVisible();
          await expectTargets([history.startShopping]);
          await expectNoOverflow(page, `the empty state at ${width} px`);
          await page.goto('/account');
        }
      });
    });
});
