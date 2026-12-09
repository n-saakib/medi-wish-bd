import type { Locator, Page } from '@playwright/test';
import { holdNext } from './accountRecoverySupport';
import { ApiSession, apiStaff } from './apiSession';
import { expect, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, test } from './cartSupport';
import { guestTrackingRoutes, trackingUi, trackOrder } from './guestTrackingSupport';
import {
  approveResponseWhere, countReviewCommands, flaggedOrder, guestReviewOrder, isReviewQueueRequest, manualReviewCopy,
  rejectResponseWhere, reviewApi, reviewRoutes, reviewRows, reviewUi, seedReviewProducts, syntheticReason,
} from './manualReviewSupport';
import { detailResponseWhere, detailUi, orderHistoryCopy, orderHistoryRoutes } from './orderHistorySupport';
import { accentColour } from './profileSupport';
import { openStaffDetail, orderVersion, queueUi, staffOrdersCopy, storedOrderOf } from './staffOrdersSupport';
import { registerThroughApi, signedInModerator, signIn } from './support';
import { frontendUrl } from './testApi';

/**
 * Ticket 37 T7 accessibility and layout (E2E-37-21): approve and reject by keyboard only at 375 px (Escape closes a
 * dialog, returns focus and sends nothing; the dialog traps focus), the reason field's label, counter and announced
 * error, an approve dialog without a note field, review state as text, the amber focus ring, and 44 px targets and no
 * horizontal overflow at 375 px and 1280 px for the Review tab, the card, both dialogs, a rejected Order on `/track/order`
 * and `/account/orders/{id}`, the Review tab's empty state (layout only: the next Review answer's body is replaced with
 * an empty page, since the shared schema always holds earlier Orders) and its failure state.
 *
 * Written test-first on 2026-12-09. Before the feature the test fails at its first positive control: the staff detail
 * has no **Approve** to Tab to.
 */
const widths = [375, 1280] as const;
const emptyPage = { items: [], page: 0, size: 20, totalItems: 0 };

/** The computed outline colour of a focused control. */
function outlineColour(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).outlineColor);
}

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

/** Whether focus is inside `dialog`. */
function focusInside(dialog: Locator): Promise<boolean> {
  return dialog.evaluate((element) => element.contains(document.activeElement));
}

/** After each Tab and Shift+Tab press focus is inside the dialog; never the page behind it nor the document body. */
async function expectFocusTrapped(page: Page, dialog: Locator, presses = 6): Promise<void> {
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let index = 0; index < presses; index += 1) {
      await page.keyboard.press(key);
      expect(await focusInside(dialog), `focus stays in the dialog after ${key}`).toBe(true);
    }
  }
}

/** Replaces the body of the next answered Review-queue response with an empty page, keeping status and headers. */
async function emptyNextReviewQueue(page: Page): Promise<void> {
  let served = false;
  await page.route((url) => isReviewQueueRequest(url, 'GET'), async (route) => {
    if (served || route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    if (response.status() === 401) return route.fulfill({ response });
    served = true;
    await route.fulfill({ response, json: emptyPage });
  });
}

test.describe('E2E-37-21 keyboard, focus, labels and layouts', () => {
  test('E2E-37-21 approve and reject work by keyboard with labels and focus; 44 px targets and no overflow at 375 and 1280 px',
    { tag: ['@t37', '@t37-T7', '@a11y', '@compat'] }, async ({ page, browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Access');
      const k = await registerThroughApi(api);
      const [a, b, c] = [await flaggedOrder(api, k, products), await flaggedOrder(api, k, products),
        await flaggedOrder(api, k, products)];
      const g = await guestReviewOrder(playwright, 'flagged', products);
      const adm = await apiStaff(api, 'ADMIN');
      const queue = queueUi(page);
      const review = reviewUi(page);
      const commands = countReviewCommands(page);

      await page.setViewportSize({ width: 375, height: 812 });
      const m = await signedInModerator(page);
      const mSession = await ApiSession.signIn(m);
      const accent = await accentColour(page);
      try {
        await test.step('375 px keyboard: Escape closes the approve dialog, returns focus and sends nothing', async () => {
          await openStaffDetail(page, a.orderId, storedOrderOf(a.trackingNumber),
            { review: 'PENDING', version: orderVersion(a.trackingNumber) });
          await expect(review.reviewChip('PENDING'), 'review state is text').toHaveText(staffOrdersCopy.review.PENDING);
          await tabTo(page, review.approve);
          expect(await outlineColour(review.approve), 'amber focus ring on Approve').toBe(accent);
          await page.keyboard.press('Enter');
          await expect(review.approveHeading).toBeVisible();
          await expect.poll(() => focusInside(review.approveDialog), 'focus moves into the dialog').toBe(true);
          await expect(review.approveDialog.getByRole('textbox'), 'the approve dialog has no note field').toHaveCount(0);
          await expectFocusTrapped(page, review.approveDialog);
          await page.keyboard.press('Escape');
          await expect(review.approveDialog).toBeHidden();
          await expect(review.approve, 'focus returns to Approve').toBeFocused();
          expect(commands.all(), 'Escape sends nothing').toBe(0);
        });

        await test.step('375 px keyboard: approve A in the dialog; the outcome is announced politely', async () => {
          await page.keyboard.press('Enter');
          await expect(review.approveHeading).toBeVisible();
          await tabTo(page, review.dialogApprove, 10);
          expect(await outlineColour(review.dialogApprove), 'amber focus ring on the dialog\'s Approve').toBe(accent);
          const answered = approveResponseWhere(page);
          await page.keyboard.press('Enter');
          expect((await answered).status(), 'the keyboard approve').toBe(200);
          await expect(review.approvedStatus, 'announced in a polite status region').toBeVisible();
          await expect(review.reviewChip('APPROVED')).toHaveText(staffOrdersCopy.review.APPROVED);
        });

        await test.step('375 px keyboard: the reject dialog labels the reason, counts it, announces the error; Escape sends nothing', async () => {
          await openStaffDetail(page, b.orderId, storedOrderOf(b.trackingNumber),
            { review: 'PENDING', version: orderVersion(b.trackingNumber) });
          await tabTo(page, review.reject);
          expect(await outlineColour(review.reject), 'amber focus ring on Reject order').toBe(accent);
          await page.keyboard.press('Enter');
          await expect(review.rejectHeading).toBeVisible();
          await expect.poll(() => focusInside(review.rejectDialog), 'focus moves into the dialog').toBe(true);
          await expect(review.reason, 'the field has its label').toHaveCount(1);
          await expect(review.counter).toHaveText(manualReviewCopy.counter(0));
          await expectFocusTrapped(page, review.rejectDialog);
          await tabTo(page, review.dialogReject, 10);
          await page.keyboard.press('Enter');
          await expect(review.reasonError, 'the error is announced by role="alert"').toBeVisible();
          await expect(review.reason, 'focus moves to the field').toBeFocused();
          expect(commands.sent(reviewRoutes.reject(b.orderId)), 'no reject request').toBe(0);
          await page.keyboard.press('Escape');
          await expect(review.rejectDialog).toBeHidden();
          await expect(review.reject, 'focus returns to Reject order').toBeFocused();
          expect(commands.all(), 'only the one approval was sent').toBe(1);
        });

        await test.step('375 px keyboard: reject B with a typed reason', async () => {
          await page.keyboard.press('Enter');
          await expect(review.rejectHeading).toBeVisible();
          await tabTo(page, review.reason, 10);
          const reason = syntheticReason();
          await page.keyboard.type(reason);
          await expect(review.counter).toHaveText(manualReviewCopy.counter(reason.length));
          await tabTo(page, review.dialogReject, 10);
          expect(await outlineColour(review.dialogReject), 'amber focus ring on the dialog\'s Reject order').toBe(accent);
          const answered = rejectResponseWhere(page);
          await page.keyboard.press('Enter');
          expect((await answered).status(), 'the keyboard reject').toBe(200);
          await expect(review.rejectedStatus, 'announced in a polite status region').toBeVisible();
          await expect(review.statusChip('CANCELLED')).toHaveText(staffOrdersCopy.status.CANCELLED);
          await expect(review.reviewChip('REJECTED')).toHaveText(staffOrdersCopy.review.REJECTED);
        });

        const g2 = await reviewApi(adm.session).reject(g.orderId, orderVersion(g.trackingNumber), syntheticReason());
        expect(g2.status(), 'the Admin rejects G through the API').toBe(200);
        const guest = await browser.newContext({ baseURL: frontendUrl });
        const owner = await browser.newContext({ baseURL: frontendUrl });
        try {
          const guestPage = await guest.newPage();
          const ownerPage = await owner.newPage();
          await signIn(ownerPage, k.username, k.password);
          await expect(ownerPage).toHaveURL('/account');

          for (const width of widths) {
            await test.step(`${width} px: targets and overflow for the Review tab, card, dialogs, customer views, empty and failed tab`, async () => {
              await page.setViewportSize({ width, height: 900 });
              await queue.open();
              await queue.selectTab('REVIEW');
              await expect(queue.tab('REVIEW'), 'the tab exposes its pressed state').toHaveAttribute('aria-pressed', 'true');
              await expectTargets([queue.tab('PLACED'), queue.tab('REVIEW'), queue.tab('CONFIRMED'), queue.tab('ALL')]);
              await queue.showRow(c.trackingNumber, 'REVIEW');
              await expect(queue.reviewCell(c.trackingNumber), 'review is text').toHaveText(staffOrdersCopy.review.PENDING);
              await expectTargets([queue.rowLink(c.trackingNumber)]);
              await expectNoOverflow(page, `the Review tab at ${width} px`);

              await openStaffDetail(page, c.orderId, storedOrderOf(c.trackingNumber),
                { review: 'PENDING', version: orderVersion(c.trackingNumber) });
              await expect(review.cardHeading).toBeVisible();
              await expectTargets([review.approve, review.reject]);
              await expectNoOverflow(page, `the card at ${width} px`);
              await review.approve.click();
              await expect(review.approveHeading).toBeVisible();
              await expectTargets([review.dialogApprove, review.keepReviewing]);
              await expectNoOverflow(page, `the approve dialog at ${width} px`);
              await review.keepReviewing.click();
              await review.reject.click();
              await expect(review.rejectHeading).toBeVisible();
              await expectTargets([review.reason, review.dialogReject, review.keepOrder]);
              await expectNoOverflow(page, `the reject dialog at ${width} px`);
              await review.keepOrder.click();
              expect(commands.sent(reviewRoutes.approve(c.orderId)) + commands.sent(reviewRoutes.reject(c.orderId)),
                'Keep reviewing and Keep order send nothing').toBe(0);

              await guestPage.setViewportSize({ width, height: 900 });
              await guestPage.goto(guestTrackingRoutes.formPage);
              await trackOrder(guestPage, g.trackingNumber, g.password);
              await expect(trackingUi(guestPage).chip).toHaveText(orderHistoryCopy.statusCancelled);
              await expectNoOverflow(guestPage, `the rejected Order on /track/order at ${width} px`);

              await ownerPage.setViewportSize({ width, height: 900 });
              const shown = detailResponseWhere(ownerPage);
              await ownerPage.goto(orderHistoryRoutes.detailPage(b.orderId));
              expect((await shown).status(), 'K\'s detail read').toBe(200);
              await expect(detailUi(ownerPage).chip).toHaveText(orderHistoryCopy.statusCancelled);
              await expectNoOverflow(ownerPage, `the rejected Order on /account/orders at ${width} px`);

              await queue.open();
              await emptyNextReviewQueue(page);
              await queue.selectTab('REVIEW');
              await expect(queue.empty('REVIEW')).toBeVisible();
              await expectTargets([queue.tab('PLACED'), queue.tab('REVIEW'), queue.tab('CONFIRMED'), queue.tab('ALL')]);
              await expectNoOverflow(page, `the empty Review tab at ${width} px`);
              await page.unrouteAll({ behavior: 'ignoreErrors' });

              await queue.open();
              const release = await holdNext(page, isReviewQueueRequest);
              const requested = page.waitForRequest((request) => isReviewQueueRequest(new URL(request.url()), request.method()));
              await queue.tab('REVIEW').click();
              await requested;
              release(true);
              await expect(queue.alert, 'the failure is announced by role="alert"').toBeVisible();
              await expectTargets([queue.tryAgain]);
              await expectNoOverflow(page, `the failed Review tab at ${width} px`);
              await page.unrouteAll({ behavior: 'ignoreErrors' });
            });
          }
        } finally {
          await guest.close();
          await owner.close();
        }
        expect(reviewRows(c.trackingNumber), 'C was never decided').toEqual([]);
      } finally {
        await mSession.dispose();
        await adm.session.dispose();
      }
    });
});
