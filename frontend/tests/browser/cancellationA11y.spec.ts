import type { Locator, Page } from '@playwright/test';
import { recordPage } from './accountRecoverySupport';
import { apiStaff } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, signInWithCart, test } from './cartSupport';
import {
  cancelUi, countCalls, cutoffUi, isCustomerCancelRequest, isGuestCancelRequest, isStaffCancelRequest, openCustomerOrder,
  openSettings, staffCancelUi, syntheticCancelReason, withCutoff, type CancelUi,
} from './cancellationSupport';
import { answeredWhere, deliveryPerson, openDispatchDetail, readyOrder, settledGoto } from './dispatchSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { customerStatusText } from './orderHistorySupport';
import { accentColour } from './profileSupport';
import { staffOrdersCopy } from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { frontendUrl } from './testApi';

/**
 * Ticket 38 T7 accessibility and layout (E2E-38-21): keyboard-only customer, guest and staff cancels; labelled dialogs
 * with trapped focus; Escape returning focus and sending nothing; the reason error announced; outcomes announced; the
 * cutoff options as a labelled radio group chosen with arrow keys; Change history as a keyboard `<details>` over a
 * captioned table; status as text; 44 px targets; the amber focus ring; no horizontal overflow at 375 px (staff detail
 * at 1280 px).
 *
 * Written test-first on 2026-12-13. Before the feature it fails at its first positive control: the Order page has no
 * **Cancel order** to Tab to.
 */
function outlineColour(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).outlineColor);
}

function focusInside(dialog: Locator): Promise<boolean> {
  return dialog.evaluate((element) => element.contains(document.activeElement));
}

async function expectFocusTrapped(page: Page, dialog: Locator, presses = 6): Promise<void> {
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let index = 0; index < presses; index += 1) {
      await page.keyboard.press(key);
      expect(await focusInside(dialog), `focus stays in the dialog after ${key}`).toBe(true);
    }
  }
}

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

/**
 * Keyboard cancel on an open customer or guest view: the X button and then Escape each close the dialog (nothing sent,
 * focus back on **Cancel order**), then Enter on the dialog's confirm.
 */
async function keyboardCancel(page: Page, ui: CancelUi, accent: string, sentCount: () => number): Promise<void> {
  await tabTo(page, ui.action);
  expect(await outlineColour(ui.action), 'amber focus ring on Cancel order').toBe(accent);
  await expectTargets([ui.action]);
  await page.keyboard.press('Enter');
  await expect(ui.dialogHeading).toBeVisible();
  await expect(ui.dialog, 'the dialog is labelled by its title').toHaveAccessibleName(/\S/);
  await expect(ui.keep, 'Keep order has the initial focus').toBeFocused();
  await expectTargets([ui.keep, ui.close, ui.confirm]);
  await expectNoOverflow(page, 'the cancel dialog');
  await expectFocusTrapped(page, ui.dialog);
  await tabTo(page, ui.close, 10);
  await page.keyboard.press('Enter');
  await expect(ui.dialog).toBeHidden();
  await expect(ui.action, 'the X button returns focus to Cancel order').toBeFocused();
  expect(sentCount(), 'the X button sends nothing').toBe(0);
  await page.keyboard.press('Enter');
  await expect(ui.dialogHeading).toBeVisible();
  await expect(ui.keep, 'Keep order has the initial focus again').toBeFocused();
  await page.keyboard.press('Escape');
  await expect(ui.dialog).toBeHidden();
  await expect(ui.action, 'focus returns to Cancel order').toBeFocused();
  expect(sentCount(), 'Escape sends nothing').toBe(0);
  await page.keyboard.press('Enter');
  await expect(ui.dialogHeading).toBeVisible();
  await tabTo(page, ui.confirm, 10);
  await page.keyboard.press('Enter');
  await expect(ui.cancelled, 'announced in a polite status region').toBeVisible();
  await expect(ui.chip('CANCELLED'), 'status as text').toHaveText(customerStatusText('CANCELLED'));
}

test.describe('E2E-38-21 keyboard, labels and layouts', () => {
  test('E2E-38-21 cancels and the cutoff work by keyboard with labels, announced results, 44 px targets and no overflow',
    { tag: ['@t38', '@t38-T7', '@a11y', '@compat'] }, async ({ page, browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Cancel access');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const adm = await apiStaff(api, 'ADMIN');
      const d1 = await deliveryPerson(api);
      const p = await plainOrder(api, k, products);
      const ready = await readyOrder(mod.session, await plainOrder(api, k, products), d1);
      const s = await readyOrder(mod.session, await plainOrder(api, k, products), d1);
      const g = await guestReviewOrder(playwright, 'plain', products);
      await page.setViewportSize({ width: 375, height: 812 });
      // Read from the site's stylesheet once a page has loaded; a blank page has no `--accent`.
      let accent = '';
      const customerCalls = recordPage(page);
      const guest = await browser.newContext({ baseURL: frontendUrl, viewport: { width: 375, height: 812 } });
      const m = await staffContext(browser, 'moderator');
      const a = await staffContext(browser, 'admin');
      try {
        await test.step('375 px: the support state of a Ready Order has no overflow', async () => {
          await signInWithCart(page, k);
          accent = await accentColour(page);
          expect(accent, 'the accent colour is read from the site').not.toBe('rgb(0, 0, 0)');
          await openCustomerOrder(page, ready, 'SUPPORT');
          await expect(cancelUi(page).support).toBeVisible();
          await expectNoOverflow(page, 'Order details with the support line');
        });

        await test.step('375 px keyboard: the customer cancel', async () => {
          await openCustomerOrder(page, p, 'SELF_SERVICE');
          await expectNoOverflow(page, 'Order details with Cancel order');
          await keyboardCancel(page, cancelUi(page), accent, () => countCalls(customerCalls, isCustomerCancelRequest));
        });

        await test.step('375 px keyboard: the guest cancel', async () => {
          const gPage = await guest.newPage();
          const guestCalls = recordPage(gPage);
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          await trackOrder(gPage, g.trackingNumber, g.password);
          await expectNoOverflow(gPage, 'the guest view');
          await keyboardCancel(gPage, cancelUi(gPage), accent, () => countCalls(guestCalls, isGuestCancelRequest));
        });

        await test.step('1280 px keyboard: the staff cancel with a labelled reason and an announced error', async () => {
          await m.page.setViewportSize({ width: 1280, height: 900 });
          const staffCalls = recordPage(m.page);
          const sent = () => countCalls(staffCalls, isStaffCancelRequest);
          const staff = staffCancelUi(m.page);
          await openDispatchDetail(m.page, s);
          await expectNoOverflow(m.page, 'the staff detail');
          await tabTo(m.page, staff.cancelAction);
          expect(await outlineColour(staff.cancelAction), 'amber focus ring on Cancel order').toBe(accent);
          await expectTargets([staff.cancelAction]);
          await m.page.keyboard.press('Enter');
          await expect(staff.cancelHeading).toBeVisible();
          await expect(staff.reason, 'the reason is labelled').toHaveAccessibleName(/\S/);
          await expectFocusTrapped(m.page, staff.cancelDialog);
          await m.page.keyboard.press('Escape');
          await expect(staff.cancelDialog).toBeHidden();
          await expect(staff.cancelAction, 'focus returns to Cancel order').toBeFocused();
          expect(sent(), 'Escape sends nothing').toBe(0);
          await m.page.keyboard.press('Enter');
          await tabTo(m.page, staff.confirmCancel, 10);
          await m.page.keyboard.press('Enter');
          await expect(staff.reason).toHaveAttribute('aria-invalid', 'true');
          await expect(staff.reason, 'the error is announced through the description').toHaveAccessibleDescription(/\S/);
          expect(sent(), 'no request while the reason is empty').toBe(0);
          await staff.reason.focus();
          await m.page.keyboard.type(syntheticCancelReason());
          await tabTo(m.page, staff.confirmCancel, 10);
          const answered = answeredWhere(m.page, isStaffCancelRequest);
          await m.page.keyboard.press('Enter');
          expect((await answered).status(), 'the keyboard cancel').toBe(200);
          await expect(staff.cancelled, 'announced in a polite status region').toBeVisible();
          await expect(staff.statusChip('CANCELLED')).toHaveText(staffOrdersCopy.status.CANCELLED);
        });

        await test.step('375 px keyboard: the cutoff radio group, arrow keys, Save reachable, Change history', async () => {
          await withCutoff(adm.session, 'READY_FOR_DELIVERY', async () => {
            await a.page.setViewportSize({ width: 375, height: 812 });
            const ui = cutoffUi(a.page);
            await openSettings(a.page);
            await expect(ui.group, 'a fieldset with a legend').toHaveAccessibleName(/\S/);
            await expect(ui.radios).toHaveCount(3);
            await tabTo(a.page, ui.radio('READY_FOR_DELIVERY'));
            expect(await outlineColour(ui.radio('READY_FOR_DELIVERY')), 'amber focus ring on the checked radio').toBe(accent);
            await a.page.keyboard.press('ArrowDown');
            await expect(ui.radio('OUT_FOR_DELIVERY'), 'arrow keys select the next option').toBeChecked();
            await a.page.keyboard.press('ArrowUp');
            await expect(ui.radio('READY_FOR_DELIVERY')).toBeChecked();
            await expect(ui.save, 'back to the saved value').toBeDisabled();
            await a.page.keyboard.press('ArrowUp');
            await expect(ui.radio('CONFIRMED')).toBeChecked();
            await tabTo(a.page, ui.save, 10);
            await expectTargets([ui.save]);
            await a.page.keyboard.press('Enter');
            await expect(ui.saved, 'announced in a polite status region').toBeVisible();
            await tabTo(a.page, ui.historySummary, 20);
            await a.page.keyboard.press('Enter');
            await expect.poll(() => ui.history.evaluate((element) => (element as HTMLDetailsElement).open),
              'Enter opens Change history').toBe(true);
            await expect(ui.historyTable.locator('caption'), 'a captioned table').toHaveCount(1);
            await expectNoOverflow(a.page, 'Store settings with Change history');
          });
        });
      } finally {
        await a.context.close();
        await m.context.close();
        await guest.close();
      }
    });
});
