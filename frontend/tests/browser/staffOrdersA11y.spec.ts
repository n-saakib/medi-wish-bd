import type { Locator, Page, Request } from '@playwright/test';
import { holdNext } from './accountRecoverySupport';
import { ApiSession, apiStaff } from './apiSession';
import { createCategory, expect, tabTo, token } from './catalogSupport';
import { expectTargets, horizontalOverflow, seedCartProduct, test } from './cartSupport';
import {
  orderIdOf, placeAccountOrderThroughApi, placeGuestOrderThroughApi, syntheticRecipient,
} from './checkoutSupport';
import { accentColour } from './profileSupport';
import { word } from './searchSupport';
import {
  confirmResponseWhere, expectStaffDetailResponse, expectStaleAnswer, isConfirmRequest, isQueueRequest, paymentCellText,
  queueHit, queueUi, staffDetailResponseWhere, staffDetailUi, staffOrderRoutes, staffOrdersApi, staffOrdersCopy,
  staffOrdersLink, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi, signedInModerator } from './support';

/**
 * Ticket 34 T7 accessibility and layout (E2E-34-21): the queue and the detail by keyboard only at 375 px (the
 * **Orders** link, the tabs, the pager, a row link, **Confirm order** and the dialog with Escape and a keyboard confirm),
 * their names, focus and amber focus ring, and the 44 px targets and no horizontal overflow at 375 px and 1280 px for
 * the queue, the detail, the dialog, an empty tab, the stale alert and a failed load. The empty tab is layout-only: the
 * next queue answer's body is replaced with an empty page (the shared schema never has an empty tab).
 *
 * Written test-first on 2026-12-08. Before the feature the test fails at its first positive control: `/staff` has no
 * **Orders** link to Tab to.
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

/** Whether focus is inside `dialog` (the document body counts as outside). */
function focusInside(dialog: Locator): Promise<boolean> {
  return dialog.evaluate((element) => element.contains(document.activeElement));
}

/**
 * The modal dialog keeps focus: after each of `presses` Tab and Shift+Tab presses focus is inside the dialog, or has left
 * the document for the browser's own controls (the body is active); it never reaches the page behind the dialog.
 */
async function expectFocusTrapped(page: Page, dialog: Locator, presses = 6): Promise<void> {
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let index = 0; index < presses; index += 1) {
      await page.keyboard.press(key);
      const where = await dialog.evaluate((element) => element.contains(document.activeElement)
        || document.activeElement === document.body || document.activeElement === null);
      expect(where, `focus stays in the dialog after ${key}`).toBe(true);
    }
  }
}

/** Replaces the body of the next answered queue response with an empty page, keeping the real status and headers. */
async function emptyNextQueue(page: Page): Promise<void> {
  let served = false;
  await page.route((url) => isQueueRequest(url, 'GET'), async (route) => {
    if (served || route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    if (response.status() === 401) return route.fulfill({ response });
    served = true;
    await route.fulfill({ response, json: emptyPage });
  });
}

test.describe('E2E-34-21 keyboard, focus, labels and layouts', () => {
  test('E2E-34-21 the queue and detail work by keyboard with labels and focus; 44 px targets and no overflow at 375 and 1280 px',
    { tag: ['@t34', '@t34-T7', '@a11y', '@compat'] }, async ({ page, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Access ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} access`, '21.00');
      const flagged = await seedCartProduct(admin, category.id, `${word()} flagged`, '26.00', null,
        { requireValidation: true });
      const a = (await placeGuestOrderThroughApi(playwright, [{ productId: p.id, quantity: 1 }], syntheticRecipient()))
        .trackingNumber;
      const k = await registerThroughApi(api);
      const f = (await placeAccountOrderThroughApi(api, k, [{ productId: flagged.id, quantity: 1 }], syntheticRecipient()))
        .order.trackingNumber;
      const [aId, fId] = [orderIdOf(a), orderIdOf(f)];
      const adm = await apiStaff(api, 'ADMIN');
      const queue = queueUi(page);
      const detail = staffDetailUi(page);
      const confirmsSent: string[] = [];
      page.on('request', (request: Request) => {
        if (isConfirmRequest(new URL(request.url()), request.method())) confirmsSent.push(new URL(request.url()).pathname);
      });

      await page.setViewportSize({ width: 375, height: 812 });
      const m = await signedInModerator(page);
      const mSession = await ApiSession.signIn(m);
      const accent = await accentColour(page);
      try {
        await test.step('375 px keyboard: Tab to Orders on /staff and press Enter; the table is labelled', async () => {
          await tabTo(page, staffOrdersLink(page));
          expect(await outlineColour(staffOrdersLink(page)), 'amber focus ring on Orders').toBe(accent);
          await queue.load(() => page.keyboard.press('Enter'));
          await expect(page).toHaveURL(staffOrderRoutes.queuePage);
          await expect(queue.tab('PLACED'), 'Placed is the default tab').toHaveAttribute('aria-pressed', 'true');
          await expect(queue.caption, 'the table has a caption').toHaveCount(1);
          await expect(queue.caption).not.toHaveText('');
          await expect(queue.columnHeaders).toHaveText([...staffOrdersCopy.columns]);
        });

        await test.step('375 px keyboard: change the tab, page with Next to A\'s row and open it', async () => {
          await tabTo(page, queue.tab('CONFIRMED'));
          expect(await outlineColour(queue.tab('CONFIRMED')), 'amber focus ring on a tab').toBe(accent);
          await queue.load(() => page.keyboard.press('Enter'));
          await expect(queue.tab('CONFIRMED')).toHaveAttribute('aria-pressed', 'true');
          await expect(queue.tab('PLACED')).toHaveAttribute('aria-pressed', 'false');
          await tabTo(page, queue.tab('PLACED'));
          await queue.load(() => page.keyboard.press('Enter'));
          await expect(queue.tab('PLACED')).toHaveAttribute('aria-pressed', 'true');

          const hit = await queueHit(mSession, a, 'PLACED');
          for (let index = 0; index < hit.pageIndex; index += 1) {
            await tabTo(page, queue.next);
            if (index === 0) expect(await outlineColour(queue.next), 'amber focus ring on Next').toBe(accent);
            await queue.load(() => page.keyboard.press('Enter'));
          }
          await expect(queue.rowLink(a)).toHaveAccessibleName(a);
          await expect(queue.statusCell(a), 'status is text, not colour alone').toHaveText(staffOrdersCopy.status.PLACED);
          await expect(queue.reviewCell(a), 'review is text').toHaveText(staffOrdersCopy.review.NOT_REQUIRED);
          await expect(queue.paymentCell(a), 'payment is text').toHaveText(paymentCellText);

          await tabTo(page, queue.rowLink(a));
          expect(await outlineColour(queue.rowLink(a)), 'amber focus ring on the row link').toBe(accent);
          const opened = staffDetailResponseWhere(page);
          await page.keyboard.press('Enter');
          await expect(page).toHaveURL(staffOrderRoutes.detailPage(aId));
          await expectStaffDetailResponse(await opened, storedOrderOf(a), { id: aId });
        });

        await test.step('375 px keyboard: the dialog takes and keeps focus; Escape returns it and sends nothing', async () => {
          await tabTo(page, detail.confirm);
          expect(await outlineColour(detail.confirm), 'amber focus ring on Confirm order').toBe(accent);
          await page.keyboard.press('Enter');
          await expect(detail.dialog).toBeVisible();
          await expect.poll(() => focusInside(detail.dialog), 'focus moves into the dialog').toBe(true);
          await expectFocusTrapped(page, detail.dialog);
          await page.keyboard.press('Escape');
          await expect(detail.dialog).toBeHidden();
          await expect(detail.confirm, 'focus returns to Confirm order').toBeFocused();
          expect(confirmsSent, 'Escape sends nothing').toEqual([]);
        });

        await test.step('375 px keyboard: confirm in the dialog; the outcome is announced politely', async () => {
          await page.keyboard.press('Enter');
          await expect(detail.dialog).toBeVisible();
          await tabTo(page, detail.dialogConfirm, 10);
          expect(await outlineColour(detail.dialogConfirm), 'amber focus ring on the dialog\'s Confirm order').toBe(accent);
          const answered = confirmResponseWhere(page);
          await page.keyboard.press('Enter');
          expect((await answered).status(), 'the keyboard confirm').toBe(200);
          await expect(detail.success, 'announced in a polite status region').toBeVisible();
          await expect(detail.statusChip('CONFIRMED')).toBeVisible();
          await expect(detail.heading, 'focus stays on the heading after the dialog closes').toBeFocused();
        });

        for (const width of widths) {
          await test.step(`${width} px: targets and overflow for the queue, the detail, the dialog, an empty tab and a failed load`, async () => {
            await page.setViewportSize({ width, height: 900 });
            await page.goto('/staff');
            await expectTargets([staffOrdersLink(page)]);
            await queue.load(() => staffOrdersLink(page).click());
            for (const filter of ['PLACED', 'CONFIRMED', 'ALL'] as const) {
              await expect(queue.tab(filter), 'the tab exposes its pressed state').toHaveAttribute('aria-pressed', /^(true|false)$/);
            }
            await expectTargets([queue.tab('PLACED'), queue.tab('CONFIRMED'), queue.tab('ALL')]);
            await queue.showRow(f, 'PLACED');
            await expectTargets([queue.rowLink(f)]);
            const pager = [queue.previous, queue.next];
            for (const button of pager) if (await button.isVisible()) await expectTargets([button]);
            await expectNoOverflow(page, `the queue at ${width} px`);

            const opened = staffDetailResponseWhere(page);
            await queue.rowLink(f).click();
            await expectStaffDetailResponse(await opened, storedOrderOf(f), { id: fId });
            await expect(detail.reviewPendingChip).toBeVisible();
            await expectTargets([detail.confirm]);
            await expectNoOverflow(page, `the detail at ${width} px`);
            await detail.confirm.click();
            await expect(detail.dialog).toBeVisible();
            await expectTargets([detail.dialogConfirm, detail.dialogCancel]);
            await expectNoOverflow(page, `the dialog at ${width} px`);
            await detail.dialogCancel.click();
            await expect(detail.dialog).toBeHidden();
            expect(confirmsSent.filter((path) => path === staffOrderRoutes.confirm(fId)), 'Cancel sends nothing').toEqual([]);

            await queue.open();
            await emptyNextQueue(page);
            await queue.selectTab('ALL');
            await expect(queue.empty('ALL')).toBeVisible();
            await expectTargets([queue.tab('PLACED'), queue.tab('CONFIRMED'), queue.tab('ALL')]);
            await expectNoOverflow(page, `the empty tab at ${width} px`);
            await page.unrouteAll({ behavior: 'ignoreErrors' });

            const release = await holdNext(page, isQueueRequest);
            const requested = page.waitForRequest((request) => isQueueRequest(new URL(request.url()), request.method()));
            await page.goto(staffOrderRoutes.queuePage);
            await requested;
            release(true);
            await expect(queue.alert, 'the failure is announced by role="alert"').toBeVisible();
            await expectTargets([queue.tryAgain]);
            await expectNoOverflow(page, `the failure state at ${width} px`);
            await page.unrouteAll({ behavior: 'ignoreErrors' });
          });
        }

        await test.step('the stale alert on F after an Admin confirms it first, at 1280 and 375 px', async () => {
          const opened = staffDetailResponseWhere(page);
          await page.goto(staffOrderRoutes.detailPage(fId));
          const seen = await expectStaffDetailResponse(await opened, storedOrderOf(f), { id: fId });
          expect((await staffOrdersApi(adm.session).confirm(fId, seen.version)).status(), 'the Admin confirms F first')
            .toBe(200);
          await detail.confirm.click();
          await expect(detail.dialog).toBeVisible();
          const answered = confirmResponseWhere(page);
          await detail.dialogConfirm.click();
          await expectStaleAnswer(await answered);
          await expect(detail.stale, 'the stale alert is role="alert"').toBeVisible();
          await expect(detail.statusChip('CONFIRMED')).toBeVisible();
          for (const width of [1280, 375]) {
            await page.setViewportSize({ width, height: 900 });
            await expect(detail.stale).toBeVisible();
            await expectNoOverflow(page, `the stale alert at ${width} px`);
          }
        });
      } finally {
        await mSession.dispose();
        await adm.session.dispose();
      }
    });
});
