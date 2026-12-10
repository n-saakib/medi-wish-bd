import type { Locator, Page } from '@playwright/test';
import { holdNext } from './accountRecoverySupport';
import { ApiSession, apiSuperAdmin, changeRole, findUser, readUserRoles } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, signInWithCart, test } from './cartSupport';
import {
  deliveredResponseWhere, expectCustomerOrder, expectGuestView, failedOrder, failedResponseWhere, outcomeCopy,
  outcomeKinds, outcomeUi, outOrder, retryResponseWhere, returnedResponseWhere, staffFailedResponseWhere,
  staffOutcomeUi, trackerUi,
} from './deliveryOutcomeSupport';
import {
  countDispatchCommands, deliveryCopy, deliveryPerson, isDeliveryOrdersRequest, openDispatchDetail, settledGoto,
  userContext,
} from './dispatchSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { accentColour } from './profileSupport';
import { staffOrdersCopy } from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { frontendUrl } from './testApi';

/**
 * Ticket 41 T7 accessibility and layout (E2E-41-21): keyboard-only Delivered, Couldn't deliver, Arrange retry, Record
 * return and Record failed attempt; labelled dialogs with trapped focus; Escape returning focus and sending nothing; the
 * note error announced; outcomes announced; focus on the "My deliveries" heading after each outcome; status as text;
 * 44 px targets; the amber focus ring; no horizontal overflow at 375 px (and the staff pages at 1280 px); the customer
 * and guest trackers as a labelled list with `aria-current`.
 *
 * Written test-first on 2026-12-10. Before the feature it fails at its first positive control: the staff detail has no
 * **Arrange retry** to Tab to.
 */
const widths = [375, 1280] as const;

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

test.describe('E2E-41-21 keyboard, labels and layouts', () => {
  test('E2E-41-21 outcomes work by keyboard with labels, announced results, 44 px targets and no overflow at 375 px',
    { tag: ['@t41', '@t41-T7', '@a11y', '@compat'] }, async ({ page, browser, actors, api, playwright }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Outcome access');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const d2 = await deliveryPerson(api);
      const d3 = await deliveryPerson(api);
      const owner = await apiSuperAdmin(api);
      const d3Id = (await findUser(owner.session, d3.user.username)).id;
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const p = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const q = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const r = await failedOrder(mSession, await plainOrder(api, k, products), d1);
      const s = await failedOrder(mSession, await plainOrder(api, k, products), d1);
      const t = await outOrder(mSession, await plainOrder(api, k, products), d3);
      const gPlaced = await guestReviewOrder(playwright, 'plain', products);
      const g = await outOrder(mSession, gPlaced, d2);
      await changeRole(owner.session, d3Id, 'CUSTOMER', (await readUserRoles(owner.session, d3Id)).rolesVersion);
      const staff = staffOutcomeUi(m.page);
      const staffCommands = countDispatchCommands(m.page, outcomeKinds);
      await m.page.setViewportSize({ width: 375, height: 812 });
      const accent = await accentColour(m.page);
      const dp = await userContext(browser, d1.user);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      try {
        await test.step('375 px keyboard: Arrange retry traps focus, labels the select; Escape returns focus and sends nothing', async () => {
          await openDispatchDetail(m.page, r);
          await tabTo(m.page, staff.arrangeRetry);
          expect(await outlineColour(staff.arrangeRetry), 'amber focus ring on Arrange retry').toBe(accent);
          await m.page.keyboard.press('Enter');
          await expect(staff.retryHeading).toBeVisible();
          await expect.poll(() => focusInside(staff.retryDialog), 'focus moves into the dialog').toBe(true);
          await expect(staff.retryPicker, 'the select is labelled "Delivery person"').toHaveCount(1);
          await expectFocusTrapped(m.page, staff.retryDialog);
          await m.page.keyboard.press('Escape');
          await expect(staff.retryDialog).toBeHidden();
          await expect(staff.arrangeRetry, 'focus returns to Arrange retry').toBeFocused();
          expect(staffCommands.all(), 'Escape sends nothing').toBe(0);
        });

        await test.step('375 px keyboard: Send out again; the outcome is announced; status is text', async () => {
          await m.page.keyboard.press('Enter');
          await expect(staff.retryHeading).toBeVisible();
          await expect(staff.retryPicker.locator('option:checked'), 'the current assignee is preselected')
            .toHaveText(staff.exactText(d1.user.username));
          await tabTo(m.page, staff.sendOut, 10);
          expect(await outlineColour(staff.sendOut), 'amber focus ring on Send out again').toBe(accent);
          const answered = retryResponseWhere(m.page);
          await m.page.keyboard.press('Enter');
          expect((await answered).status(), 'the keyboard retry').toBe(200);
          await expect(staff.retrySent, 'announced in a polite status region').toBeVisible();
          await expect(staff.statusChip('OUT_FOR_DELIVERY')).toHaveText(staffOrdersCopy.status.OUT_FOR_DELIVERY);
        });

        await test.step('375 px keyboard: Record return has no field; Escape sends nothing; the return is announced', async () => {
          await openDispatchDetail(m.page, s);
          await tabTo(m.page, staff.recordReturn);
          expect(await outlineColour(staff.recordReturn), 'amber focus ring on Record return').toBe(accent);
          await m.page.keyboard.press('Enter');
          await expect(staff.returnHeading).toBeVisible();
          await expect(staff.returnFields, 'no note field').toHaveCount(0);
          await expectFocusTrapped(m.page, staff.returnDialog);
          await m.page.keyboard.press('Escape');
          await expect(staff.returnDialog).toBeHidden();
          await expect(staff.recordReturn, 'focus returns to Record return').toBeFocused();
          expect(staffCommands.sent('returned'), 'Escape sends nothing').toBe(0);
          await m.page.keyboard.press('Enter');
          await tabTo(m.page, staff.confirmReturn, 10);
          const answered = returnedResponseWhere(m.page);
          await m.page.keyboard.press('Enter');
          expect((await answered).status(), 'the keyboard return').toBe(200);
          await expect(staff.returnRecorded, 'announced in a polite status region').toBeVisible();
          await expect(staff.statusChip('RETURNED')).toHaveText(staffOrdersCopy.status.RETURNED);
        });

        await test.step('375 px keyboard: Record failed attempt has a labelled note, an announced error and a returning focus', async () => {
          await openDispatchDetail(m.page, t);
          await tabTo(m.page, staff.recordFailed);
          expect(await outlineColour(staff.recordFailed), 'amber focus ring on Record failed attempt').toBe(accent);
          await m.page.keyboard.press('Enter');
          await expect(staff.failedHint).toBeVisible();
          await expect(staff.failedNote, 'the note is labelled').toHaveAccessibleName(/\S/);
          await expectFocusTrapped(m.page, staff.failedDialog);
          await tabTo(m.page, staff.failedSubmit, 10);
          await m.page.keyboard.press('Enter');
          await expect(staff.failedNoteError, 'the error is shown').toBeVisible();
          await expect(staff.failedNote).toHaveAccessibleDescription(outcomeCopy.noteRequired);
          expect(staffCommands.sent('staffFailed'), 'no request while the note is empty').toBe(0);
          await m.page.keyboard.press('Escape');
          await expect(staff.failedDialog).toBeHidden();
          await expect(staff.recordFailed, 'focus returns to Record failed attempt').toBeFocused();
          expect(staffCommands.sent('staffFailed'), 'Escape sends nothing').toBe(0);
          await m.page.keyboard.press('Enter');
          await tabTo(m.page, staff.failedNote, 10);
          await m.page.keyboard.type('Synthetic: recipient not reachable');
          await tabTo(m.page, staff.failedSubmit, 10);
          const answered = staffFailedResponseWhere(m.page);
          await m.page.keyboard.press('Enter');
          expect((await answered).status(), 'the keyboard failed attempt').toBe(200);
          await expect(staff.failedRecorded, 'announced in a polite status region').toBeVisible();
          await expect(staff.statusChip('FAILED_DELIVERY')).toHaveText(staffOrdersCopy.status.FAILED_DELIVERY);
        });

        await test.step('the staff Failed detail with its History note: 44 px targets and no overflow at 375 and 1280 px', async () => {
          for (const width of widths) {
            await m.page.setViewportSize({ width, height: 900 });
            await openDispatchDetail(m.page, t);
            await expect(staff.statusChip('FAILED_DELIVERY')).toBeVisible();
            await staff.open(staff.history);
            await expect(staff.history).toContainText('Synthetic: recipient not reachable');
            await expectTargets([staff.arrangeRetry, staff.recordReturn]);
            await expectNoOverflow(m.page, `the staff Failed detail at ${width} px`);
          }
        });

        const delivery = outcomeUi(dp.page);
        await dp.page.setViewportSize({ width: 375, height: 812 });
        await test.step('375 px /delivery: the To deliver card, the Retry card, 44 px targets, status as text, no overflow', async () => {
          const listed = await delivery.openFromAccount();
          expect(listed.items.map((item) => item.id).sort(), 'D1 lists P, Q and the retried R')
            .toEqual([p.orderId, q.orderId, r.orderId].sort());
          await expect(delivery.retryChip(r.trackingNumber), 'the Retry chip is text').toBeVisible();
          await expect(delivery.cardChip(r.trackingNumber).filter({ hasText: deliveryCopy.status.OUT_FOR_DELIVERY }),
            'the status chip is text').toBeVisible();
          await expect(delivery.previousAttempt(r.trackingNumber)).toBeVisible();
          await expectTargets([delivery.tab('OUT_FOR_DELIVERY'), delivery.tab('READY_FOR_DELIVERY'),
            delivery.deliveredButton(p.trackingNumber), delivery.failedButton(p.trackingNumber),
            delivery.deliveredButton(r.trackingNumber), delivery.failedButton(r.trackingNumber)]);
          await expectNoOverflow(dp.page, '/delivery with the To deliver and Retry cards');
        });

        await test.step('375 px keyboard Delivered: the dialog traps focus; Escape sends nothing; the outcome is announced', async () => {
          await tabTo(dp.page, delivery.deliveredButton(p.trackingNumber));
          expect(await outlineColour(delivery.deliveredButton(p.trackingNumber)), 'amber focus ring on Delivered').toBe(accent);
          await dp.page.keyboard.press('Enter');
          await expect(delivery.deliveredHeading).toBeVisible();
          await expect.poll(() => focusInside(delivery.deliveredDialog), 'focus moves into the dialog').toBe(true);
          await expect(delivery.deliveredFields, 'no cash field').toHaveCount(0);
          await expectFocusTrapped(dp.page, delivery.deliveredDialog);
          await dp.page.keyboard.press('Escape');
          await expect(delivery.deliveredDialog).toBeHidden();
          await expect(delivery.deliveredButton(p.trackingNumber), 'focus returns to Delivered').toBeFocused();
          await dp.page.keyboard.press('Enter');
          await tabTo(dp.page, delivery.confirmDelivered, 10);
          const answered = deliveredResponseWhere(dp.page);
          await dp.page.keyboard.press('Enter');
          expect((await answered).status(), 'the keyboard Delivered').toBe(200);
          await expect(delivery.markedDelivered, 'announced politely').toBeVisible();
          await expect(delivery.heading, 'focus on My deliveries').toBeFocused();
        });

        await test.step('375 px keyboard Couldn\'t deliver: labelled note, announced error, Escape returns focus; then the attempt', async () => {
          await tabTo(dp.page, delivery.failedButton(q.trackingNumber));
          await dp.page.keyboard.press('Enter');
          await expect(delivery.failedHeading).toBeVisible();
          await expect(delivery.note, 'the note is labelled "Short note for the team"').toBeVisible();
          await expectFocusTrapped(dp.page, delivery.failedDialog);
          await tabTo(dp.page, delivery.recordFailed, 10);
          await dp.page.keyboard.press('Enter');
          await expect(delivery.noteError, 'the error is shown').toBeVisible();
          await expect(delivery.note).toHaveAccessibleDescription(outcomeCopy.noteRequired);
          await dp.page.keyboard.press('Escape');
          await expect(delivery.failedDialog).toBeHidden();
          await expect(delivery.failedButton(q.trackingNumber), 'focus returns to Couldn\'t deliver').toBeFocused();
          await dp.page.keyboard.press('Enter');
          await tabTo(dp.page, delivery.note, 10);
          await dp.page.keyboard.type('Synthetic: nobody home');
          await tabTo(dp.page, delivery.recordFailed, 10);
          const answered = failedResponseWhere(dp.page);
          await dp.page.keyboard.press('Enter');
          expect((await answered).status(), 'the keyboard failed attempt').toBe(200);
          await expect(delivery.failedRecorded, 'announced politely').toBeVisible();
          await expect(delivery.heading, 'focus on My deliveries').toBeFocused();
        });

        await test.step('375 px: "Nothing to deliver." has no overflow; a failed list load shows the alert and Try again', async () => {
          const fresh = await deliveryPerson(api);
          const empty = await userContext(browser, fresh.user);
          try {
            await empty.page.setViewportSize({ width: 375, height: 812 });
            const ui = outcomeUi(empty.page);
            await ui.openFromAccount();
            await expect(ui.empty('OUT_FOR_DELIVERY')).toBeVisible();
            await expectNoOverflow(empty.page, 'the empty To deliver tab');
          } finally {
            await empty.context.close();
          }
          await settledGoto(dp.page, '/account');
          const release = await holdNext(dp.page, isDeliveryOrdersRequest);
          const requested = dp.page.waitForRequest((request) => isDeliveryOrdersRequest(new URL(request.url()),
            request.method()));
          await dp.page.getByRole('link', { name: deliveryCopy.accountLink, exact: true }).click();
          await requested;
          release(true);
          await expect(delivery.alert, 'the failure is an alert').toBeVisible();
          await expectTargets([delivery.tryAgain]);
          await expectNoOverflow(dp.page, 'the failure state');
          const listed = await delivery.load(() => delivery.tryAgain.click());
          expect(listed.items.map((item) => item.id), 'only R is left to deliver').toEqual([r.orderId]);
        });

        await test.step('the customer and guest trackers are labelled lists with aria-current, with no overflow at 375 px', async () => {
          await page.setViewportSize({ width: 375, height: 812 });
          await signInWithCart(page, k);
          await expectCustomerOrder(page, p, 'DELIVERED');
          await expect(trackerUi(page).labelled, 'the tracker is a labelled list').toBeVisible();
          await expectNoOverflow(page, 'the Delivered customer Order page');
          await expectCustomerOrder(page, q, 'FAILED_DELIVERY');
          await expect(trackerUi(page).current, 'the current step is announced by aria-current').toHaveCount(1);
          await expectNoOverflow(page, 'the Failed customer Order page');
          const gPage = await guest.newPage();
          await gPage.setViewportSize({ width: 375, height: 812 });
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          await trackOrder(gPage, g.trackingNumber, gPlaced.password);
          await expectGuestView(gPage, 'OUT_FOR_DELIVERY');
          await expect(trackerUi(gPage).labelled).toBeVisible();
          await expectNoOverflow(gPage, 'the guest tracking page');
        });
      } finally {
        await changeRole(owner.session, d3Id, 'DELIVERY_PERSON', (await readUserRoles(owner.session, d3Id)).rolesVersion);
        await guest.close();
        await dp.context.close();
        await m.context.close();
      }
    });
});
