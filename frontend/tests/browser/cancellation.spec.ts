import { readFileSync, statSync } from 'node:fs';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { noteProblem } from '../../src/lib/noteText';
import { recordPage, storedText } from './accountRecoverySupport';
import { apiStaff } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import {
  accountCartApi, expectTargets, horizontalOverflow, loadWithAccountCart, signInWithCart, test,
} from './cartSupport';
import {
  cancelApi, cancelCopy, cancelInPage, cancellationRow, cancelUi, countCalls, cutoffAudit,
  cutoffCopy, cutoffUi, defaultCutoff, expectCancelledDetail, expectCancelledHistory, expectCancelState,
  expectCancelledTracked, expectedHistoryCells, expectRefusal, historyCells, isCustomerCancelRequest,
  isGuestCancelRequest, isStaffCancelRequest, openCustomerOrder, openDetails, openSettings, readCutoff, refundWording,
  reloadGuestView, reloadSettings, saveCutoffInPage, staffCancelCopy, staffCancelInPage, staffCancelUi,
  syntheticCancelReason, withCutoff, type CancelUi,
} from './cancellationSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placementResponseWhere, ready,
  syntheticRecipient,
} from './checkoutSupport';
import { expectTracker } from './deliveryOutcomeSupport';
import {
  answeredWhere, assignmentRows, confirmOrder, deliveryPerson, deliveryUi, openDispatchDetail, readyOrder, settledGoto,
  userContext,
} from './dispatchSupport';
import { guestEmailSettingsUi } from './guestPasswordEmailSupport';
import { guestOrderRoutes, guestOrdersUi } from './guestOrdersSupport';
import { expectTracked, guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import {
  flaggedOrder, guestReviewOrder, moneyFingerprint, plainOrder, seedReviewProducts, type FixtureOrder,
} from './manualReviewSupport';
import {
  customerStatusText, detailResponseWhere, detailUi, expectSame, historyUi, holdsAny, openOrdersFromAccount,
  orderHistoryRoutes,
} from './orderHistorySupport';
import { accentColour, encodedForms, ProfileApi } from './profileSupport';
import {
  expectStaffDetailResponse, expectStaffError, orderEventCounts, orderVersion, queueUi, staffOrderRoutes,
  staffOrdersCopy, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, injection, watchForInjection } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, frontendUrl } from './testApi';

/**
 * Order cancellation (Customer, guest, staff and the cutoff setting) against the real jar, PostgreSQL and the built Next
 * server. Staff queues are global, so each case names its Orders by Tracking Number. Copy comes from `messages/en.json`
 * through `cancellationSupport`. The cutoff is global: every change runs inside `withCutoff`. No bare `page.reload()` or
 * `page.goto()`: `openCustomerOrder`, `reloadGuestView`, `openDispatchDetail`, `openSettings` and `settledGoto` wait
 * first. No Tracking Number, id, password, recipient or reason is written to a title or message.
 */

/** The number of cancel commands `recorded` saw (any route). */
function cancelCalls(recorded: ReturnType<typeof recordPage>): number {
  return recorded.calls.filter((call) => call.method === 'POST' && /\/cancel$/.test(call.path)).length;
}

test('E2E-38-01 a Customer cancels an Order once and it stays cancelled', {
  tag: ['@t38', '@t38-T5', '@t38-T7', '@smoke', '@regression', '@cross-25-38', '@cross-33-38', '@cross-34-38'],
}, async ({ page, browser, actors, api }) => {
  test.setTimeout(240_000);
  const admin = await actors('admin');
  const products = await seedReviewProducts(admin, 'Cancel journey');
  const k = await registerThroughApi(api);
  const k2 = await registerThroughApi(api);
  const adm = await apiStaff(api, 'ADMIN');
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

  await test.step('another Customer\'s cancel is 404; the Admin reads the default cutoff', async () => {
    await expectStaffError(await cancelApi.customer(ProfileApi.forUser(api, k2), p.orderId), 404, 'NOT_FOUND');
    expect((await readCutoff(adm.session)).cutoff, 'the cutoff').toBe(defaultCutoff);
  });

  await test.step('SQL: one PLACED→CANCELLED customer row; one ORDER_CANCELLED; money unchanged', async () => {
    expect(cancellationRow(p.trackingNumber)).toMatchObject({ fromStatus: 'PLACED', actor: null, byCustomer: true, note: null });
    expect(orderEventCounts(p.trackingNumber), 'one ORDER_CANCELLED outbox row')
      .toEqual({ ...counts, ORDER_CANCELLED: 1 });
    expectSame(moneyFingerprint(p.trackingNumber), money, 'no refund, payment or collection work');
  });
});

test('E2E-38-02 a guest sees Confirmed without a staff name, cancels, and is sent to support once Ready', {
  tag: ['@t38', '@t38-T5', '@t34', '@t34-T6', '@regression', '@cross-30-38', '@cross-40-38', '@cross-44-38',
    '@cross-30-34'],
}, async ({ browser, actors, api, playwright }) => {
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
      const tracked = await expectTracked(await trackOrder(page, g1.trackingNumber, g1.password),
        storedOrderOf(g1.trackingNumber), g1.placedAt);
      expect(tracked.status, 'the tracked Order answer').toBe('CONFIRMED');
      expect(JSON.stringify(tracked).includes(mod.user.username), 'no staff identity in the answer').toBe(false);
      await expect(ui.chip('CONFIRMED')).toBeVisible();
      await expect(page.locator('main'), 'no staff identity on the page').not.toContainText(mod.user.username);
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

test('E2E-38-03 an Admin changes the cutoff and open Orders follow at once without being changed', {
  tag: ['@t38', '@t38-T5', '@t38-T6', '@regression', '@cross-32-38', '@cross-33-38', '@cross-40-38', '@cross-41-38'],
}, async ({ browser, actors, api }) => {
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
      const snapshot = () => [p1, p2].map((order) => ({
        version: orderVersion(order.trackingNumber),
        events: statusEvents(order.trackingNumber),
        outbox: orderEventCounts(order.trackingNumber),
      }));
      const unchanged = snapshot();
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
        expect(snapshot(), 'no other Order changed status, version, history or outbox').toEqual(unchanged);
      });
    });
  } finally {
    await customer.context.close();
    await dp.context.close();
    await a.context.close();
  }
});

/** The Order and cutoff routes whose every answer is `no-store`. */
const orderAnswer = /^\/api\/(staff\/orders|user\/me\/orders|guest-orders|admin\/settings\/cancellation-cutoff)(\/|$)/;

/** Records the path and `Cache-Control` of every Order answer any page of `contexts` receives. */
function recordOrderCaching(contexts: BrowserContext[]): { path: string; cacheControl: string | undefined }[] {
  const answers: { path: string; cacheControl: string | undefined }[] = [];
  for (const context of contexts) {
    context.on('response', (response) => {
      const url = new URL(response.url());
      if (response.request().method() === 'OPTIONS' || !orderAnswer.test(url.pathname)) return;
      answers.push({ path: url.pathname, cacheControl: response.headers()['cache-control'] });
    });
  }
  return answers;
}

test('E2E-38-04 staff cancel a Ready Order with a reason that only staff can read', {
  tag: ['@t38', '@t38-T5', '@t38-T6', '@security', '@cross-26-38', '@cross-34-38', '@cross-40-38'],
}, async ({ page, browser, actors, api, playwright }) => {
  test.setTimeout(360_000);
  const logOffset = statSync(apiLogPath).size;
  const admin = await actors('admin');
  const products = await seedReviewProducts(admin, 'Support cancel');
  const k = await registerThroughApi(api);
  const kAuth = ProfileApi.forUser(api, k);
  const mod = await apiStaff(api, 'MODERATOR');
  const d1 = await deliveryPerson(api);
  const [rk, rg] = [syntheticRecipient(), syntheticRecipient()];
  const p = await readyOrder(mod.session, await plainOrder(api, k, products, rk), d1);
  const g = await guestReviewOrder(playwright, 'plain', products, rg);
  await readyOrder(mod.session, g, d1);
  const fp = await flaggedOrder(api, k, products);
  const fp2 = await flaggedOrder(api, k, products);
  const money = moneyFingerprint(p.trackingNumber);
  const assignments = assignmentRows(p.trackingNumber);
  const counts = orderEventCounts(p.trackingNumber);
  const reason = `${injection.categoryName} ${syntheticCancelReason()}`;
  const customerRecorded = recordPage(page);
  const m = await staffContext(browser, 'moderator');
  const dp = await userContext(browser, d1.user);
  const guest = await browser.newContext({ baseURL: frontendUrl });
  const staffRecorded = recordPage(m.page);
  const watch = watchForInjection(m.page);
  const caching = recordOrderCaching([m.context, page.context(), guest]);
  const titles: string[] = [];
  const stored: string[] = [];
  const keep = async (shown: Page) => { titles.push(await shown.title()); stored.push(await storedText(shown)); };
  try {
    let requestId = '';
    const gPage = await guest.newPage();
    const guestRecorded = recordPage(gPage);
    const staff = staffCancelUi(m.page);
    await signInWithCart(page, k);

    await test.step('K opens P: the support line; K\'s API cancel is refused 409', async () => {
      await openCustomerOrder(page, p, 'SUPPORT');
      await expectCancelState(page, 'SUPPORT');
      await expectRefusal(await cancelApi.customer(kAuth, p.orderId));
    });

    await test.step('M submits an empty reason: an inline error linked by aria-describedby, no request, nothing written', async () => {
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
      await staffRecorded.settled();
      expect(cancelCalls(staffRecorded), 'no cancel request').toBe(0);
      await staff.keep.click();
      await expect(staff.cancelDialog).toBeHidden();
      expect(cancellationRow(p.trackingNumber), 'nothing written').toBeNull();
    });

    await test.step('M cancels P and G with a markup reason: "Order cancelled.", Cancelled, the History shows it as literal text', async () => {
      for (const order of [p, g]) {
        await openDispatchDetail(m.page, order);
        await expect(staff.cancelAction).toBeVisible();
        const answer = await staffCancelInPage(m.page, reason);
        requestId = answer.headers()['x-request-id'] ?? requestId;
        expect(answer.headers()['cache-control'], 'the cancel answer is no-store').toBe('no-store');
        await expectStaffDetailResponse(answer, storedOrderOf(order.trackingNumber), { id: order.orderId });
        await expect(staff.cancelled).toBeVisible();
        const detail = await openDispatchDetail(m.page, order);
        expectCancelledHistory(detail, { byCustomer: false, actor: m.user.username, note: reason });
        await expect(staff.statusChip('CANCELLED')).toBeVisible();
        await staff.open(staff.history);
        await expect(staff.noteLine(detail.history.at(-1)!.at, m.user.username, reason)).toBeVisible();
        await expect(staff.history).toContainText(reason);
        await expect(staff.cancelAction).toHaveCount(0);
        await expect(staff.confirm).toHaveCount(0);
        await keep(m.page);
      }
      await watch.assertInert();
    });

    await test.step('K reloads P and the guest tracks G: Cancelled, never the reason', async () => {
      await openCustomerOrder(page, p, 'NONE');
      expect(holdsAny(await detailUi(page).main.innerText(), [reason]), 'no reason on the customer page').toBe(false);
      await keep(page);
      await settledGoto(gPage, guestTrackingRoutes.formPage);
      await trackOrder(gPage, g.trackingNumber, g.password);
      await expect(cancelUi(gPage).chip('CANCELLED')).toBeVisible();
      expect(holdsAny(await gPage.locator('main').innerText(), [reason]), 'no reason for the guest').toBe(false);
      await keep(gPage);
      await customerRecorded.settled();
      await guestRecorded.settled();
      for (const recorded of [customerRecorded, guestRecorded]) {
        expect(recorded.calls.some((call) => call.text !== ''), 'positive control: answers were recorded').toBe(true);
        expect(holdsAny(recorded.calls.map((call) => call.text).join('\n'), encodedForms(reason)),
          'no customer or guest answer holds the reason').toBe(false);
      }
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

    const values = [p.trackingNumber, g.trackingNumber, rk.recipientName, rk.mobile, rk.addressLine, rg.recipientName,
      rg.mobile, rg.addressLine, g.password, reason].flatMap(encodedForms);
    await test.step('no value in a URL, title, stored text or console line; every Order answer no-store', async () => {
      await staffRecorded.settled();
      await customerRecorded.settled();
      const all = [staffRecorded, customerRecorded, guestRecorded];
      expect(holdsAny(all.flatMap((recorded) => recorded.urls).join('\n'), values), 'no value in a URL').toBe(false);
      expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
      expect(holdsAny(stored.join('\n'), values), 'no value in storage or cookies').toBe(false);
      expect(holdsAny(all.flatMap((recorded) => recorded.console).join('\n'), values), 'no value in the console').toBe(false);
      expect(caching.length > 0, 'positive control: Order answers were recorded').toBe(true);
      for (const answer of caching) expect(answer.cacheControl, 'every Order and settings answer is no-store').toBe('no-store');
    });

    await test.step('the API log holds the status line and none of the values', async () => {
      let slice = '';
      await expect.poll(() => {
        slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
        return hasStatusLog(slice, requestId, 200);
      }, { message: 'the API log has the cancel status line', timeout: 10_000 }).toBe(true);
      expect(holdsAny(slice, values), 'the log holds no Order value, password or reason').toBe(false);
    });
  } finally {
    await guest.close();
    await dp.context.close();
    await m.context.close();
  }
});

test('E2E-38-05 a Customer cancels on a page opened before the Order passed the cutoff', {
  tag: ['@chrome-only', '@t38', '@t38-T5', '@regression'],
}, async ({ page, actors, api }) => {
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

test('E2E-38-21 customer, guest and staff cancel and the cutoff card by keyboard, laid out at 375 and 1280 px', {
  tag: ['@t38', '@t38-T7', '@a11y', '@compat'],
}, async ({ page, browser, actors, api, playwright }) => {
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
