import type { Page } from '@playwright/test';
import { noteProblem } from '../../src/lib/noteText';
import { recordPage } from './accountRecoverySupport';
import { ApiSession, apiStaff } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { accountCartApi, loadWithAccountCart, signInWithCart, test } from './cartSupport';
import {
  cancelApi, cancelCopy, cancelInPage, cancellationRoutes, cancellationRow, cancelUi, cutoffAudit, cutoffCopy, cutoffUi,
  expectCancelledDetail, expectCancelledHistory, expectCancelState, expectCancelledTracked, expectedHistoryCells,
  expectRefusal, historyCells, isCustomerCancelRequest, isGuestCancelRequest, openCustomerOrder,
  openDetails, openSettings, refundWording, reloadGuestView, reloadSettings, saveCutoffInPage,
  staffCancelCopy, staffCancelInPage, staffCancelUi, syntheticCancelReason, withCutoff,
} from './cancellationSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placementResponseWhere, ready,
  syntheticRecipient,
} from './checkoutSupport';
import { expectTracker } from './deliveryOutcomeSupport';
import {
  assignmentRows, confirmOrder, deliveryPerson, deliveryUi, openDispatchDetail, readyOrder, settledGoto, userContext,
} from './dispatchSupport';
import { guestEmailSettingsUi } from './guestPasswordEmailSupport';
import { guestOrderRoutes, guestOrdersUi } from './guestOrdersSupport';
import { guestTrackingRoutes, trackOrder, trackingUi } from './guestTrackingSupport';
import {
  flaggedOrder, guestReviewOrder, moneyFingerprint, plainOrder, seedReviewProducts, type FixtureOrder,
} from './manualReviewSupport';
import {
  customerStatusText, detailResponseWhere, detailUi, expectSame, historyUi, holdsAny, openOrdersFromAccount,
  orderHistoryRoutes,
} from './orderHistorySupport';
import { ProfileApi } from './profileSupport';
import {
  expectStaffDetailResponse, expectStaffError, orderEventCounts, orderVersion, queueUi, staffOrderRoutes, staffOrdersCopy,
  statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { frontendUrl } from './testApi';

/**
 * Ticket 38 T5 page specs (E2E-38-01…07): cancellation in the browser against the real jar, PostgreSQL and the built
 * Next server. Staff queues are global, so each test names its Orders by Tracking Number. Copy comes from
 * `messages/en.json` through `cancellationSupport`; the support line is matched by its key's text, never by a phone
 * number. The cutoff is global: every change runs inside `withCutoff`. No bare `page.reload()` or `page.goto()`:
 * `openCustomerOrder`, `reloadGuestView`, `openDispatchDetail`, `openSettings` and `settledGoto` wait first.
 *
 * Written test-first on 2026-12-13. Before the feature each test fails at its first positive control: the Order page
 * has no **Cancel order** and the cancel routes answer 404.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t38', '@t38-T5', ...extra] });

/**
 * The existing refusal of a staff page for a DeliveryPerson (`useSessionRedirect('staff')`): the page is replaced by
 * the rendered account page, so the absences checked after it are not vacuous.
 */
async function expectAccountRedirect(page: Page): Promise<void> {
  await expect(page, 'the staff page sends a DeliveryPerson to the account page').toHaveURL('/account');
  await expect(page.getByRole('main').getByRole('heading', { level: 1 }), 'the account page rendered').toBeVisible();
}

/** The number of cancel commands `recorded` saw (any route). */
function cancelCalls(recorded: ReturnType<typeof recordPage>): number {
  return recorded.calls.filter((call) => call.method === 'POST' && /\/cancel$/.test(call.path)).length;
}

test.describe('E2E-38-01 the signed-in Customer cancels a Placed Order', () => {
  test('E2E-38-01 K cancels a Placed Order after Keep order sends nothing; Cancelled after reload; staff see the customer line',
    t5('@regression', '@cross-25-38', '@cross-33-38', '@cross-34-38'), async ({ page, browser, actors, api }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Cancel journey');
      const k = await registerThroughApi(api);
      await accountCartApi(api, k).seed([{ productId: products.plain.id, quantity: 1 }]);
      const recorded = recordPage(page);

      let p: FixtureOrder = { trackingNumber: '', orderId: '', placedAt: '' };
      await test.step('K checks out in the browser', async () => {
        const ui = checkoutUi(page);
        await signInWithCart(page, k);
        await loadWithAccountCart(page, () => settledGoto(page, checkoutPath));
        await ready(ui, { account: true });
        await fillRecipient(ui, syntheticRecipient());
        const answered = placementResponseWhere(page);
        await ui.placeOrder.click();
        const placed = await expectPlacementResponse(await answered, { status: 201, guest: false });
        await expect(ui.placedHeading).toBeVisible();
        p = { trackingNumber: placed.order.trackingNumber, orderId: orderIdOf(placed.order.trackingNumber),
          placedAt: placed.order.placedAt };
      });
      const money = moneyFingerprint(p.trackingNumber);
      const counts = orderEventCounts(p.trackingNumber);
      const ui = cancelUi(page);

      await test.step('K opens P from My orders: Cancel order; the dialog says it can\'t be undone; Keep order sends nothing', async () => {
        await settledGoto(page, '/account');
        await openOrdersFromAccount(page);
        const answered = detailResponseWhere(page);
        await historyUi(page).rowLink(p.trackingNumber).click();
        await expect(page).toHaveURL(orderHistoryRoutes.detailPage(p.orderId));
        expect((await answered).status(), 'the detail read').toBe(200);
        await expectCancelState(page, 'SELF_SERVICE');
        await ui.action.click();
        await expect(ui.dialogHeading).toBeVisible();
        await expect(ui.dialogBody).toBeVisible();
        await expect(ui.keep, 'Keep order has the initial focus').toBeFocused();
        expect(refundWording.test(await ui.dialog.innerText()), 'no refund wording (COD)').toBe(false);
        await ui.keep.click();
        await expect(ui.dialog).toBeHidden();
        await recorded.settled();
        expect(cancelCalls(recorded), 'Keep order sent nothing').toBe(0);
      });

      await test.step('K confirms: "Order cancelled.", Cancelled, no control, no support line, no tracker; same after reload', async () => {
        await expectCancelledDetail(await cancelInPage(page, isCustomerCancelRequest), p);
        await expect(ui.cancelled).toBeVisible();
        await expect(ui.chip('CANCELLED')).toBeVisible();
        await expectCancelState(page, 'NONE');
        await expectTracker(page, 'CANCELLED');
        await openCustomerOrder(page, p, 'NONE');
        await expectCancelState(page, 'NONE');
        await expectTracker(page, 'CANCELLED');
        await settledGoto(page, '/account');
        await openOrdersFromAccount(page);
        await expect(historyUi(page).row(p.trackingNumber).locator('.chip')).toHaveText(customerStatusText('CANCELLED'));
      });

      const m = await staffContext(browser, 'moderator');
      try {
        await test.step('M opens P: Cancelled, "Cancelled by the customer · {time}", no actor or note, no Cancel control', async () => {
          const detail = await openDispatchDetail(m.page, p);
          expectCancelledHistory(detail, { byCustomer: true });
          const staff = staffCancelUi(m.page);
          await expect(staff.statusChip('CANCELLED')).toBeVisible();
          await staff.open(staff.history);
          await expect(staff.byCustomerLine(detail.history.at(-1)!.at)).toBeVisible();
          await expect(staff.cancelAction).toHaveCount(0);
        });
      } finally {
        await m.context.close();
      }

      await test.step('SQL: one PLACED→CANCELLED customer row; one ORDER_CANCELLED; money unchanged', async () => {
        expect(cancellationRow(p.trackingNumber)).toMatchObject({ fromStatus: 'PLACED', actor: null, byCustomer: true, note: null });
        expect(orderEventCounts(p.trackingNumber), 'one ORDER_CANCELLED outbox row')
          .toEqual({ ...counts, ORDER_CANCELLED: 1 });
        expectSame(moneyFingerprint(p.trackingNumber), money, 'no refund, payment or collection work');
      });
    });
});

test.describe('E2E-38-02 the authenticated guest cancels; after the cutoff sees support', () => {
  test('E2E-38-02 the guest cancels Confirmed G1 and sees the support line on Ready G2; staff and D1 agree',
    t5('@cross-30-38', '@cross-40-38', '@cross-44-38'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Guest cancel');
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const g1 = await guestReviewOrder(playwright, 'plain', products);
      await confirmOrder(mod.session, g1);
      const g2 = await guestReviewOrder(playwright, 'plain', products);
      await readyOrder(mod.session, g2, d1);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      const m = await staffContext(browser, 'moderator');
      const dp = await userContext(browser, d1.user);
      try {
        const page = await guest.newPage();
        const ui = cancelUi(page);
        await test.step('the guest tracks G1 (Confirmed, Cancel shown), cancels and reloads: Cancelled', async () => {
          await settledGoto(page, guestTrackingRoutes.formPage);
          await trackOrder(page, g1.trackingNumber, g1.password);
          await expectCancelState(page, 'SELF_SERVICE');
          await expectCancelledTracked(await cancelInPage(page, isGuestCancelRequest), g1);
          await expect(ui.cancelled).toBeVisible();
          expect((await reloadGuestView(page)).status(), 'the reloaded guest view').toBe(200);
          await expect(ui.chip('CANCELLED')).toBeVisible();
          await expectCancelState(page, 'NONE');
        });

        await test.step('the guest tracks G2 (Ready): the support line, no Cancel control, no phone number asserted', async () => {
          await settledGoto(page, guestTrackingRoutes.formPage);
          await trackOrder(page, g2.trackingNumber, g2.password);
          await expectCancelState(page, 'SUPPORT');
          await expect(ui.support).toHaveText(cancelCopy.support);
        });

        await test.step('M\'s staff guest-order list shows G1 Cancelled and G2 Ready; G1\'s History says the customer', async () => {
          const list = guestOrdersUi(m.page);
          await list.load(() => settledGoto(m.page, guestOrderRoutes.page));
          await list.filterBy({ trackingNumber: g1.trackingNumber });
          await expect(list.statusCell(g1.trackingNumber)).toHaveText(staffOrdersCopy.status.CANCELLED);
          await list.filterBy({ trackingNumber: g2.trackingNumber });
          await expect(list.statusCell(g2.trackingNumber)).toHaveText(staffOrdersCopy.status.READY_FOR_DELIVERY);
          const detail = await openDispatchDetail(m.page, g1);
          expectCancelledHistory(detail, { byCustomer: true });
          const staff = staffCancelUi(m.page);
          await staff.open(staff.history);
          await expect(staff.byCustomerLine(detail.history.at(-1)!.at)).toBeVisible();
        });

        await test.step('D1 still lists G2 under Ready to pick up', async () => {
          const delivery = deliveryUi(dp.page);
          await delivery.open();
          const listed = await delivery.selectTab('READY_FOR_DELIVERY');
          expect(listed.items.map((item) => item.trackingNumber), 'G2 is still D1\'s').toEqual([g2.trackingNumber]);
        });
      } finally {
        await dp.context.close();
        await m.context.close();
        await guest.close();
      }
    });
});

test.describe('E2E-38-03 the Admin changes the cutoff', () => {
  test('E2E-38-03 open Orders follow the new cutoff at once and the change is audited in Change history',
    t5('@cross-32-38', '@cross-33-38', '@cross-40-38'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Cutoff change');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const adm = await apiStaff(api, 'ADMIN');
      const d1 = await deliveryPerson(api);
      const p1 = await plainOrder(api, k, products);
      const p2 = await plainOrder(api, k, products);
      await confirmOrder(mod.session, p2);
      const p3 = await readyOrder(mod.session, await plainOrder(api, k, products), d1);
      const a = await staffContext(browser, 'admin');
      const dp = await userContext(browser, d1.user);
      const customer = await userContext(browser, k);
      try {
        await withCutoff(adm.session, 'READY_FOR_DELIVERY', async () => {
          const audit = cutoffAudit().length;
          const unchanged = { p1: orderVersion(p1.trackingNumber), p2: orderVersion(p2.trackingNumber) };
          const kPage = customer.page;
          const settings = cutoffUi(a.page);

          await test.step('K opens P3 (Ready): the support line', async () => {
            await openCustomerOrder(kPage, p3, 'SUPPORT');
            await expectCancelState(kPage, 'SUPPORT');
          });

          await test.step('A opens Store settings: the cutoff card first, Current chip, Default on Ready, Save disabled', async () => {
            await openSettings(a.page);
            await expect(settings.cards).toHaveCount(2);
            await expect(settings.cards.first(), 'the cutoff card comes first').toContainText(cutoffCopy.title);
            await expect(settings.current('READY_FOR_DELIVERY')).toBeVisible();
            await expect(settings.radio('READY_FOR_DELIVERY')).toBeChecked();
            await expect(settings.defaultChipOf('READY_FOR_DELIVERY')).toBeVisible();
            await expect(settings.defaultChips).toHaveCount(1);
            await expect(settings.hint).toBeVisible();
            await expect(settings.save).toBeDisabled();
            await settings.radio('CONFIRMED').check();
            await expect(settings.current('READY_FOR_DELIVERY'), 'the chip shows the saved value only').toBeVisible();
            await expect(settings.save).toBeEnabled();
            await settings.radio('READY_FOR_DELIVERY').check();
            await expect(settings.save, 'back to the saved value: disabled').toBeDisabled();
          });

          await test.step('A saves Out for delivery and reloads; K reloads P3 and cancels it; D1 no longer has it', async () => {
            await saveCutoffInPage(a.page, 'OUT_FOR_DELIVERY');
            expect((await reloadSettings(a.page)).cutoff).toBe('OUT_FOR_DELIVERY');
            await expect(settings.radio('OUT_FOR_DELIVERY')).toBeChecked();
            await openCustomerOrder(kPage, p3, 'SELF_SERVICE');
            await expectCancelledDetail(await cancelInPage(kPage, isCustomerCancelRequest), p3);
            await expect(cancelUi(kPage).chip('CANCELLED')).toBeVisible();
            const delivery = deliveryUi(dp.page);
            await delivery.open();
            expect((await delivery.selectTab('READY_FOR_DELIVERY')).items.map((item) => item.trackingNumber),
              'P3 left D1\'s Ready list').not.toContain(p3.trackingNumber);
          });

          await test.step('A saves Confirmed: P2 shows support, P1 keeps Cancel', async () => {
            await saveCutoffInPage(a.page, 'CONFIRMED');
            await openCustomerOrder(kPage, p2, 'SUPPORT');
            await expectCancelState(kPage, 'SUPPORT');
            await openCustomerOrder(kPage, p1, 'SELF_SERVICE');
            await expectCancelState(kPage, 'SELF_SERVICE');
          });

          await test.step('Change history (closed) lists the newest 20 of the audit; the top two are A\'s; the email card is unchanged', async () => {
            await reloadSettings(a.page);
            expect(await settings.history.evaluate((element) => (element as HTMLDetailsElement).open), 'closed at first')
              .toBe(false);
            await openDetails(settings.history);
            await expect(settings.historyTable.getByRole('columnheader')).toHaveText(cutoffCopy.columns);
            const rows = cutoffAudit();
            expect(rows.length, 'exactly two new audit rows').toBe(audit + 2);
            expect(rows.slice(0, 2).map(({ oldCutoff, newCutoff, actor }) => ({ oldCutoff, newCutoff, actor })), 'A\'s two changes')
              .toEqual([{ oldCutoff: 'OUT_FOR_DELIVERY', newCutoff: 'CONFIRMED', actor: a.user.username },
                { oldCutoff: 'READY_FOR_DELIVERY', newCutoff: 'OUT_FOR_DELIVERY', actor: a.user.username }]);
            expect(await historyCells(settings), 'the table equals the newest 20 audit rows').toEqual(expectedHistoryCells(rows));
            await expect(guestEmailSettingsUi(a.page).checkbox, 'the guest-password-email card is still there').toBeVisible();
            expect({ p1: orderVersion(p1.trackingNumber), p2: orderVersion(p2.trackingNumber) }, 'no other Order changed')
              .toEqual(unchanged);
          });
        });
      } finally {
        await customer.context.close();
        await dp.context.close();
        await a.context.close();
      }
    });
});

test.describe('E2E-38-04 staff support cancellation after the customer cutoff', () => {
  test('E2E-38-04 M cancels a Ready Order with a reason; K never sees it; D1 loses it; the review chip hides on Cancelled',
    t5('@cross-26-38', '@cross-34-38', '@cross-40-38'), async ({ page, browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Support cancel');
      const k = await registerThroughApi(api);
      const kAuth = ProfileApi.forUser(api, k);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const p = await readyOrder(mod.session, await plainOrder(api, k, products), d1);
      const fp = await flaggedOrder(api, k, products);
      const fp2 = await flaggedOrder(api, k, products);
      const money = moneyFingerprint(p.trackingNumber);
      const assignments = assignmentRows(p.trackingNumber);
      const counts = orderEventCounts(p.trackingNumber);
      const reason = syntheticCancelReason();
      await signInWithCart(page, k);
      const m = await staffContext(browser, 'moderator');
      const dp = await userContext(browser, d1.user);
      try {
        await test.step('K opens P: the support line; K\'s API cancel is refused 409', async () => {
          await openCustomerOrder(page, p, 'SUPPORT');
          await expectCancelState(page, 'SUPPORT');
          await expectRefusal(await cancelApi.customer(kAuth, p.orderId));
        });

        await test.step('M cancels P with a reason: "Order cancelled.", Cancelled, the History line with the reason as text', async () => {
          await openDispatchDetail(m.page, p);
          const staff = staffCancelUi(m.page);
          await expect(staff.cancelAction).toBeVisible();
          await expectStaffDetailResponse(await staffCancelInPage(m.page, reason), storedOrderOf(p.trackingNumber), { id: p.orderId });
          await expect(staff.cancelled).toBeVisible();
          const detail = await openDispatchDetail(m.page, p);
          expectCancelledHistory(detail, { byCustomer: false, actor: m.user.username, note: reason });
          await expect(staff.statusChip('CANCELLED')).toBeVisible();
          await staff.open(staff.history);
          await expect(staff.noteLine(detail.history.at(-1)!.at, m.user.username, reason)).toBeVisible();
          await expect(staff.cancelAction).toHaveCount(0);
          await expect(staff.confirm).toHaveCount(0);
        });

        await test.step('K reloads P: Cancelled, never the reason', async () => {
          await openCustomerOrder(page, p, 'NONE');
          expect(holdsAny(await detailUi(page).main.innerText(), [reason]), 'no reason on the customer page').toBe(false);
        });

        await test.step('D1 opens My deliveries: P is on no tab', async () => {
          const delivery = deliveryUi(dp.page);
          expect((await delivery.open()).items.map((item) => item.trackingNumber)).not.toContain(p.trackingNumber);
          expect((await delivery.selectTab('READY_FOR_DELIVERY')).items.map((item) => item.trackingNumber))
            .not.toContain(p.trackingNumber);
        });

        await test.step('K cancels FP (API); its list row and detail show Cancelled and no Pending review chip; FP2 keeps its chip', async () => {
          await expectCancelledDetail(await cancelApi.customer(kAuth, fp.orderId), fp);
          const queue = queueUi(m.page);
          await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
          await queue.showRow(fp.trackingNumber, 'ALL');
          await expect(queue.statusCell(fp.trackingNumber)).toHaveText(staffOrdersCopy.status.CANCELLED);
          await expect(queue.reviewCell(fp.trackingNumber)).not.toContainText(staffOrdersCopy.review.PENDING);
          await queue.showRow(fp2.trackingNumber, 'ALL');
          await expect(queue.reviewCell(fp2.trackingNumber), 'positive control').toContainText(staffOrdersCopy.review.PENDING);
          await openDispatchDetail(m.page, fp, { review: 'PENDING' });
          const staff = staffCancelUi(m.page);
          await expect(staff.statusChip('CANCELLED')).toBeVisible();
          await expect(staff.reviewPendingChip).toHaveCount(0);
          await openDispatchDetail(m.page, fp2, { review: 'PENDING' });
          await expect(staff.reviewPendingChip, 'positive control').toBeVisible();
        });

        await test.step('SQL: one READY→CANCELLED row by M with the reason; one ORDER_CANCELLED; money and assignments unchanged', async () => {
          expect(cancellationRow(p.trackingNumber)).toMatchObject({
            fromStatus: 'READY_FOR_DELIVERY', actor: m.user.username, byCustomer: false, note: reason });
          expect(orderEventCounts(p.trackingNumber)).toEqual({ ...counts, ORDER_CANCELLED: 1 });
          expectSame(moneyFingerprint(p.trackingNumber), money, 'the money is unchanged');
          expectSame(assignmentRows(p.trackingNumber), assignments, 'the assignment rows are unchanged');
        });
      } finally {
        await dp.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-38-05 a stale customer page is refused', () => {
  test('E2E-38-05 Ready after opening, and a cutoff change after opening, are refused with a reload and a notice',
    t5('@regression'), async ({ page, actors, api }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Stale cancel');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const adm = await apiStaff(api, 'ADMIN');
      const d1 = await deliveryPerson(api);
      const p1 = await plainOrder(api, k, products);
      await confirmOrder(mod.session, p1);
      const p2 = await plainOrder(api, k, products);
      await confirmOrder(mod.session, p2);
      const p3 = await plainOrder(api, k, products);
      await signInWithCart(page, k);
      const ui = cancelUi(page);

      /** Confirms the cancel on the open page and checks the refusal, the reload, the notice and that nothing was written. */
      const expectStaleRefusal = async (order: FixtureOrder, status: 'READY_FOR_DELIVERY' | 'CONFIRMED') => {
        const version = orderVersion(order.trackingNumber);
        const events = statusEvents(order.trackingNumber);
        const reread = detailResponseWhere(page);
        await expectRefusal(await cancelInPage(page, isCustomerCancelRequest));
        expect((await reread).status(), 'the page reloads the Order').toBe(200);
        await expect(ui.changed).toBeVisible();
        await expect(ui.chip(status)).toBeVisible();
        await expectCancelState(page, 'SUPPORT');
        expect(orderVersion(order.trackingNumber), 'the version is unchanged').toBe(version);
        expectSame(statusEvents(order.trackingNumber), events, 'no status row was written');
      };

      await test.step('(a) K opens Confirmed P1; M marks it ready; K confirms: 409, reload, support line, notice', async () => {
        await openCustomerOrder(page, p1, 'SELF_SERVICE');
        await expectCancelState(page, 'SELF_SERVICE');
        await readyOrder(mod.session, p1, d1);
        await expectStaleRefusal(p1, 'READY_FOR_DELIVERY');
      });

      await test.step('(b) K opens Confirmed P2; the cutoff becomes Confirmed; K confirms: 409, reload, notice', async () => {
        await openCustomerOrder(page, p2, 'SELF_SERVICE');
        await expectCancelState(page, 'SELF_SERVICE');
        await withCutoff(adm.session, 'CONFIRMED', () => expectStaleRefusal(p2, 'CONFIRMED'));
      });

      await test.step('positive control: K cancels Placed P3', async () => {
        await openCustomerOrder(page, p3, 'SELF_SERVICE');
        await expectCancelledDetail(await cancelInPage(page, isCustomerCancelRequest), p3);
        await expect(ui.cancelled).toBeVisible();
      });
    });
});

test.describe('E2E-38-06 an invalid support reason is refused', () => {
  test('E2E-38-06 an empty reason shows a linked inline error and sends nothing; 501 characters are 400; a valid reason works',
    t5(), async ({ browser, actors, api }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Cancel reason');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const p = await readyOrder(mod.session, await plainOrder(api, k, products), d1);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const recorded = recordPage(m.page);
      try {
        const staff = staffCancelUi(m.page);
        await test.step('M submits an empty reason: an inline error linked by aria-describedby, no request', async () => {
          await openDispatchDetail(m.page, p);
          await staff.cancelAction.click();
          await expect(staff.cancelHeading).toBeVisible();
          await expect(staff.counter(0)).toBeVisible();
          await staff.confirmCancel.click();
          await expect(staff.reason).toHaveAttribute('aria-invalid', 'true');
          const required = staffCancelCopy.reasonProblem(noteProblem('')!);
          const ids = (await staff.reason.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
          expect(ids.length > 0, 'the reason has a description').toBe(true);
          const described: string[] = [];
          for (const id of ids) {
            const element = m.page.locator(`[id="${id}"]`);
            if (await element.isVisible()) described.push((await element.innerText()).trim());
          }
          expect(described, 'a visible description is the empty-reason error, not only the counter').toContain(required);
          await expect(staff.reason).toHaveAccessibleDescription(new RegExp(required.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')));
          await recorded.settled();
          expect(cancelCalls(recorded), 'no cancel request').toBe(0);
          await staff.keep.click();
          await expect(staff.cancelDialog).toBeHidden();
        });

        await test.step('a 501-character reason through the API is 400; P is still Ready with the Cancel control', async () => {
          await expectStaffError(await cancelApi.staff(mSession, p.orderId, orderVersion(p.trackingNumber), 'r'.repeat(501)),
            400, 'INVALID_REQUEST');
          const detail = await openDispatchDetail(m.page, p);
          expect(detail.status).toBe('READY_FOR_DELIVERY');
          await expect(staff.cancelAction).toBeVisible();
          expect(cancellationRow(p.trackingNumber), 'nothing written').toBeNull();
        });

        await test.step('positive control: a valid reason is accepted', async () => {
          await expectStaffDetailResponse(await staffCancelInPage(m.page, syntheticCancelReason()),
            storedOrderOf(p.trackingNumber), { id: p.orderId });
          await expect(staff.cancelled).toBeVisible();
        });
      } finally {
        await mSession.dispose();
        await m.context.close();
      }
    });
});

test.describe('E2E-38-07 wrong actors see no controls', () => {
  test('E2E-38-07 Moderator and DeliveryPerson get no cutoff control; K2 gets not found; the guest sees only G1',
    t5('@security', '@cross-08-38', '@cross-32-38'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Cancel actors');
      const k = await registerThroughApi(api);
      const k2 = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const p = await plainOrder(api, k, products);
      const g1 = await guestReviewOrder(playwright, 'plain', products);
      const g2 = await guestReviewOrder(playwright, 'plain', products);
      const m = await staffContext(browser, 'moderator');
      const dp = await userContext(browser, d1.user);
      const other = await userContext(browser, k2);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      const a = await staffContext(browser, 'admin');
      try {
        await test.step('M opens Store settings: the Admin-only refusal, no cutoff control', async () => {
          await settledGoto(m.page, cancellationRoutes.settingsPage);
          await expect(cutoffUi(m.page).accessDenied).toBeVisible();
          await expect(cutoffUi(m.page).radios).toHaveCount(0);
        });

        await test.step('D1 opens the settings page and a staff Order URL: the existing redirect to /account, no control', async () => {
          await settledGoto(dp.page, cancellationRoutes.settingsPage);
          await expectAccountRedirect(dp.page);
          await expect(cutoffUi(dp.page).radios).toHaveCount(0);
          await expect(cutoffUi(dp.page).save).toHaveCount(0);
          await settledGoto(dp.page, staffOrderRoutes.detailPage(p.orderId));
          await expectAccountRedirect(dp.page);
          await expect(staffCancelUi(dp.page).cancelAction).toHaveCount(0);
          expect(holdsAny(await dp.page.locator('body').innerText(), [p.trackingNumber]), 'no Order data').toBe(false);
        });

        await test.step('K2 opens K\'s Order URL: the not-found page with no Order data', async () => {
          await settledGoto(other.page, orderHistoryRoutes.detailPage(p.orderId));
          await expect(detailUi(other.page).notFoundHeading).toBeVisible();
          await expect(cancelUi(other.page).action).toHaveCount(0);
          expect(holdsAny(await other.page.locator('body').innerText(), [p.trackingNumber]), 'no Order data').toBe(false);
        });

        await test.step('the guest of G1 sees only G1', async () => {
          const page = await guest.newPage();
          await settledGoto(page, guestTrackingRoutes.formPage);
          await trackOrder(page, g1.trackingNumber, g1.password);
          await expect(trackingUi(page).main.getByRole('heading', { level: 1, name: g1.trackingNumber, exact: true })).toBeVisible();
          expect(holdsAny(await page.locator('body').innerText(), [g2.trackingNumber, p.trackingNumber]), 'no other Order')
            .toBe(false);
        });

        await test.step('positive control: A sees the cutoff card', async () => {
          await openSettings(a.page);
          await expect(cutoffUi(a.page).heading).toBeVisible();
          await expect(cutoffUi(a.page).radios).toHaveCount(3);
          await expect(cutoffUi(a.page).save).toBeVisible();
        });
      } finally {
        await a.context.close();
        await guest.close();
        await other.context.close();
        await dp.context.close();
        await m.context.close();
      }
    });
});
