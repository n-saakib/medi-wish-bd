import type { Locator, Page } from '@playwright/test';
import { ApiSession } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, test } from './cartSupport';
import { openCollectionDetail } from './codCollectionSupport';
import { deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { expectOpened, guestTrackingRoutes, trackingApi } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder } from './manualReviewSupport';
import { accentColour } from './profileSupport';
import {
  dhakaDay, type RecordedRefund, accountSender, approvedCustomer, approvedPayment, approvedRefund, countRefundCommands, expectedRecord, guestSender,
  openCustomerOrder, recordRefundUi, recordedPayment, recordedRefund, refundCopy, refundDateLabel, refundRequestUi,
  refundableOrder, refundedCustomer, seedRecordProducts, showRefundToSendRow, syntheticRefundReference, trackWithRefund,
} from './refundSupport';
import { queueUi, staffOrderRoutes } from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 36 T7 accessibility and layout (E2E-36-21): keyboard-only record (Tab to **Record refund sent** with the amber
 * ring, the dialog trapping focus, labelled fields, an inline error linked by `aria-describedby`, Escape returning focus
 * and sending nothing, the primary pressed with Enter, a polite success notice); state as text; 44 px targets; no
 * horizontal overflow at 375 px for the staff detail with three completed entries, the dialog with an error and with the
 * rest-closes line, the Refunds to send tab, the account detail approved and refunded and guest tracking; the 1280 px
 * layout intact.
 *
 * Written test-first on 2026-12-14. Before the feature it fails at its first positive control: there is no **Record
 * refund sent** to Tab to.
 */
const widths = [375, 1280] as const;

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

test.describe('E2E-36-21 keyboard, labels and layouts', () => {
  test('E2E-36-21 recording works by keyboard with labels, an announced result, 44 px targets and no overflow at 375 px',
    { tag: ['@t36', '@t36-T7', '@a11y', '@compat'] }, async ({ browser, actors, api, playwright }) => {
      test.setTimeout(480_000);
      const day = dhakaDay();
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Refund record access');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      const today = day.today;
      const [r0, r1, r2] = [
        await refundableOrder(mSession, await plainOrder(api, k, products), d1),
        await refundableOrder(mSession, await plainOrder(api, k, products), d1),
        await refundableOrder(mSession, await plainOrder(api, k, products), d1),
      ];
      const payable = r0.amount;
      const approval0 = await approvedRefund(mSession, m.user.username, accountSender(kSession), r0, r0, { amount: '300.00' });
      const approval1 = await approvedRefund(mSession, m.user.username, accountSender(kSession), r1, r1, { amount: '300.00' });
      const reference = syntheticRefundReference();
      const kPage = await userContext(browser, k, null);
      const ui = refundRequestUi(kPage.page);
      const record = recordRefundUi(m.page);
      const commands = countRefundCommands(m.page);
      const queue = queueUi(m.page);
      await kPage.page.setViewportSize({ width: 375, height: 812 });
      await m.page.setViewportSize({ width: 375, height: 812 });
      const accent = await accentColour(m.page);

      try {
        await test.step('375 px keyboard: Record refund sent is reachable with an amber ring; the dialog traps focus and labels its fields', async () => {
          await openCollectionDetail(m.page, r0, approvedPayment(approval0));
          await expectNoOverflow(m.page, 'the staff detail with an approved entry');
          await tabTo(m.page, record.recordButton, 200);
          expect(await outlineColour(record.recordButton), 'amber focus ring on Record refund sent').toBe(accent);
          await expectTargets([record.recordButton]);
          await m.page.keyboard.press('Enter');
          await expect(record.heading).toBeVisible();
          await expect.poll(() => focusInside(record.dialog), 'focus moves into the dialog').toBe(true);
          await expect(record.amount, 'the amount is labelled').toHaveAccessibleName(/^Amount/);
          await expect(record.date, 'the date is labelled').toHaveAccessibleName(refundCopy.recordDateLabel);
          await expect(record.reference, 'the reference is labelled').toHaveAccessibleName(/^Reference/);
          await expect(record.note, 'the note is labelled').toHaveAccessibleName(/^Note/);
          await expectFocusTrapped(m.page, record.dialog);
          await expectTargets([record.closeButton, record.anyPrimary]);
          await expectNoOverflow(m.page, 'the record dialog');
        });

        await test.step('375 px keyboard: an invalid amount is an inline alert described by the field and sends nothing; Escape returns focus', async () => {
          await tabTo(m.page, record.amount, 12);
          await m.page.keyboard.press('Control+a');
          await m.page.keyboard.type('300.01');
          await record.fieldAlert(record.amount, 'amount above the approval');
          await expect(record.anyPrimary, 'the primary is disabled while a field is invalid').toBeDisabled();
          await expectNoOverflow(m.page, 'the record dialog with an error');
          await m.page.keyboard.press('Escape');
          await expect(record.dialog).toBeHidden();
          await expect(record.recordButton, 'focus returns to the trigger').toBeFocused();
          expect(commands.sent('record'), 'Escape sends nothing').toBe(0);
        });

        await test.step('375 px keyboard: the reference is typed, Enter in it sends nothing, and the primary is pressed with Enter; the result is announced and the state is text', async () => {
          await m.page.keyboard.press('Enter');
          await expect(record.heading).toBeVisible();
          await expect(record.amount, 'the dialog opens with the approved amount again').toHaveValue('300.00');
          await tabTo(m.page, record.reference, 12);
          await m.page.keyboard.type(reference);
          // A record is final: Enter in the reference (a scanner's trailing Enter, say) neither saves nor closes.
          await m.page.keyboard.press('Enter');
          await expect(record.heading, 'Enter in the reference keeps the dialog open').toBeVisible();
          expect(commands.sent('record'), 'Enter in the reference sends nothing').toBe(0);
          await tabTo(m.page, record.primary('300.00'), 12);
          const answered = m.page.waitForResponse((response) => response.url().startsWith(apiUrl) && /\/refund\/record$/.test(new URL(response.url()).pathname));
          await m.page.keyboard.press('Enter');
          expect((await answered).status(), 'the keyboard record').toBe(200);
          await expect(record.recordedNotice, 'announced in a polite region').toBeVisible();
          await expect(record.refundedChip, 'state is text').toBeVisible();
          await expect(record.evidence('300.00', refundDateLabel(today), m.user.username, reference)).toBeVisible();
          await expect(record.recordButton).toHaveCount(0);
          await expectNoOverflow(m.page, 'the staff detail after a record');
          expect(commands.sent('record'), 'one record request').toBe(1);
        });

        const recorded0 = expectedRecord(approval0, m.user.username, { amount: '300.00', refundedOn: today, reference });
        await test.step('375 px: K reads "approved, not sent yet" and then "Refunded"; neither account detail overflows', async () => {
          await openCustomerOrder(kPage.page, r1, approvedCustomer(payable, approval1));
          await expect(ui.chipApproved('300.00'), 'state is text').toBeVisible();
          await expectNoOverflow(kPage.page, 'the account detail, approved and not sent');
          await openCustomerOrder(kPage.page, r0, refundedCustomer(payable, recorded0, approval0.reason));
          await expect(ui.chipRefunded('300.00'), 'state is text').toBeVisible();
          await expectNoOverflow(kPage.page, 'the account detail, refunded');
        });

        await test.step('375 px: the dialog with the rest-closes line fits and Escape sends nothing', async () => {
          await openCollectionDetail(m.page, r1, approvedPayment(approval1));
          await record.open();
          await record.amount.fill('250.00');
          await expect(record.restCloses('50.00')).toBeVisible();
          await expectNoOverflow(m.page, 'the record dialog with the rest-closes line');
          await m.page.keyboard.press('Escape');
          await expect(record.dialog).toBeHidden();
          expect(commands.sent('record'), 'still one record request').toBe(1);
        });

        await test.step('375 px: Refunds to send lists the approved Order; the tab and the page fit', async () => {
          await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
          await expectNoOverflow(m.page, 'the queue');
          await queue.selectTab('REFUNDS_TO_SEND');
          await showRefundToSendRow(m.page, mSession, r1.trackingNumber);
          await expectTargets([queue.tab('REFUNDS_TO_SEND')]);
          await expectNoOverflow(m.page, 'the Refunds to send tab');
        });

        await test.step('375 and 1280 px: the staff detail with three completed entries has no overflow', async () => {
          let last: RecordedRefund = { entries: [], refunded: '0.00', refundable: r2.amount };
          for (const amount of ['300.00', '300.00', '200.00']) {
            const approval = await approvedRefund(mSession, m.user.username, accountSender(kSession), r2, r2, { amount, earlier: last.entries });
            last = await recordedRefund(mSession, m.user.username, r2, approval, { amount, refundedOn: today, reference: syntheticRefundReference() });
          }
          expect(last.entries.length, 'three completed entries').toBe(3);
          for (const width of widths) {
            await m.page.setViewportSize({ width, height: 900 });
            await openCollectionDetail(m.page, r2, recordedPayment(payable, last), { reload: true });
            await expectNoOverflow(m.page, `the staff detail with three completed entries at ${width} px`);
          }
        });

        await test.step('the guest tracking page shows "Refunded" without overflow at 375 and 1280 px', async () => {
          const gPlaced = await guestReviewOrder(playwright, 'plain', products);
          const g = await refundableOrder(mSession, gPlaced, d1);
          const lookup = await playwright.request.newContext({ baseURL: apiUrl });
          let approval;
          try {
            await expectOpened(await trackingApi(lookup).lookup({ trackingNumber: gPlaced.trackingNumber, password: gPlaced.password }));
            approval = await approvedRefund(mSession, m.user.username, guestSender(lookup), gPlaced, g, { amount: '300.00' });
          } finally {
            await lookup.dispose();
          }
          const recorded = await recordedRefund(mSession, m.user.username, g, approval,
            { amount: '300.00', refundedOn: today, reference: syntheticRefundReference() });
          const guest = await browser.newContext({ baseURL: frontendUrl });
          try {
            const page = await guest.newPage();
            for (const width of widths) {
              await page.setViewportSize({ width, height: 900 });
              await settledGoto(page, guestTrackingRoutes.formPage);
              await trackWithRefund(page, gPlaced, refundedCustomer(g.amount, recorded, approval.reason));
              await expect(refundRequestUi(page).chipRefunded('300.00')).toBeVisible();
              await expectNoOverflow(page, `guest tracking, refunded at ${width} px`);
            }
          } finally {
            await guest.close();
          }
        });

        await test.step('1280 px: the record dialog keeps its layout', async () => {
          await m.page.setViewportSize({ width: 1280, height: 900 });
          await openCollectionDetail(m.page, r1, approvedPayment(approval1), { reload: true });
          await record.open();
          await expectNoOverflow(m.page, 'the record dialog at 1280 px');
          await record.closeButton.click();
          await expect(record.dialog).toBeHidden();
          await kPage.page.setViewportSize({ width: 1280, height: 900 });
          await openCustomerOrder(kPage.page, r0, refundedCustomer(payable, recorded0, approval0.reason));
          await expectNoOverflow(kPage.page, 'the account detail at 1280 px');
        });
      } finally {
        await kPage.context.close();
        await m.context.close();
        day.assertSameDay();
      }
    });
});
