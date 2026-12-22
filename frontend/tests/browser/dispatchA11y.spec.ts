import type { Locator, Page } from '@playwright/test';
import { holdNext } from './accountRecoverySupport';
import { ApiSession } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, signInWithCart, test } from './cartSupport';
import {
  assignmentResponseWhere, confirmOrder, countDispatchCommands, deliveryCopy, deliveryPerson, deliveryUi, dispatchUi,
  isDeliveryOrdersRequest, openDispatchDetail, pickupResponseWhere, readyOrder, readyResponseWhere, settledGoto,
  userContext,
} from './dispatchSupport';
import { guestTrackingRoutes, trackingUi, trackOrder } from './guestTrackingSupport';
import { flaggedOrder, guestReviewOrder, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { detailUi, orderHistoryCopy, orderHistoryRoutes } from './orderHistorySupport';
import { accentColour } from './profileSupport';
import { staffOrdersCopy } from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { frontendUrl } from './testApi';

/**
 * Ticket 40 T7 accessibility and layout (E2E-40-21): keyboard-only Mark ready, Change delivery person and pickup;
 * labelled selects, trapped dialog focus, Escape returning focus and sending nothing; outcomes announced; status as
 * text; 44 px targets; the amber focus ring; no horizontal overflow at 375 px (and the staff card at 1280 px); focus on
 * the "My deliveries" heading after each pickup outcome; the customer and guest Order pages with the new status text.
 *
 * Written test-first on 2026-12-09. Before the feature it fails at its first positive control: the staff detail has no
 * **Mark ready for delivery** to Tab to.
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

test.describe('E2E-40-21 keyboard, labels and layouts', () => {
  test('E2E-40-21 dispatch works by keyboard with labels, announced outcomes, 44 px targets and no overflow at 375 px',
    { tag: ['@t40', '@t40-T7', '@a11y', '@compat'] }, async ({ page, browser, actors, api, playwright }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dispatch access');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const d2 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const p = await plainOrder(api, k, products);
      await confirmOrder(mSession, p);
      const q = await readyOrder(mSession, await plainOrder(api, k, products), d1);
      const f = await readyOrder(mSession, await flaggedOrder(api, k, products), d1);
      const g = await guestReviewOrder(playwright, 'plain', products);
      await readyOrder(mSession, g, d2);
      const staff = dispatchUi(m.page);
      const staffCommands = countDispatchCommands(m.page);
      await m.page.setViewportSize({ width: 375, height: 812 });
      const accent = await accentColour(m.page);
      const dp = await userContext(browser, d1.user);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      try {
        await test.step('375 px keyboard: Mark ready traps focus, labels the select; Escape returns focus and sends nothing', async () => {
          await openDispatchDetail(m.page, p);
          await tabTo(m.page, staff.markReady);
          expect(await outlineColour(staff.markReady), 'amber focus ring on Mark ready for delivery').toBe(accent);
          await m.page.keyboard.press('Enter');
          await expect(staff.readyHeading).toBeVisible();
          await expect.poll(() => focusInside(staff.readyDialog), 'focus moves into the dialog').toBe(true);
          await expect(staff.readyPicker, 'the select is labelled "Delivery person"').toHaveCount(1);
          await expectFocusTrapped(m.page, staff.readyDialog);
          await m.page.keyboard.press('Escape');
          await expect(staff.readyDialog).toBeHidden();
          await expect(staff.markReady, 'focus returns to Mark ready for delivery').toBeFocused();
          expect(staffCommands.all(), 'Escape sends nothing').toBe(0);
        });

        await test.step('375 px keyboard: choose D1 and Mark ready; the outcome is announced; status is text', async () => {
          await m.page.keyboard.press('Enter');
          await expect(staff.readyHeading).toBeVisible();
          await tabTo(m.page, staff.readyPicker, 10);
          await staff.readyPicker.selectOption({ label: d1.user.username });
          await tabTo(m.page, staff.dialogMarkReady, 10);
          expect(await outlineColour(staff.dialogMarkReady), 'amber focus ring on the dialog\'s Mark ready').toBe(accent);
          const answered = readyResponseWhere(m.page);
          await m.page.keyboard.press('Enter');
          expect((await answered).status(), 'the keyboard Mark ready').toBe(200);
          await expect(staff.readyNotice, 'announced in a polite status region').toBeVisible();
          await expect(staff.statusChip('READY_FOR_DELIVERY')).toHaveText(staffOrdersCopy.status.READY_FOR_DELIVERY);
        });

        await test.step('375 px keyboard: Change delivery person to D2; Escape first sends nothing', async () => {
          await tabTo(m.page, staff.change);
          await m.page.keyboard.press('Enter');
          await expect(staff.changeDialog).toBeVisible();
          await expect(staff.changePicker, 'the select is labelled').toHaveCount(1);
          await expectFocusTrapped(m.page, staff.changeDialog);
          await m.page.keyboard.press('Escape');
          await expect(staff.changeDialog).toBeHidden();
          await expect(staff.change, 'focus returns to Change delivery person').toBeFocused();
          expect(staffCommands.sent('assignment'), 'Escape sends nothing').toBe(0);
          await m.page.keyboard.press('Enter');
          await tabTo(m.page, staff.changePicker, 10);
          await staff.changePicker.selectOption({ label: d2.user.username });
          await tabTo(m.page, staff.changeSubmit, 10);
          const answered = assignmentResponseWhere(m.page);
          await m.page.keyboard.press('Enter');
          expect((await answered).status(), 'the keyboard change').toBe(200);
          await expect(staff.changedNotice).toBeVisible();
          await expect(staff.assignee(d2.user.username)).toBeVisible();
        });

        await test.step('the staff Delivery person card: 44 px targets and no overflow at 375 and 1280 px', async () => {
          for (const width of widths) {
            await m.page.setViewportSize({ width, height: 900 });
            await openDispatchDetail(m.page, q);
            await expect(staff.card).toBeVisible();
            await expectTargets([staff.change]);
            await expectNoOverflow(m.page, `the staff detail at ${width} px`);
          }
        });

        const delivery = deliveryUi(dp.page);
        await dp.page.setViewportSize({ width: 375, height: 812 });
        await test.step('375 px /delivery: tabs, cards, the not-ready card, 44 px targets, no overflow', async () => {
          await delivery.openFromAccount();
          await expect(delivery.tab('OUT_FOR_DELIVERY'), 'To deliver is the default tab').toHaveAttribute('aria-pressed', 'true');
          await delivery.selectTab('READY_FOR_DELIVERY');
          await expect(delivery.tab('READY_FOR_DELIVERY')).toHaveAttribute('aria-pressed', 'true');
          await expect(delivery.notReady(f.trackingNumber), 'the not-ready card').toBeVisible();
          await expect(delivery.cardChip(q.trackingNumber), 'status as text')
            .toHaveText(deliveryCopy.status.READY_FOR_DELIVERY);
          await expectTargets([delivery.tab('READY_FOR_DELIVERY'), delivery.tab('OUT_FOR_DELIVERY'),
            delivery.pickedUp(q.trackingNumber), delivery.telLink(q.trackingNumber),
            delivery.productsSummary(q.trackingNumber)]);
          await expectNoOverflow(dp.page, '/delivery with the not-ready card');
          // Only the username gives way in the narrow header; whatever its length, the language button keeps its padding.
          const beside = await dp.page.locator('header.delivery-top button:has(span[lang])').evaluate((button) => {
            const [box, text] = [button.getBoundingClientRect(), button.querySelector('span')!.getBoundingClientRect()];
            const style = getComputedStyle(button);
            return Math.min(text.left - box.left - parseFloat(style.paddingLeft), box.right - text.right - parseFloat(style.paddingRight));
          });
          expect(beside, 'the language button is not squeezed below its text and padding').toBeGreaterThanOrEqual(-1.5);
        });

        await test.step('375 px keyboard pickup: the card disclosure, the dialog, Escape, then Picked up; focus on the heading', async () => {
          await tabTo(dp.page, delivery.productsSummary(q.trackingNumber));
          await dp.page.keyboard.press('Enter');
          await expect(delivery.products(q.trackingNumber)).toHaveAttribute('open', '');
          await tabTo(dp.page, delivery.pickedUp(q.trackingNumber));
          expect(await outlineColour(delivery.pickedUp(q.trackingNumber)), 'amber focus ring on Picked up').toBe(accent);
          await dp.page.keyboard.press('Enter');
          await expect(delivery.dialogHeading).toBeVisible();
          await expectFocusTrapped(dp.page, delivery.dialog);
          await dp.page.keyboard.press('Escape');
          await expect(delivery.dialog).toBeHidden();
          await expect(delivery.pickedUp(q.trackingNumber), 'focus returns to Picked up').toBeFocused();
          await dp.page.keyboard.press('Enter');
          await tabTo(dp.page, delivery.dialogPickedUp, 10);
          const answered = pickupResponseWhere(dp.page);
          await dp.page.keyboard.press('Enter');
          expect((await answered).status(), 'the keyboard pickup').toBe(200);
          await expect(delivery.done, 'announced politely').toBeVisible();
          await expect(delivery.heading, 'focus on My deliveries').toBeFocused();
        });

        await test.step('375 px: "Nothing to deliver." / "Nothing to pick up." have no overflow', async () => {
          const fresh = await deliveryPerson(api);
          const empty = await userContext(browser, fresh.user);
          try {
            await empty.page.setViewportSize({ width: 375, height: 812 });
            const ui = deliveryUi(empty.page);
            await ui.openFromAccount();
            await expect(ui.empty('OUT_FOR_DELIVERY')).toBeVisible();
            await expectNoOverflow(empty.page, 'the empty To deliver tab');
            await ui.selectTab('READY_FOR_DELIVERY');
            await expect(ui.empty('READY_FOR_DELIVERY')).toBeVisible();
            await expectNoOverflow(empty.page, 'the empty Ready tab');
          } finally {
            await empty.context.close();
          }
        });

        await test.step('375 px: a failed list load shows the alert and Try again, which reloads only the list', async () => {
          await settledGoto(dp.page, '/account');
          const release = await holdNext(dp.page, isDeliveryOrdersRequest);
          const requested = dp.page.waitForRequest((request) => isDeliveryOrdersRequest(new URL(request.url()),
            request.method()));
          await dp.page.getByRole('link', { name: deliveryCopy.accountLink, exact: true }).click();
          await requested;
          release(true);
          await expect(delivery.alert, 'the failure is an alert').toBeVisible();
          await expect(delivery.cards, 'no cards on failure').toHaveCount(0);
          await expectTargets([delivery.tryAgain]);
          await expectNoOverflow(dp.page, 'the failure state');
          const navigations: string[] = [];
          dp.page.on('framenavigated', (frame) => { if (frame === dp.page.mainFrame()) navigations.push(frame.url()); });
          const listed = await delivery.load(() => delivery.tryAgain.click());
          expect(listed.items.map((item) => item.id), 'the To deliver list is back with Q, picked up above').toEqual([q.orderId]);
          expect((await delivery.selectTab('READY_FOR_DELIVERY')).items.some((item) => item.id === f.orderId),
            'the Ready list has F').toBe(true);
          expect(navigations, 'Try again reloads only the list').toEqual([]);
        });

        await test.step('the customer and guest Order pages show the new status text at 375 px', async () => {
          await page.setViewportSize({ width: 375, height: 812 });
          await signInWithCart(page, k);
          await settledGoto(page, orderHistoryRoutes.detailPage(q.orderId));
          await expect(detailUi(page).chip).toHaveText(orderHistoryCopy.statusOut);
          await expectNoOverflow(page, 'the customer Order page');
          const gPage = await guest.newPage();
          await gPage.setViewportSize({ width: 375, height: 812 });
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          await trackOrder(gPage, g.trackingNumber, g.password);
          await expect(trackingUi(gPage).chip).toHaveText(orderHistoryCopy.statusReady);
          await expectNoOverflow(gPage, 'the guest tracking page');
        });
      } finally {
        await guest.close();
        await dp.context.close();
        await m.context.close();
      }
    });
});
