import type { Locator, Page } from '@playwright/test';
import { recordPage } from './accountRecoverySupport';
import { apiStaff } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, signInWithCart, test } from './cartSupport';
import { openCustomerOrder } from './cancellationSupport';
import { answeredWhere, openDispatchDetail, settledGoto } from './dispatchSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { accentColour } from './profileSupport';
import {
  accountRevisionOrder, contentsUi, countRevisionCalls, expectedRevisedTotals, expectRevisedCustomerView, guestRevisionOrder,
  isRevisionRequest, reviseCopy, reviseUi, revisedOrder, revisedLinesUi, seedRevisionProducts, syntheticAgreementNote,
} from './revisionSupport';
import { expectStaffDetailResponse, orderVersion, storedOrderOf } from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { frontendUrl } from './testApi';

/**
 * Ticket 39 T7 accessibility and layout (E2E-39-21): the revision by keyboard only (a dialog that traps focus, one
 * labelled numeric text input per line, a labelled note, linked errors, the new total in a polite live region, the outcome
 * announced, Escape and the close buttons returning focus to **Reduce or remove** and sending nothing); the Current and
 * Original tabs with arrow keys; removed lines conveyed by text and a strike, not colour; 44 px targets; the amber focus
 * ring; no horizontal overflow at 375 px (customer Order with a removed line, guest view, staff dialog) and at 1280 px
 * (staff detail with the Original tab and History).
 *
 * Written test-first on 2026-12-13. Before the feature it fails at its first positive control: the staff detail has
 * no **Reduce or remove** to Tab to.
 */
function outlineColour(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).outlineColor);
}

function focusInside(dialog: Locator): Promise<boolean> {
  return dialog.evaluate((element) => element.contains(document.activeElement));
}

async function expectFocusTrapped(page: Page, dialog: Locator, presses = 8): Promise<void> {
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

/** Replaces the value of the focused input with `value` by keyboard. */
async function typeInto(page: Page, control: Locator, value: string): Promise<void> {
  await control.focus();
  await page.keyboard.press('Control+A');
  await page.keyboard.type(value);
}

/** Whether `locator` or any element inside it is struck through. */
function isStruck(locator: Locator): Promise<boolean> {
  return locator.first().evaluate((element) => [element, ...element.querySelectorAll('*')]
    .some((node) => getComputedStyle(node).textDecorationLine.includes('line-through')));
}

test.describe('E2E-39-21 keyboard, labels and layouts', () => {
  test('E2E-39-21 the revision works by keyboard with labels, announced results, 44 px targets and no overflow',
    { tag: ['@t39', '@t39-T7', '@a11y', '@compat'] }, async ({ page, browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedRevisionProducts(admin, 'Revise access');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const p = await accountRevisionOrder(api, k, 'threePack', products);
      const dialogOrder = await accountRevisionOrder(api, k, 'threePack', products);
      const g = await guestRevisionOrder(playwright, 'twoPackOnePlain', products);
      await page.setViewportSize({ width: 375, height: 812 });
      let accent = '';
      const guest = await browser.newContext({ baseURL: frontendUrl, viewport: { width: 375, height: 812 } });
      const m = await staffContext(browser, 'moderator');
      try {
        const ui = reviseUi(m.page);
        const calls = recordPage(m.page);

        await test.step('375 px: the staff dialog has no overflow, labelled inputs and 44 px targets', async () => {
          await m.page.setViewportSize({ width: 375, height: 812 });
          accent = await accentColour(m.page);
          expect(accent, 'the accent colour is read from the site').not.toBe('rgb(0, 0, 0)');
          await openDispatchDetail(m.page, dialogOrder);
          await ui.reduceAction.click();
          await expect(ui.reviseHeading).toBeVisible();
          await expect(ui.input(products.pack.name), 'a labelled numeric text input per line').toBeVisible();
          await expect(ui.input(products.plain.name)).toBeVisible();
          await expectTargets([ui.keep, ui.close, ui.input(products.pack.name), ui.input(products.plain.name)]);
          await expectNoOverflow(m.page, 'the staff dialog at 375 px');
          await ui.keep.click();
          await expect(ui.reviseDialog).toBeHidden();
        });

        await test.step('1280 px keyboard: Reduce or remove opens a labelled, trapped dialog; Escape and the X button return focus and send nothing', async () => {
          await m.page.setViewportSize({ width: 1280, height: 900 });
          await openDispatchDetail(m.page, p);
          await expectNoOverflow(m.page, 'the staff detail');
          await tabTo(m.page, ui.reduceAction);
          expect(await outlineColour(ui.reduceAction), 'amber focus ring on Reduce or remove').toBe(accent);
          await expectTargets([ui.reduceAction]);
          await m.page.keyboard.press('Enter');
          await expect(ui.reviseHeading).toBeVisible();
          await expect(ui.reviseDialog, 'the dialog is labelled by its title').toHaveAccessibleName(/\S/);
          await expect(ui.note, 'the agreement note is labelled').toHaveAccessibleName(/\S/);
          await expect(ui.inputs, 'one labelled input per line').toHaveCount(2);
          await expectTargets([ui.keep, ui.close, ui.inputs.first(), ui.inputs.nth(1)]);
          await expectFocusTrapped(m.page, ui.reviseDialog);
          await m.page.keyboard.press('Escape');
          await expect(ui.reviseDialog).toBeHidden();
          await expect(ui.reduceAction, 'Escape returns focus to Reduce or remove').toBeFocused();
          expect(countRevisionCalls(calls), 'Escape sends nothing').toBe(0);
          await m.page.keyboard.press('Enter');
          await expect(ui.reviseHeading).toBeVisible();
          await tabTo(m.page, ui.close, 12);
          await m.page.keyboard.press('Enter');
          await expect(ui.reviseDialog).toBeHidden();
          await expect(ui.reduceAction, 'the X button returns focus to Reduce or remove').toBeFocused();
          expect(countRevisionCalls(calls), 'the X button sends nothing').toBe(0);
        });

        await test.step('keyboard: a bad quantity is announced through its description; a good one updates the polite total; Save by Enter', async () => {
          await m.page.keyboard.press('Enter');
          await expect(ui.reviseHeading).toBeVisible();
          const pack = ui.input(products.pack.name);
          await typeInto(m.page, pack, '4');
          await expect(pack).toHaveAttribute('aria-invalid', 'true');
          await expect(pack, 'the error is linked')
            .toHaveAccessibleDescription(new RegExp(reviseCopy.quantityInvalid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
          await expect(ui.anySave).toBeDisabled();
          await typeInto(m.page, pack, '2');
          const figures = expectedRevisedTotals(storedOrderOf(p.trackingNumber), [2, 1]);
          await expect(ui.newTotal(figures.total, figures.originalTotal), 'the new total is in a polite live region').toBeVisible();
          await ui.note.focus();
          await m.page.keyboard.type(syntheticAgreementNote());
          await tabTo(m.page, ui.save(2), 12);
          await expectTargets([ui.save(2)]);
          const answered = answeredWhere(m.page, isRevisionRequest);
          await m.page.keyboard.press('Enter');
          await expectStaffDetailResponse(await answered, storedOrderOf(p.trackingNumber),
            { id: p.orderId, version: orderVersion(p.trackingNumber), revised: { revisions: 1, quantities: [2, 1] } });
          await expect(ui.revised, 'announced in a polite status region').toBeVisible();
        });

        await test.step('1280 px: a removed line by text and strike; the tabs by arrow keys; no overflow with the Original tab and History', async () => {
          await revisedOrder(mod.session, p, { 2: 0 }, { from: { revisions: 1, quantities: [2, 1] } });
          await openDispatchDetail(m.page, p, { revised: { revisions: 2, quantities: [2, 0] } });
          const contents = contentsUi(m.page);
          await expect(contents.tablist).toBeVisible();
          await expect(contents.removedChip(products.plain.name), 'removed by text').toBeVisible();
          await expect(contents.changeText(products.plain.name, 1, 0)).toBeVisible();
          expect(await isStruck(contents.row(products.plain.name)), 'and by a strike, not colour alone').toBe(true);
          await expect(ui.statusChip('PLACED'), 'status as text').toBeVisible();
          await expectTargets([contents.currentTab(3), contents.originalTab]);
          await tabTo(m.page, contents.currentTab(3));
          expect(await outlineColour(contents.currentTab(3)), 'amber focus ring on the tab').toBe(accent);
          await m.page.keyboard.press('ArrowRight');
          await expect(contents.originalTab, 'ArrowRight selects Original').toHaveAttribute('aria-selected', 'true');
          await expect(contents.originalTab).toBeFocused();
          await m.page.keyboard.press('ArrowLeft');
          await expect(contents.currentTab(3), 'ArrowLeft selects Current').toHaveAttribute('aria-selected', 'true');
          await m.page.keyboard.press('ArrowRight');
          await ui.open(ui.history);
          await expectNoOverflow(m.page, 'the staff detail with the Original tab and History');
        });

        await test.step('375 px: the customer Order with a removed line and the guest view have no overflow', async () => {
          await signInWithCart(page, k);
          await openCustomerOrder(page, p, 'SELF_SERVICE', { quantities: [2, 0] });
          await expect(revisedLinesUi(page).removedLines).toHaveCount(1);
          await expectRevisedCustomerView(page, { names: [products.pack.name, products.plain.name], originals: [3, 1],
            quantities: [2, 0], figures: expectedRevisedTotals(storedOrderOf(p.trackingNumber), [2, 0]) });
          await expectNoOverflow(page, 'the customer Order with a removed line');
          await revisedOrder(mod.session, g, { 2: 0 });
          const gPage = await guest.newPage();
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          await trackOrder(gPage, g.trackingNumber, g.password);
          await expect(revisedLinesUi(gPage).removedLines).toHaveCount(1);
          await expectNoOverflow(gPage, 'the guest view with a removed line');
        });
      } finally {
        await m.context.close();
        await guest.close();
      }
    });
});
