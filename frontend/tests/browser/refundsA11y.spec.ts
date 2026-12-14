import type { Locator, Page } from '@playwright/test';
import { ApiSession } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, test } from './cartSupport';
import { collectedExpectation, moneySum, openCollectionDetail, queueTabOrder } from './codCollectionSupport';
import { deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { guestTrackingRoutes } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { accentColour } from './profileSupport';
import {
  accountSender, countRefundCommands, findRefund, openCustomerOrder, outlivedRequest, pendingCustomer,
  refundCheck, refundCopy, refundRequestUi, refundableOrder, reloadGuestOrder, reviewResponseWhere,
  showRefundRow, staffRefundUi, submitResponseWhere, syntheticDecisionReason, syntheticRefundReason, trackWithRefund,
} from './refundSupport';
import {
  expectStaffDetailResponse, orderVersion, queueUi, staffDetailResponseWhere, staffOrderRoutes, staffOrdersCopy, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { frontendUrl } from './testApi';

/**
 * Ticket 35 T7 accessibility and layout (E2E-35-21): keyboard-only request, approve and reject (the Refunds tab, the
 * Review refund dialog, the Decision radio group moving with the arrow keys, the primary label following the choice);
 * labelled fields; errors through `role="alert"` and `aria-describedby`; Escape returning focus and sending nothing;
 * results announced politely; state as text; 44 px targets; the amber focus ring; the cap-0 and floor (Q23) dialogs;
 * no horizontal overflow at 375 px for the account detail in each chip state, guest tracking, the Refunds tab, the
 * staff detail and both dialogs with errors; the 1280 px layout intact.
 *
 * Written test-first on 2026-12-13. Before the feature it fails at its first positive control: there is no **Request a
 * refund** to Tab to.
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

test.describe('E2E-35-21 keyboard, labels and layouts', () => {
  test('E2E-35-21 request, approve and reject work by keyboard with labels, announced results, 44 px targets and no overflow at 375 px',
    { tag: ['@t35', '@t35-T7', '@a11y', '@compat'] }, async ({ browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Refund access');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      const r0 = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
      const r1 = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
      const payable = r0.amount;
      const rejectReason = syntheticDecisionReason();
      const [reasonOne, reasonTwo] = [syntheticRefundReason(), syntheticRefundReason()];
      const excess = '4.00';
      const withExcess = moneySum(payable, excess);
      const kPage = await userContext(browser, k, null);
      const ui = refundRequestUi(kPage.page);
      const commands = countRefundCommands(kPage.page);
      const refund = staffRefundUi(m.page);
      const mCommands = countRefundCommands(m.page);
      const queue = queueUi(m.page);
      await kPage.page.setViewportSize({ width: 375, height: 812 });
      await m.page.setViewportSize({ width: 375, height: 812 });
      const accent = await accentColour(m.page);
      const pending = (order: { amount: string }, reason: string) => ({
        state: 'COLLECTED' as const, collected: order.amount, entries: 1,
        refund: refundCheck({ openRefund: order.amount, refundable: '0.00', refunds: [pendingCustomer(order.amount, reason)] }),
      });

      /** Reaches the Refunds-tab row by keyboard (Tab to the tab and to Next, Enter) and opens it with Enter. */
      const openFromTab = async (trackingNumber: string, orderId: string): Promise<void> => {
        await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
        const labels = (await m.page.getByRole('main').getByRole('button').allInnerTexts()).map((text) => text.trim());
        const planned: string[] = [
          ...queueTabOrder.slice(0, 6), refundCopy.tab, refundCopy.tabToSend, staffOrdersCopy.tabs.MESSAGES, ...queueTabOrder.slice(6),
        ];
        expect(labels.filter((name) => planned.includes(name)), 'Refunds and Refunds to send follow Cash to record, in page order')
          .toEqual(planned);
        await tabTo(m.page, queue.tab('REFUNDS'), 120);
        expect(await outlineColour(queue.tab('REFUNDS')), 'amber focus ring on Refunds').toBe(accent);
        await queue.load(() => m.page.keyboard.press('Enter'));
        // The caption is worded by the implementer (impl plan 8.3 gives none): present and not blank.
        await expect(queue.caption).toHaveText(/\S/);
        await expectTargets([queue.tab('REFUNDS')]);
        await expectNoOverflow(m.page, 'the Refunds tab');
        const hit = await findRefund(mSession, trackingNumber);
        expect(hit, 'the Order is under Refunds (API)').not.toBeNull();
        for (let page = 0; page < hit!.pageIndex; page += 1) {
          await tabTo(m.page, queue.next, 200);
          await queue.load(() => m.page.keyboard.press('Enter'));
        }
        await expect(queue.rowLink(trackingNumber)).toBeVisible();
        const opened = staffDetailResponseWhere(m.page);
        await tabTo(m.page, queue.rowLink(trackingNumber), 200);
        await m.page.keyboard.press('Enter');
        await opened;
        await expect(m.page).toHaveURL(new RegExp(`/staff/orders/${orderId}$`));
      };

      try {
        await test.step('375 px keyboard: Request a refund is reachable with an amber ring; the dialog traps focus and labels its field', async () => {
          await openCustomerOrder(kPage.page, r0, { paid: payable, canRequestRefund: true });
          await expectNoOverflow(kPage.page, 'the account detail with the button');
          await tabTo(kPage.page, ui.requestButton, 80);
          expect(await outlineColour(ui.requestButton), 'amber focus ring on Request a refund').toBe(accent);
          await expectTargets([ui.requestButton]);
          await kPage.page.keyboard.press('Enter');
          await expect(ui.heading).toBeVisible();
          await expect.poll(() => focusInside(ui.dialog), 'focus moves into the dialog').toBe(true);
          await expect(ui.field, 'the field is labelled').toHaveAccessibleName(refundCopy.field);
          await expectFocusTrapped(kPage.page, ui.dialog);
          await expectTargets([ui.close, ui.submitButton]);
          await expectNoOverflow(kPage.page, 'the request dialog');
        });

        await test.step('375 px keyboard: an empty Submit is an alert described by the field and sends nothing; Escape returns focus', async () => {
          await tabTo(kPage.page, ui.submitButton, 12);
          await kPage.page.keyboard.press('Enter');
          await expect(ui.dialogAlerts.first(), 'an empty reason is an alert').toBeVisible();
          await expect(ui.field).toHaveAccessibleDescription(/\S/);
          expect(commands.sent('submit'), 'no request while the reason is empty').toBe(0);
          await expectNoOverflow(kPage.page, 'the request dialog with an error');
          await kPage.page.keyboard.press('Escape');
          await expect(ui.dialog).toBeHidden();
          await expect(ui.requestButton, 'focus returns to the trigger').toBeFocused();
          expect(commands.sent('submit'), 'Escape sends nothing').toBe(0);
        });

        await test.step('375 px keyboard: the reason is typed and submitted with Enter; the result is announced and the state is text', async () => {
          await kPage.page.keyboard.press('Enter');
          await expect(ui.heading).toBeVisible();
          await tabTo(kPage.page, ui.field, 8);
          await kPage.page.keyboard.type(reasonOne);
          await tabTo(kPage.page, ui.submitButton, 8);
          const answered = submitResponseWhere(kPage.page);
          await kPage.page.keyboard.press('Enter');
          expect((await answered).status(), 'the keyboard submit').toBe(200);
          await expect(ui.status.filter({ hasText: refundCopy.requestSent }), 'announced in a polite region').toBeVisible();
          await expect(ui.chipRequested, 'state is text').toHaveText(refundCopy.chipRequested);
          await expectNoOverflow(kPage.page, 'the account detail, Refund requested');
        });

        await test.step('375 px keyboard: M reaches Refunds, the row and Review refund; the dialog is labelled and traps focus', async () => {
          await openFromTab(r0.trackingNumber, r0.orderId);
          await expect(refund.reviewButton).toBeVisible();
          await expectNoOverflow(m.page, 'the staff detail');
          await tabTo(m.page, refund.reviewButton, 160);
          expect(await outlineColour(refund.reviewButton), 'amber focus ring on Review refund').toBe(accent);
          await expectTargets([refund.reviewButton]);
          await m.page.keyboard.press('Enter');
          await expect.poll(() => focusInside(refund.dialog), 'focus moves into the dialog').toBe(true);
          await expect(refund.group, 'the Decision group is labelled').toBeVisible();
          await expect(refund.amount).toHaveCount(0);
          await expectFocusTrapped(m.page, refund.dialog);
          await expectTargets([refund.closeButton, refund.primary]);
          await expectNoOverflow(m.page, 'the review dialog');
        });

        await test.step('375 px keyboard: the Decision moves with the arrow keys and the primary label follows; Approve needs an amount', async () => {
          await tabTo(m.page, refund.approveRadio, 12);
          await m.page.keyboard.press('Space');
          await expect(refund.approveRadio).toBeChecked();
          await expect(refund.primary).toHaveText(/^Approve\b/);
          await expect(refund.amount, 'the amount shows for Approve').toBeVisible();
          await expect(refund.amount, 'a customer request has no prefilled amount').toHaveValue('');
          await expect(refund.primary, 'Approve is disabled until an amount is typed').toBeDisabled();
          await expect(refund.amount).toHaveAccessibleName(/^Amount/);
          await expect(refund.reason).toHaveAccessibleName(/^Reason/);
          await m.page.keyboard.press('ArrowDown');
          await expect(refund.rejectRadio, 'ArrowDown moves the choice').toBeChecked();
          await expect(refund.primary).toHaveText(refundCopy.rejectLabel);
          await expect(refund.amount, 'a rejection has no amount').toHaveCount(0);
          await m.page.keyboard.press('ArrowUp');
          await expect(refund.approveRadio, 'ArrowUp moves it back').toBeChecked();
          await expect(refund.primary).toHaveText(/^Approve\b/);
        });

        await test.step('375 px keyboard: an empty reason is an alert; Escape returns focus to Review refund and sends nothing', async () => {
          await m.page.keyboard.press('ArrowDown');
          await tabTo(m.page, refund.primary, 12);
          await m.page.keyboard.press('Enter');
          await expect(refund.dialogAlerts.first(), 'a missing reason is an alert').toBeVisible();
          await expect(refund.reason).toHaveAccessibleDescription(/\S/);
          expect(mCommands.sent('review'), 'no request while the reason is empty').toBe(0);
          await expectNoOverflow(m.page, 'the review dialog with an error');
          await m.page.keyboard.press('Escape');
          await expect(refund.dialog).toBeHidden();
          await expect(refund.reviewButton, 'focus returns to the trigger').toBeFocused();
          expect(mCommands.sent('review'), 'Escape sends nothing').toBe(0);
        });

        await test.step('375 px keyboard: M approves with the amount typed; the decision is announced', async () => {
          await m.page.keyboard.press('Enter');
          await tabTo(m.page, refund.approveRadio, 12);
          await m.page.keyboard.press('Space');
          await tabTo(m.page, refund.amount, 8);
          await m.page.keyboard.type(payable);
          await expect(refund.primary).toBeEnabled();
          await tabTo(m.page, refund.reason, 8);
          await m.page.keyboard.type(syntheticDecisionReason());
          await tabTo(m.page, refund.primary, 8);
          const answered = reviewResponseWhere(m.page);
          await m.page.keyboard.press('Enter');
          expect((await answered).status(), 'the keyboard approval').toBe(200);
          await expect(refund.status.filter({ hasText: refundCopy.refundApproved }), 'announced in a polite region').toBeVisible();
          await expect(refund.refundChip(refundCopy.chipApprovedStaff), 'state is text').toBeVisible();
          await expectNoOverflow(m.page, 'the staff detail after a decision');
        });

        await test.step('375 px: K reads the approval; the account detail has no overflow in the Approved state', async () => {
          await openCustomerOrder(kPage.page, r0, {
            paid: payable, canRequestRefund: false, refund: { state: 'APPROVED', amount: payable, reason: reasonOne },
          });
          await expect(ui.chipApproved(payable), 'state is text').toBeVisible();
          await expectNoOverflow(kPage.page, 'the account detail, Refund approved');
        });

        await test.step('375 px keyboard: M rejects the second request by arrow keys; the Rejected state fits at 375 px', async () => {
          await accountSender(kSession)(r1, reasonTwo, { paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason: reasonTwo } });
          await openCollectionDetail(m.page, r1, pending(r1, reasonTwo));
          await tabTo(m.page, refund.reviewButton, 160);
          await m.page.keyboard.press('Enter');
          await tabTo(m.page, refund.approveRadio, 12);
          await m.page.keyboard.press('Space');
          await m.page.keyboard.press('ArrowDown');
          await expect(refund.rejectRadio).toBeChecked();
          await expect(refund.dialog.getByText(refundCopy.reasonHintReject)).toBeVisible();
          await tabTo(m.page, refund.reason, 8);
          await m.page.keyboard.type(rejectReason);
          await tabTo(m.page, refund.primary, 8);
          const answered = reviewResponseWhere(m.page);
          await m.page.keyboard.press('Enter');
          expect((await answered).status(), 'the keyboard rejection').toBe(200);
          await expect(refund.status.filter({ hasText: refundCopy.refundRejected }), 'announced in a polite region').toBeVisible();
          await expect(refund.refundChip(refundCopy.chipRejectedStaff)).toBeVisible();
          await openCustomerOrder(kPage.page, r1, {
            paid: payable, canRequestRefund: true,
            refund: { state: 'REJECTED', reason: reasonTwo, decisionReason: rejectReason },
          });
          await expect(ui.chipRejected, 'state is text').toHaveText(refundCopy.chipRejected);
          await expectNoOverflow(kPage.page, 'the account detail, Refund not approved');
        });

        await test.step('a request that outlived a void (cap 0): Approve is disabled with its hint and Reject still works', async () => {
          const cap0 = await plainOrder(api, k, products);
          const made = await outlivedRequest(mSession, cap0, d1, accountSender(kSession), { actor: m.user.username });
          await openCollectionDetail(m.page, cap0, {
            entries: 1, voided: 1,
            refund: refundCheck({ openRefund: '0.00', refundable: '0.00', minApproval: '0.01', refunds: [pendingCustomer(made.payable, made.reason)] }),
          });
          await refund.openReview();
          await expect(refund.approveRadio, 'Approve is disabled at cap 0').toBeDisabled();
          await expect(refund.hint(refundCopy.rejectOnly)).toBeVisible();
          await expect(refund.amount, 'no Amount without Approve').toHaveCount(0);
          await expect(refund.dialog.getByText(/Rejecting opens a separate request/), 'no floor, no excess request').toHaveCount(0);
          await refund.rejectRadio.check();
          const cap0Reason = syntheticDecisionReason();
          await refund.reason.fill(cap0Reason);
          await expect(refund.primary).toBeEnabled();
          const rejected = reviewResponseWhere(m.page);
          await refund.primary.click();
          const answer = await rejected;
          expect(answer.status(), 'Reject still works at cap 0').toBe(200);
          await expectStaffDetailResponse(answer, storedOrderOf(cap0.trackingNumber), {
            id: cap0.orderId, version: orderVersion(cap0.trackingNumber),
            payment: { entries: 1, voided: 1, refund: refundCheck({ refunds: [{ ...pendingCustomer(made.payable, made.reason),
              state: 'REJECTED', decisionReason: cap0Reason, decidedBy: m.user.username }] }) },
          });
          await expect(refund.status.filter({ hasText: refundCopy.refundRejected }), 'announced in a polite region').toBeVisible();
        });

        await test.step('a request with a floor (Q23): the hint adds the excess; the primary is disabled at 3.99 and enabled at 4.00', async () => {
          const floor = await plainOrder(api, k, products);
          const made = await outlivedRequest(mSession, floor, d1, accountSender(kSession), { excess, actor: m.user.username });
          await openCollectionDetail(m.page, floor, collectedExpectation(made.payable, withExcess, {
            entries: 2, voided: 1,
            refund: refundCheck({ openRefund: made.payable, refundable: excess, minApproval: excess, refunds: [pendingCustomer(made.payable, made.reason)] }),
          }));
          await refund.openReview();
          await refund.approveRadio.check();
          await expect(refund.hint(refundCopy.atLeast(excess))).toBeVisible();
          await refund.amount.fill('3.99');
          await refund.reason.fill(syntheticDecisionReason());
          await expect(refund.primary, 'below the floor').toBeDisabled();
          await refund.amount.fill(excess);
          await expect(refund.primary, 'at the floor').toBeEnabled();
          await refund.rejectRadio.check();
          await expect(refund.hint(refundCopy.rejectOpensExcess(excess))).toBeVisible();
          await expectNoOverflow(m.page, 'the review dialog with the floor hint');
          await refund.closeButton.click();
          await expect(refund.dialog).toBeHidden();
          expect(mCommands.sent('review'), 'only the two keyboard decisions and the cap-0 rejection were sent').toBe(3);
        });

        await test.step('the guest tracking page has no overflow at 375 and 1280 px', async () => {
          const g = await guestReviewOrder(playwright, 'plain', products);
          const collected = await refundableOrder(mSession, g, d1);
          const guest = await browser.newContext({ baseURL: frontendUrl });
          try {
            const page = await guest.newPage();
            const reason = syntheticRefundReason();
            const guestUi = refundRequestUi(page);
            for (const width of widths) {
              await page.setViewportSize({ width, height: 900 });
              await settledGoto(page, guestTrackingRoutes.formPage);
              await trackWithRefund(page, g, { paid: collected.amount, canRequestRefund: true });
              await expect(guestUi.requestButton).toBeVisible();
              await expectNoOverflow(page, `guest tracking at ${width} px`);
              if (width === 375) {
                await guestUi.open();
                await expectNoOverflow(page, 'the guest request dialog');
                await guestUi.close.click();
              }
            }
            await guestUi.open();
            await guestUi.submit(reason);
            await reloadGuestOrder(page, g, { paid: collected.amount, canRequestRefund: false, refund: { state: 'REQUESTED', reason } });
            await expectNoOverflow(page, 'guest tracking, Refund requested at 1280 px');
          } finally {
            await guest.close();
          }
        });

        await test.step('1280 px: the account detail, the Refunds tab, the staff detail and the dialogs keep their layout', async () => {
          for (const page of [kPage.page, m.page]) await page.setViewportSize({ width: 1280, height: 900 });
          const wide = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
          await openCustomerOrder(kPage.page, wide, { paid: wide.amount, canRequestRefund: true });
          await ui.open();
          await expectNoOverflow(kPage.page, 'the request dialog at 1280 px');
          const wideReason = syntheticRefundReason();
          await ui.submit(wideReason);
          await expect(ui.chipRequested).toBeVisible();
          await expectNoOverflow(kPage.page, 'the account detail at 1280 px');
          await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
          await queue.selectTab('REFUNDS');
          await showRefundRow(m.page, mSession, wide.trackingNumber);
          await expectNoOverflow(m.page, 'the Refunds tab at 1280 px');
          const opened = staffDetailResponseWhere(m.page);
          await queue.rowLink(wide.trackingNumber).click();
          await expectStaffDetailResponse(await opened, storedOrderOf(wide.trackingNumber), {
            id: wide.orderId, version: orderVersion(wide.trackingNumber),
            payment: { state: 'COLLECTED', collected: wide.amount, entries: 1, refund: refundCheck({
              openRefund: wide.amount, refundable: '0.00', refunds: [pendingCustomer(wide.amount, wideReason)],
            }) },
          });
          await expectNoOverflow(m.page, 'the staff detail at 1280 px');
          await refund.openReview();
          await expectNoOverflow(m.page, 'the review dialog at 1280 px');
          await refund.closeButton.click();
        });
      } finally {
        await kPage.context.close();
        await m.context.close();
      }
    });
});
