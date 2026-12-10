import type { Locator, Page } from '@playwright/test';
import { ApiSession } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, test } from './cartSupport';
import {
  collectedExpectation, collectedOrder, collectionCopy, collectionResponseWhere, collectionUi, countCollectionCommands,
  moneyDifference, openCollectionDetail, queueTabOrder, syntheticCollectionNote, syntheticVoidReason, voidResponseWhere,
} from './codCollectionSupport';
import { deliveredOrder } from './deliveryOutcomeSupport';
import { deliveryPerson, settledGoto } from './dispatchSupport';
import { plainOrder, seedReviewProducts } from './manualReviewSupport';
import { accentColour } from './profileSupport';
import {
  expectStaffDetailResponse, findInQueue, orderVersion, queueUi, staffDetailResponseWhere, staffOrderRoutes, staffOrdersCopy,
  storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';

/**
 * Ticket 42 T7 accessibility and layout (E2E-42-21): keyboard-only record and void (the Cash to record tab, the Payment
 * disclosure and both dialogs); labelled fields with the "Bangladesh time" hint; the note label switching to required
 * with `aria-required`; errors through `role="alert"` and `aria-describedby`; Escape returning focus and sending nothing;
 * results announced politely; state as text; 44 px targets; the amber focus ring; no horizontal overflow at 375 px for the
 * detail (not collected, the dialog with errors, collected with Earlier records, the void dialog) and the Cash to record
 * tab; the 1280 px layout intact.
 *
 * Written test-first on 2026-12-10. Before the feature it fails at its first positive control: there is no **Cash to
 * record** tab to Tab to.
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

test.describe('E2E-42-21 keyboard, labels and layouts', () => {
  test('E2E-42-21 record and void work by keyboard with labels, announced results, 44 px targets and no overflow at 375 px',
    { tag: ['@t42', '@t42-T7', '@a11y', '@compat'] }, async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Collection access');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const p = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
      const payable = storedOrderOf(p.trackingNumber).originalTotal;
      const collection = collectionUi(m.page);
      const commands = countCollectionCommands(m.page);
      await m.page.setViewportSize({ width: 375, height: 812 });
      const accent = await accentColour(m.page);
      const queue = queueUi(m.page);
      try {
        await test.step('375 px keyboard: the Cash to record tab is reachable, labelled text, with an amber ring; P is listed', async () => {
          await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
          const labels = (await m.page.getByRole('main').getByRole('button').allInnerTexts()).map((text) => text.trim());
          const order = queueTabOrder.filter((name) => labels.includes(name));
          expect(order, 'the tabs appear in the planned order').toEqual([...queueTabOrder]);
          await tabTo(m.page, queue.tab('CASH_TO_RECORD'));
          expect(await outlineColour(queue.tab('CASH_TO_RECORD')), 'amber focus ring on Cash to record').toBe(accent);
          await queue.load(() => m.page.keyboard.press('Enter'));
          await expect(queue.caption).toHaveText(staffOrdersCopy.caption.CASH_TO_RECORD);
          await expectTargets([queue.tab('CASH_TO_RECORD')]);
          await expectNoOverflow(m.page, 'the Cash to record tab');
          const hit = await findInQueue(mSession, p.trackingNumber, 'CASH_TO_RECORD');
          expect(hit, 'P is due (API)').not.toBeNull();
          const shown = await queue.showRow(p.trackingNumber, 'CASH_TO_RECORD');
          expect(shown.pageIndex, 'P is listed on the page the API reports').toBe(hit!.pageIndex);
          await expect(queue.rowLink(p.trackingNumber)).toBeVisible();
        });

        await test.step('375 px keyboard: P opens from its row; the Payment shows not collected as text; Record cash collected opens the dialog', async () => {
          const opened = staffDetailResponseWhere(m.page);
          await tabTo(m.page, queue.rowLink(p.trackingNumber), 200);
          await m.page.keyboard.press('Enter');
          await expectStaffDetailResponse(await opened, storedOrderOf(p.trackingNumber),
            { id: p.orderId, version: orderVersion(p.trackingNumber) });
          await expect(collection.chip('NOT_COLLECTED'), 'state is text').toHaveText(collectionCopy.chipNotCollected);
          await expectNoOverflow(m.page, 'the not-collected detail');
          await tabTo(m.page, collection.recordButton);
          expect(await outlineColour(collection.recordButton), 'amber focus ring on Record cash collected').toBe(accent);
          await expectTargets([collection.recordButton]);
          await m.page.keyboard.press('Enter');
          await expect(collection.recordHeading).toBeVisible();
          await expect.poll(() => focusInside(collection.recordDialog), 'focus moves into the dialog').toBe(true);
          await expect(collection.amount, 'the amount is labelled').toHaveAccessibleName(collectionCopy.amountLabel);
          await expect(collection.receivedAt, 'the time is labelled').toHaveAccessibleName(collectionCopy.receivedAtLabel);
          await expect(collection.timeHint).toBeVisible();
          await expect(collection.receivedAt).toHaveAccessibleDescription(new RegExp(collectionCopy.timeHint));
          await expectFocusTrapped(m.page, collection.recordDialog);
          await expectTargets([collection.recordBack, collection.recordSubmit]);
          await expectNoOverflow(m.page, 'the record dialog');
        });

        await test.step('375 px keyboard: a different amount makes the note required with aria-required; errors are alerts described by the field', async () => {
          await expect(collection.noteLabel('optional')).toBeVisible();
          await expect(collection.note).not.toHaveAttribute('aria-required', 'true');
          await tabTo(m.page, collection.amount, 8);
          await m.page.keyboard.press('ControlOrMeta+A');
          await m.page.keyboard.type(moneyDifference(payable, '1.00'));
          await expect(collection.noteLabel('required'), 'the label switches to required').toBeVisible();
          await expect(collection.note).toHaveAttribute('aria-required', 'true');
          await expect(collection.hint('1.00', 'less'), 'the difference hint is announced politely').toBeVisible();
          await tabTo(m.page, collection.recordSubmit, 12);
          await m.page.keyboard.press('Enter');
          const alert = collection.recordError(collectionCopy.noteError);
          await expect(alert, 'the note error is an alert').toBeVisible();
          await expect(collection.note).toHaveAccessibleDescription(new RegExp(collectionCopy.noteError));
          expect(commands.sent('record'), 'no request while the note is empty').toBe(0);
          await expectNoOverflow(m.page, 'the record dialog with an error');
        });

        await test.step('375 px keyboard: Escape returns focus to Record cash collected and sends nothing', async () => {
          await m.page.keyboard.press('Escape');
          await expect(collection.recordDialog).toBeHidden();
          await expect(collection.recordButton, 'focus returns to the trigger').toBeFocused();
          expect(commands.sent('record'), 'Escape sends nothing').toBe(0);
        });

        await test.step('375 px keyboard: the explained shortfall is recorded and announced; the state reads collected as text', async () => {
          await m.page.keyboard.press('Enter');
          await expect(collection.recordHeading).toBeVisible();
          await tabTo(m.page, collection.amount, 8);
          await m.page.keyboard.press('ControlOrMeta+A');
          await m.page.keyboard.type(moneyDifference(payable, '1.00'));
          await tabTo(m.page, collection.note, 6);
          await m.page.keyboard.type(syntheticCollectionNote());
          await tabTo(m.page, collection.recordSubmit, 6);
          const answered = collectionResponseWhere(m.page);
          await m.page.keyboard.press('Enter');
          expect((await answered).status(), 'the keyboard record').toBe(200);
          await expect(collection.recordedNotice, 'announced in a polite status region').toBeVisible();
          await expect(collection.chip('COLLECTED'), 'state is text').toHaveText(collectionCopy.chipCollected);
        });

        await test.step('375 px keyboard: Void collection labels its reason, traps focus, shows an alert; Escape returns focus; the void is announced', async () => {
          await collection.openPayment();
          await tabTo(m.page, collection.voidButton, 120);
          expect(await outlineColour(collection.voidButton), 'amber focus ring on Void collection').toBe(accent);
          await expectTargets([collection.voidButton]);
          await m.page.keyboard.press('Enter');
          await expect(collection.voidHeading).toBeVisible();
          await expect.poll(() => focusInside(collection.voidDialog), 'focus moves into the dialog').toBe(true);
          await expect(collection.reason, 'the reason is labelled').toHaveAccessibleName(collectionCopy.reasonLabel);
          await expectFocusTrapped(m.page, collection.voidDialog);
          await expectTargets([collection.voidBack, collection.voidSubmit]);
          await tabTo(m.page, collection.voidSubmit, 8);
          await m.page.keyboard.press('Enter');
          await expect(collection.voidAlerts, 'an empty reason is an alert').toBeVisible();
          await expect(collection.reason).toHaveAccessibleDescription(/\S/);
          expect(commands.sent('void'), 'no request while the reason is empty').toBe(0);
          await expectNoOverflow(m.page, 'the void dialog with an error');
          await m.page.keyboard.press('Escape');
          await expect(collection.voidDialog).toBeHidden();
          await expect(collection.voidButton, 'focus returns to Void collection').toBeFocused();
          expect(commands.sent('void'), 'Escape sends nothing').toBe(0);
          await m.page.keyboard.press('Enter');
          await tabTo(m.page, collection.reason, 6);
          await m.page.keyboard.type(syntheticVoidReason());
          await tabTo(m.page, collection.voidSubmit, 6);
          const answered = voidResponseWhere(m.page);
          await m.page.keyboard.press('Enter');
          expect((await answered).status(), 'the keyboard void').toBe(200);
          await expect(collection.voidedNotice, 'announced in a polite status region').toBeVisible();
          await expect(collection.chip('NOT_COLLECTED')).toHaveText(collectionCopy.chipNotCollected);
        });

        await test.step('the collected detail with Earlier records: 44 px targets and no overflow at 375 and 1280 px', async () => {
          const collected = await collectedOrder(mSession, await plainOrder(api, k, products), d1);
          for (const width of widths) {
            await m.page.setViewportSize({ width, height: 900 });
            await openCollectionDetail(m.page, collected,
              collectedExpectation(storedOrderOf(collected.trackingNumber).originalTotal,
                storedOrderOf(collected.trackingNumber).originalTotal, { actor: m.user.username }));
            await collection.openPayment();
            await expectTargets([collection.voidButton]);
            await expectNoOverflow(m.page, `the collected detail at ${width} px`);
          }
          await openCollectionDetail(m.page, p, { entries: 1, voided: 1 });
          await collection.openPayment();
          await collection.open(collection.earlier);
          await expect(collection.earlier).toContainText(collectionCopy.earlierRecords);
          await expectNoOverflow(m.page, 'the detail with Earlier records at 1280 px');
          await m.page.setViewportSize({ width: 375, height: 812 });
          await openCollectionDetail(m.page, p, { entries: 1, voided: 1 });
          await collection.openPayment();
          await collection.open(collection.earlier);
          await expectNoOverflow(m.page, 'the detail with Earlier records at 375 px');
        });
      } finally {
        await m.context.close();
      }
    });
});
