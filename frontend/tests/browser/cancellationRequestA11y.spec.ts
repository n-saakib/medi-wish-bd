import type { Locator, Page } from '@playwright/test';
import { recordPage } from './accountRecoverySupport';
import { apiStaff } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, signInWithCart, test } from './cartSupport';
import { openCustomerOrder } from './cancellationSupport';
import {
  cancelRequestResponseWhere, coordinationNoteResponseWhere, countNoteCalls, countRequestCalls, expectRequestLine, notedOrder,
  requestCardUi, requestCopy, requestedOrder, requestUi, syntheticCoordinationNote, syntheticRequestNote,
} from './cancellationRequestSupport';
import { isReturnedRequest, outOrder, returnedResponseWhere } from './deliveryOutcomeSupport';
import { deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts, type FixtureOrder } from './manualReviewSupport';
import { accentColour } from './profileSupport';
import {
  expectStaffDetailResponse, orderVersion, staffDetailResponseWhere, staffOrderRoutes, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 43 T7 accessibility and layout (E2E-43-21): the request, the coordination note and **Record return** by
 * keyboard only (dialogs that trap focus; Escape and **Back** returning focus to the opener and sending nothing; the
 * "Who asked?" radio group reachable by keys; labelled notes; a note error that appears only after Tab leaves the note and
 * is linked by its description; notices in polite live regions); the chip, the warning and the information line conveyed
 * by text; 44 px targets; the amber focus ring; no horizontal overflow at 375 px (the staff dialog and detail with the
 * card and notes, the DeliveryPerson card with its chip and warning, the customer and guest views with the information
 * line) and at 1280 px (the staff detail with the card and notes).
 *
 * Written test-first on 2026-12-14. Before the feature it fails at its first positive control: the staff detail has no
 * **Record cancellation request** to Tab to.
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

function escaped(text: string): RegExp {
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
}

/** The pressable area of a radio: its label when it has one, else the radio itself. */
function radioTarget(radio: Locator): Locator {
  return radio.locator('xpath=(ancestor::label[1] | self::*)[1]');
}

type OpenRequest = { reason: 'CUSTOMER_REQUEST' | 'STORE_CAUSED'; note: string; notes: string[] };

/** Opens (or reloads) the staff detail of `order` once the network is idle, its answer checked, the request included. */
async function openDetail(page: Page, order: FixtureOrder, request?: OpenRequest): Promise<void> {
  await page.waitForLoadState('networkidle');
  const answered = staffDetailResponseWhere(page);
  await page.goto(staffOrderRoutes.detailPage(order.orderId));
  await expectStaffDetailResponse(await answered, storedOrderOf(order.trackingNumber),
    { id: order.orderId, version: orderVersion(order.trackingNumber), ...(request ? { cancellationRequest: request } : {}) });
}

test.describe('E2E-43-21 keyboard, labels and layouts', () => {
  test('E2E-43-21 the request, the note and the return work by keyboard with labels, announced results, 44 px targets and no overflow',
    { tag: ['@t43', '@t43-T7', '@a11y', '@compat'] }, async ({ page, browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Cancel access');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const dialogOrder = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const p = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const cardOrder = await notedOrder(mod.session,
        await requestedOrder(mod.session, await outOrder(mod.session, await plainOrder(api, k, products), d1)));
      const gOut = await guestReviewOrder(playwright, 'plain', products);
      const g = { ...gOut, ...(await requestedOrder(mod.session, await outOrder(mod.session, gOut, d1))) };
      await page.setViewportSize({ width: 375, height: 812 });
      let accent = '';
      const guest = await browser.newContext({ baseURL: frontendUrl, viewport: { width: 375, height: 812 } });
      const m = await staffContext(browser, 'moderator');
      const dp = await userContext(browser, d1.user);
      try {
        const ui = requestUi(m.page);
        const calls = recordPage(m.page);
        const returnCalls = () => calls.calls.filter((call) => isReturnedRequest(new URL(`${call.path}${call.query}`, apiUrl),
          call.method)).length;
        const requestNote = syntheticRequestNote();
        const coordinationNote = syntheticCoordinationNote();

        await test.step('375 px: the request dialog has no overflow, a labelled radio group and note, and 44 px targets', async () => {
          await m.page.setViewportSize({ width: 375, height: 812 });
          accent = await accentColour(m.page);
          expect(accent, 'the accent colour is read from the site').not.toBe('rgb(0, 0, 0)');
          await openDetail(m.page, dialogOrder);
          await ui.recordRequest.click();
          await expect(ui.requestHeading).toBeVisible();
          await expect(ui.reasonGroup, 'the radio group is named by its legend').toBeVisible();
          await expect(ui.reasons, 'two reasons, no default').toHaveCount(2);
          await expect(ui.reason('CUSTOMER_REQUEST')).not.toBeChecked();
          await expect(ui.reason('STORE_CAUSED')).not.toBeChecked();
          await expect(ui.note, 'the note is labelled').toHaveAccessibleName(/\S/);
          await expectTargets([radioTarget(ui.reason('CUSTOMER_REQUEST')), radioTarget(ui.reason('STORE_CAUSED')), ui.note, ui.save,
            ui.back]);
          await expectNoOverflow(m.page, 'the request dialog at 375 px');
          await ui.back.click();
          await expect(ui.requestDialog).toBeHidden();
          expect(countRequestCalls(calls), 'Back sends nothing').toBe(0);
        });

        await test.step('375 px: the staff detail with the card and a note has no overflow; the status and the open hint are text', async () => {
          await openDetail(m.page, cardOrder, { reason: cardOrder.reason, note: cardOrder.note, notes: cardOrder.notes });
          await expect(ui.cardHeading).toBeVisible();
          await expect(ui.statusChip('OUT_FOR_DELIVERY'), 'the status is text').toBeVisible();
          await expect(ui.openHint, 'the open state is text').toBeVisible();
          await expect(ui.notes, 'the note is listed').toHaveCount(1);
          await expectTargets([ui.addNote, ui.recordReturn]);
          await expectNoOverflow(m.page, 'the staff detail with the card and notes at 375 px');
        });

        await test.step('1280 px keyboard: Record cancellation request opens a labelled, trapped dialog; Escape and Back return focus and send nothing', async () => {
          await m.page.setViewportSize({ width: 1280, height: 900 });
          await openDetail(m.page, p);
          await expectNoOverflow(m.page, 'the staff detail');
          await tabTo(m.page, ui.recordRequest);
          expect(await outlineColour(ui.recordRequest), 'amber focus ring on Record cancellation request').toBe(accent);
          await expectTargets([ui.recordRequest]);
          await m.page.keyboard.press('Enter');
          await expect(ui.requestHeading).toBeVisible();
          await expect(ui.requestDialog, 'the dialog is labelled by its title').toHaveAccessibleName(/\S/);
          await expect(ui.reasonGroup, 'the legend names the group').toHaveAccessibleName(escaped(requestCopy.reasonLegend));
          await expect(ui.note, 'the note is labelled').toHaveAccessibleName(/\S/);
          await expectTargets([ui.save, ui.back, ui.note]);
          await expectFocusTrapped(m.page, ui.requestDialog);
          await tabTo(m.page, ui.reason('CUSTOMER_REQUEST'), 12);
          await m.page.keyboard.press('Space');
          await expect(ui.reason('CUSTOMER_REQUEST'), 'Space picks the focused reason').toBeChecked();
          await m.page.keyboard.press('ArrowDown');
          await expect(ui.reason('STORE_CAUSED'), 'the arrow key moves the choice').toBeChecked();
          await m.page.keyboard.press('ArrowUp');
          await expect(ui.reason('CUSTOMER_REQUEST')).toBeChecked();
          await m.page.keyboard.press('Escape');
          await expect(ui.requestDialog).toBeHidden();
          await expect(ui.recordRequest, 'Escape returns focus to Record cancellation request').toBeFocused();
          expect(countRequestCalls(calls), 'Escape sends nothing').toBe(0);
          await m.page.keyboard.press('Enter');
          await expect(ui.requestHeading).toBeVisible();
          await expect(ui.reason('CUSTOMER_REQUEST'), 'a reopened dialog starts empty').not.toBeChecked();
          await tabTo(m.page, ui.back, 12);
          await m.page.keyboard.press('Enter');
          await expect(ui.requestDialog).toBeHidden();
          await expect(ui.recordRequest, 'Back returns focus to Record cancellation request').toBeFocused();
          expect(countRequestCalls(calls), 'Back sends nothing').toBe(0);
        });

        await test.step('keyboard: the note error shows after Tab leaves the note and is linked; a valid request saves by Enter and is announced', async () => {
          await m.page.keyboard.press('Enter');
          await expect(ui.requestHeading).toBeVisible();
          await tabTo(m.page, ui.reason('CUSTOMER_REQUEST'), 12);
          await m.page.keyboard.press('Space');
          await ui.note.focus();
          await expect(ui.noteProblem('required'), 'no error before the note is left').toHaveCount(0);
          await m.page.keyboard.press('Tab');
          await expect(ui.noteProblem('required'), 'the error shows after Tab leaves the note').toBeVisible();
          await expect(ui.note).toHaveAttribute('aria-invalid', 'true');
          await expect(ui.note, 'the error is linked').toHaveAccessibleDescription(escaped(requestCopy.noteProblem('required')));
          await expect(ui.save, 'Save request is disabled').toBeDisabled();
          expect(countRequestCalls(calls), 'a refused form sends nothing').toBe(0);
          await typeInto(m.page, ui.note, requestNote);
          await expect(ui.noteProblem('required'), 'the error clears once the note is valid').toHaveCount(0);
          await expect(ui.counter(requestNote.length), 'the counter is text').toBeVisible();
          await tabTo(m.page, ui.save, 12);
          await expectTargets([ui.save]);
          const answered = cancelRequestResponseWhere(m.page);
          await m.page.keyboard.press('Enter');
          await expectStaffDetailResponse(await answered, storedOrderOf(p.trackingNumber), { id: p.orderId,
            version: orderVersion(p.trackingNumber), cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [] } });
          await expect(ui.recorded, 'announced in a polite status region').toBeVisible();
          await expect(ui.cardHeading).toBeVisible();
          await expect(ui.statusChip('OUT_FOR_DELIVERY'), 'the status stays Out for delivery, as text').toBeVisible();
          expect(countRequestCalls(calls), 'one request command').toBe(1);
        });

        await test.step('keyboard: Add coordination note traps focus; Escape and Back send nothing; the error is linked; Save by Enter is announced', async () => {
          await tabTo(m.page, ui.addNote);
          expect(await outlineColour(ui.addNote), 'amber focus ring on Add coordination note').toBe(accent);
          await expectTargets([ui.addNote]);
          await m.page.keyboard.press('Enter');
          await expect(ui.noteHeading).toBeVisible();
          await expect(ui.noteDialog, 'the dialog is labelled by its title').toHaveAccessibleName(/\S/);
          await expect(ui.coordinationNote, 'the note is labelled').toHaveAccessibleName(/\S/);
          await expectFocusTrapped(m.page, ui.noteDialog);
          await m.page.keyboard.press('Escape');
          await expect(ui.noteDialog).toBeHidden();
          await expect(ui.addNote, 'Escape returns focus to Add coordination note').toBeFocused();
          expect(countNoteCalls(calls), 'Escape sends nothing').toBe(0);
          await m.page.keyboard.press('Enter');
          await expect(ui.noteHeading).toBeVisible();
          await tabTo(m.page, ui.noteBack, 12);
          await m.page.keyboard.press('Enter');
          await expect(ui.noteDialog).toBeHidden();
          await expect(ui.addNote, 'Back returns focus to Add coordination note').toBeFocused();
          expect(countNoteCalls(calls), 'Back sends nothing').toBe(0);
          await m.page.keyboard.press('Enter');
          await expect(ui.noteHeading).toBeVisible();
          await ui.coordinationNote.focus();
          await expect(ui.coordinationProblem('required'), 'no error before the note is left').toHaveCount(0);
          await m.page.keyboard.press('Tab');
          await expect(ui.coordinationProblem('required'), 'the error shows after Tab leaves the note').toBeVisible();
          await expect(ui.coordinationNote, 'the error is linked')
            .toHaveAccessibleDescription(escaped(requestCopy.noteProblem('required')));
          await expect(ui.saveNote, 'Save note is disabled').toBeDisabled();
          await typeInto(m.page, ui.coordinationNote, coordinationNote);
          await tabTo(m.page, ui.saveNote, 12);
          await expectTargets([ui.saveNote]);
          const answered = coordinationNoteResponseWhere(m.page);
          await m.page.keyboard.press('Enter');
          await expectStaffDetailResponse(await answered, storedOrderOf(p.trackingNumber), { id: p.orderId,
            version: orderVersion(p.trackingNumber),
            cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordinationNote] } });
          await expect(ui.noteAdded, 'announced in a polite status region').toBeVisible();
          await expect(ui.notes, 'the note is listed').toHaveCount(1);
          expect(countNoteCalls(calls), 'one note command').toBe(1);
        });

        await test.step('keyboard: Record return traps focus; Escape and Back send nothing; Enter records it and the outcome is announced', async () => {
          await tabTo(m.page, ui.recordReturn);
          expect(await outlineColour(ui.recordReturn), 'amber focus ring on Record return').toBe(accent);
          await expectTargets([ui.recordReturn]);
          await m.page.keyboard.press('Enter');
          await expect(ui.returnHeading).toBeVisible();
          await expect(ui.returnDialog, 'the dialog is labelled by its title').toHaveAccessibleName(/\S/);
          await expectFocusTrapped(m.page, ui.returnDialog);
          await m.page.keyboard.press('Escape');
          await expect(ui.returnDialog).toBeHidden();
          await expect(ui.recordReturn, 'Escape returns focus to Record return').toBeFocused();
          expect(returnCalls(), 'Escape sends nothing').toBe(0);
          await m.page.keyboard.press('Enter');
          await expect(ui.returnHeading).toBeVisible();
          await tabTo(m.page, ui.returnBack, 12);
          await m.page.keyboard.press('Enter');
          await expect(ui.returnDialog).toBeHidden();
          await expect(ui.recordReturn, 'Back returns focus to Record return').toBeFocused();
          expect(returnCalls(), 'Back sends nothing').toBe(0);
          await m.page.keyboard.press('Enter');
          await expect(ui.returnHeading).toBeVisible();
          await tabTo(m.page, ui.confirmReturn, 12);
          await expectTargets([ui.confirmReturn]);
          const answered = returnedResponseWhere(m.page);
          await m.page.keyboard.press('Enter');
          await expectStaffDetailResponse(await answered, storedOrderOf(p.trackingNumber), { id: p.orderId,
            version: orderVersion(p.trackingNumber),
            cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordinationNote] } });
          await expect(ui.returnRecorded, 'announced in a polite status region').toBeVisible();
          await expect(ui.statusChip('RETURNED'), 'Returned, as text').toBeVisible();
          await expect(ui.outcomeLine('RETURNED'), 'the outcome line, as text').toBeVisible();
          expect(returnCalls(), 'one return command').toBe(1);
        });

        await test.step('1280 px: the staff detail with the card and a note has no overflow', async () => {
          await openDetail(m.page, cardOrder, { reason: cardOrder.reason, note: cardOrder.note, notes: cardOrder.notes });
          await expect(ui.cardHeading).toBeVisible();
          await expect(ui.notes).toHaveCount(1);
          await ui.open(ui.history);
          await expectNoOverflow(m.page, 'the staff detail with the card, notes and History');
        });

        await test.step('375 px: the DeliveryPerson card shows the chip and the warning as text, 44 px targets and no overflow', async () => {
          await dp.page.setViewportSize({ width: 375, height: 812 });
          const delivery = requestCardUi(dp.page);
          await delivery.open();
          await expect(delivery.requestChip(cardOrder.trackingNumber), 'the chip is text').toBeVisible();
          await expect(delivery.warning(cardOrder.trackingNumber), 'the warning is text').toBeVisible();
          await expect(delivery.outChip(cardOrder.trackingNumber)).toHaveCount(0);
          await delivery.expectDeliveredStyle(cardOrder.trackingNumber, true);
          await expectTargets([delivery.deliveredButton(cardOrder.trackingNumber), delivery.failedButton(cardOrder.trackingNumber)]);
          await tabTo(dp.page, delivery.deliveredButton(cardOrder.trackingNumber));
          expect(await outlineColour(delivery.deliveredButton(cardOrder.trackingNumber)), 'amber focus ring on Delivered').toBe(accent);
          await expectNoOverflow(dp.page, 'the DeliveryPerson card with the chip and warning');
        });

        await test.step('375 px: the customer Order and the guest view show the information line as text and have no overflow', async () => {
          await signInWithCart(page, k);
          await openCustomerOrder(page, cardOrder, 'REQUESTED');
          await expectRequestLine(page, true);
          await expectNoOverflow(page, 'the customer Order with the information line');
          const gPage = await guest.newPage();
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          await trackOrder(gPage, g.trackingNumber, g.password);
          await expectRequestLine(gPage, true);
          await expectNoOverflow(gPage, 'the guest view with the information line');
        });
      } finally {
        await dp.context.close();
        await m.context.close();
        await guest.close();
      }
    });
});
