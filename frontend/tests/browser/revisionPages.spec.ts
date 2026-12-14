import type { Page } from '@playwright/test';
import { formatDateTime, recordPage } from './accountRecoverySupport';
import { ApiSession, apiStaff } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { accountCartApi, loadWithAccountCart, signInWithCart, test } from './cartSupport';
import {
  cancellationRow, expectCancelledHistory, openCustomerOrder, staffCancelInPage, staffCancelUi, syntheticCancelReason,
} from './cancellationSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placementResponseWhere, ready,
  syntheticRecipient,
} from './checkoutSupport';
import {
  cashPattern, confirmOrder, deliveryPerson, deliveryUi, expectDeliveryItem, openDispatchDetail, pickUpInPage, readyOrder,
  settledGoto, userContext,
} from './dispatchSupport';
import { guestOrderRoutes, guestOrdersUi } from './guestOrdersSupport';
import {
  expectTrackedOrder, guestTrackingRoutes, isCurrentRequest, trackOrder, trackingResponseWhere,
} from './guestTrackingSupport';
import { contentsRevision, historyLine, moneyFingerprint, reviewUi, type FixtureOrder } from './manualReviewSupport';
import { expectSame, historyUi, holdsAny, openOrdersFromAccount } from './orderHistorySupport';
import {
  accountRevisionOrder, approveRevisedInPage, contentsCopy, contentsUi, countRevisionCalls, expectedRevisedTotals,
  expectRevisedCustomerView, expectRevisionRefusal, expectTotalsLine, guestRevisionOrder, reviseCopy, reviseInPage,
  reviseResponseWhere, reviseUi, revisedOrder, revisedOutboxCount, revisionApi, revisionLines, revisionRoutes,
  revisionRows, seedRevisionProducts, storedRevisionNumber, syntheticAgreementNote, takaRegExp, type RevisionProducts,
} from './revisionSupport';
import {
  expectStaffDetailResponse, expectStaffError, orderVersion, queueUi, staffDetailResponseWhere, staffOrderRoutes,
  staffOrdersCopy, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { frontendUrl } from './testApi';

/**
 * Ticket 39 T5 page specs (E2E-39-01…07): support-agreed reductions in the browser against the real jar, PostgreSQL and
 * the built Next server. Staff queues are global, so each test names its Orders by Tracking Number. Copy comes from
 * `messages/en.json` through `revisionSupport`; line numbers are `order_lines.line_number` (`pack` 1 and `plain` 2 of
 * `threePack` / `twoPackOnePlain`; `flagged` 1 and `pack` 2 of `flaggedTwoPackTwo`). No bare `page.reload()` or
 * `page.goto()`: `openCustomerOrder`, `openDispatchDetail` and `settledGoto` wait first. The page quantity labels are
 * "New quantity for {product}", the buttons "Reduce or remove" and "Save revision v{n}".
 *
 * Written test-first on 2026-12-13. Before the feature each test fails at its first positive control: the staff detail
 * has no **Reduce or remove**, the revise route answers 404 and the copy keys do not exist.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t39', '@t39-T5', ...extra] });

/** The existing refusal of a staff page for a DeliveryPerson: the rendered account page replaces it. */
async function expectAccountRedirect(page: Page): Promise<void> {
  await expect(page, 'the staff page sends a DeliveryPerson to the account page').toHaveURL('/account');
  await expect(page.getByRole('main').getByRole('heading', { level: 1 }), 'the account page rendered').toBeVisible();
}

/** The product names of `threePack` and `twoPackOnePlain` Orders, in line order. */
const packAndPlain = (products: RevisionProducts) => [products.pack.name, products.plain.name];

test.describe('E2E-39-01 staff reduce three packs to two; the customer sees it after reload', () => {
  test('E2E-39-01 M reduces pack 3 to 2 with a note; Original, History and K\'s Originally line agree; one record',
    t5('@regression', '@cross-25-39', '@cross-33-39', '@cross-34-39'), async ({ page, browser, actors, api }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedRevisionProducts(admin, 'Revise journey');
      const k = await registerThroughApi(api);
      await accountCartApi(api, k).seed(revisionLines('threePack', products));

      let p: FixtureOrder = { trackingNumber: '', orderId: '', placedAt: '' };
      await test.step('K checks out pack x 3 and plain x 1 in the browser', async () => {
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
      const stored = storedOrderOf(p.trackingNumber);
      const figures = expectedRevisedTotals(stored, [2, 1]);
      const money = moneyFingerprint(p.trackingNumber);
      const note = syntheticAgreementNote();
      const m = await staffContext(browser, 'moderator');
      try {
        const ui = reviseUi(m.page);
        await test.step('M opens P: the dialog says only reductions; Save is disabled until a quantity drops and a note is entered', async () => {
          await openDispatchDetail(m.page, p);
          await ui.reduceAction.click();
          await expect(ui.reviseHeading).toBeVisible();
          await expect(ui.intro).toBeVisible();
          await expect(ui.inputs, 'one input per line').toHaveCount(2);
          await expect(ui.save(2), 'nothing lowered and no note').toBeDisabled();
          await ui.input(products.pack.name).fill('2');
          await expect(ui.save(2), 'a quantity dropped but no note').toBeDisabled();
          await expect(ui.newTotal(figures.total, figures.originalTotal), 'the preview is the oracle total').toBeVisible();
          await ui.note.fill(note);
          await expect(ui.counter(note.length)).toBeVisible();
          await expect(ui.save(2)).toBeEnabled();
        });

        await test.step('M saves: "Order revised."; the same after a reload', async () => {
          const answered = reviseResponseWhere(m.page);
          await ui.save(2).click();
          await expectStaffDetailResponse(await answered, stored,
            { id: p.orderId, version: orderVersion(p.trackingNumber), revised: { revisions: 1, quantities: [2, 1] } });
          await expect(ui.revised).toBeVisible();
          await openDispatchDetail(m.page, p, { revised: { revisions: 1, quantities: [2, 1] } });
        });

        await test.step('Current and Original tabs, the totals and the History entry', async () => {
          const contents = contentsUi(m.page);
          await expect(contents.currentTab(2)).toHaveAttribute('aria-selected', 'true');
          await expect(contents.changeText(products.pack.name, 3, 2)).toBeVisible();
          await contents.originalTab.click();
          await expect(contents.row(products.pack.name)).toContainText(takaRegExp(figures.originalLineTotals[0]));
          await expectTotalsLine(m.page, contentsCopy.originalValue, figures.originalTotal);
          await expectTotalsLine(m.page, contentsCopy.deliveryFeeFixed, stored.deliveryFee);
          await expectTotalsLine(m.page, contentsCopy.currentTotal, figures.total);
          await ui.open(ui.history);
          const entry = ui.anyRevisionLine(2);
          await expect(entry).toBeVisible();
          await expect(entry).toContainText(m.user.username);
          await expect(entry).toContainText(products.pack.name);
          await expect(entry, 'the change is worded "3 → 2"').toContainText(contentsCopy.change(3, 2));
          const [recorded] = revisionRows(p.trackingNumber);
          await expect(entry, 'the revision time').toContainText(formatDateTime(recorded.occurredAt));
          await expect(ui.agreementLine(note)).toBeVisible();
        });

        await test.step('K opens the Order after a reload: pack x 2, Originally, Total to pay, no actor and no note; the list total', async () => {
          await openCustomerOrder(page, p, 'SELF_SERVICE', { quantities: [2, 1] });
          await expectRevisedCustomerView(page, { names: packAndPlain(products), originals: [3, 1], quantities: [2, 1],
            figures, forbidden: [m.user.username, note] });
          await settledGoto(page, '/account');
          await openOrdersFromAccount(page);
          await expect(historyUi(page).row(p.trackingNumber)).toContainText(takaRegExp(figures.total));
        });

        await test.step('SQL: one revision record, one ORDER_REVISED, the accepted snapshot and money unchanged', async () => {
          expect(revisionRows(p.trackingNumber)).toHaveLength(1);
          expect(storedRevisionNumber(p.trackingNumber)).toBe(2);
          expect(revisedOutboxCount(p.trackingNumber)).toBe(1);
          expectSame(moneyFingerprint(p.trackingNumber), money, 'the accepted snapshot and money are unchanged');
        });
      } finally {
        await m.context.close();
      }
    });
});

test.describe('E2E-39-02 remove a line from a guest Order', () => {
  test('E2E-39-02 M removes plain from Ready G1; the guest, D1 and the staff guest list agree',
    t5('@cross-30-39', '@cross-40-39', '@cross-44-39'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedRevisionProducts(admin, 'Revise guest');
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const g1 = await guestRevisionOrder(playwright, 'twoPackOnePlain', products);
      await readyOrder(mod.session, g1, d1);
      const stored = storedOrderOf(g1.trackingNumber);
      const figures = expectedRevisedTotals(stored, [2, 0]);
      const m = await staffContext(browser, 'moderator');
      const guest = await browser.newContext({ baseURL: frontendUrl });
      const dp = await userContext(browser, d1.user);
      try {
        await test.step('M removes plain with a note and reloads: struck with the Removed chip and "1 → 0"', async () => {
          await openDispatchDetail(m.page, g1);
          const answer = await reviseInPage(m.page, { [products.plain.name]: 0 }, syntheticAgreementNote(), 2);
          await expectStaffDetailResponse(answer, stored,
            { id: g1.orderId, version: orderVersion(g1.trackingNumber), revised: { revisions: 1, quantities: [2, 0] } });
          await openDispatchDetail(m.page, g1, { revised: { revisions: 1, quantities: [2, 0] } });
          const contents = contentsUi(m.page);
          await expect(contents.removedChip(products.plain.name)).toBeVisible();
          await expect(contents.changeText(products.plain.name, 1, 0)).toBeVisible();
        });

        await test.step('the guest signs in with the unchanged password: plain removed, the total revised; same after a reload', async () => {
          const page = await guest.newPage();
          await settledGoto(page, guestTrackingRoutes.formPage);
          const answered = await trackOrder(page, g1.trackingNumber, g1.password);
          expect(answered.current?.status(), 'the same password still works').toBe(200);
          expectTrackedOrder(await answered.current!.json(), stored,
            { placedAt: g1.placedAt, cancellation: 'SUPPORT', quantities: [2, 0] });
          const view = { names: packAndPlain(products), originals: [2, 1], quantities: [2, 0], figures };
          await expectRevisedCustomerView(page, view);
          const reread = trackingResponseWhere(page, isCurrentRequest);
          await page.reload();
          expect((await reread).status(), 'the read after the reload').toBe(200);
          await expectRevisedCustomerView(page, view);
        });

        await test.step('D1 opens My deliveries: only pack x 2 and the cash to collect is the revised payable', async () => {
          const delivery = deliveryUi(dp.page);
          await delivery.open();
          const listed = await delivery.selectTab('READY_FOR_DELIVERY');
          const item = listed.items.find((entry) => entry.trackingNumber === g1.trackingNumber);
          expect(item, 'G1 is on D1\'s Ready list').toBeDefined();
          expectDeliveryItem(item, { stored, id: g1.orderId, status: 'READY_FOR_DELIVERY', revised: { quantities: [2, 0] } });
          await expect(delivery.card(g1.trackingNumber)).toContainText(cashPattern(figures.total));
          await delivery.productsSummary(g1.trackingNumber).click();
          await expect(delivery.products(g1.trackingNumber)).toContainText(products.pack.name);
          await expect(delivery.products(g1.trackingNumber)).not.toContainText(products.plain.name);
        });

        await test.step('the staff guest-order list shows G1 Ready with the revised total', async () => {
          const list = guestOrdersUi(m.page);
          await list.load(() => settledGoto(m.page, guestOrderRoutes.page));
          await list.filterBy({ trackingNumber: g1.trackingNumber });
          await expect(list.statusCell(g1.trackingNumber)).toHaveText(staffOrdersCopy.status.READY_FOR_DELIVERY);
          await expect(list.totalCell(g1.trackingNumber)).toContainText(takaRegExp(figures.total));
        });
      } finally {
        await dp.context.close();
        await guest.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-39-03 a material change to a flagged Order needs review again', () => {
  test('E2E-39-03 lowering flagged sends a Ready Order back to review; D1 cannot pick up until approval; a pack-only change keeps APPROVED',
    t5('@cross-37-39', '@cross-40-39'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedRevisionProducts(admin, 'Revise review');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const flagged = await accountRevisionOrder(api, k, 'flaggedTwoPackTwo', products);
      await readyOrder(mod.session, flagged, d1, { approve: true });
      const first = await revisedOrder(mod.session, flagged, { 2: 1 }, { review: 'APPROVED' });
      const contents = contentsRevision(flagged.trackingNumber);
      const control = await accountRevisionOrder(api, k, 'flaggedTwoPackTwo', products);
      await readyOrder(mod.session, control, d1, { approve: true });
      const a = await staffContext(browser, 'admin');
      const m = await staffContext(browser, 'moderator');
      const dp = await userContext(browser, d1.user);
      try {
        const ui = reviseUi(a.page);
        const stored = storedOrderOf(flagged.trackingNumber);
        let approvedAt = '';
        await test.step('A lowers flagged 2 to 1: the dialog says review is needed again; the Order is Pending review', async () => {
          const opened = await openDispatchDetail(a.page, flagged,
            { review: 'APPROVED', revised: { revisions: 1, quantities: [2, 1] } });
          approvedAt = opened.reviews[0].at;
          const answer = await reviseInPage(a.page, { [products.flagged.name]: 1 }, syntheticAgreementNote(), 3, async () => {
            await expect(ui.reviewAgain).toBeVisible();
          });
          await expectStaffDetailResponse(answer, stored, { id: flagged.orderId, version: orderVersion(flagged.trackingNumber),
            review: 'PENDING', revised: { revisions: 2, quantities: [1, 1] } });
          await expect(ui.revised).toBeVisible();
          expect(contentsRevision(flagged.trackingNumber), 'a material change bumps contents_revision').toBe(contents + 1);
          expect(first.revisions, 'the API revision came first').toBe(1);
        });

        await test.step('M opens the Review tab and the Order: Pending chip, "Approve contents v3", the first approval kept in History', async () => {
          const queue = queueUi(m.page);
          await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
          await queue.showRow(flagged.trackingNumber, 'REVIEW');
          await openDispatchDetail(m.page, flagged, { review: 'PENDING', revised: { revisions: 2, quantities: [1, 1] } });
          const staff = reviseUi(m.page);
          await expect(staff.reviewPendingChip).toBeVisible();
          await expect(staff.approveContents(3)).toBeVisible();
          await staff.open(staff.history);
          await expect(staff.history).toContainText(historyLine('APPROVED', formatDateTime(approvedAt), mod.user.username));
        });

        await test.step('D1 reloads: the card has no Pick up button and says the order is not ready', async () => {
          const delivery = deliveryUi(dp.page);
          await delivery.open();
          await delivery.selectTab('READY_FOR_DELIVERY');
          await expect(delivery.card(flagged.trackingNumber)).toBeVisible();
          await expect(delivery.pickedUp(flagged.trackingNumber)).toHaveCount(0);
          await expect(delivery.notReady(flagged.trackingNumber)).toBeVisible();
        });

        await test.step('M approves contents v3; D1 reloads and picks up; the dispatched card has flagged x 1', async () => {
          const approved = await approveRevisedInPage(m.page, 3);
          expect(approved.status(), 'the approval').toBe(200);
          await expect(reviewUi(m.page).reviewChip('APPROVED')).toBeVisible();
          const delivery = deliveryUi(dp.page);
          await delivery.reload();
          await delivery.selectTab('READY_FOR_DELIVERY');
          await expect(delivery.pickedUp(flagged.trackingNumber)).toBeVisible();
          expect((await pickUpInPage(dp.page, flagged.trackingNumber)).status(), 'D1 picks up').toBe(200);
          const out = await delivery.selectTab('OUT_FOR_DELIVERY');
          const item = out.items.find((entry) => entry.trackingNumber === flagged.trackingNumber);
          expect(item?.lines.find((line) => line.name === products.flagged.name)?.quantity, 'flagged x 1').toBe(1);
        });

        await test.step('positive control: lowering only pack keeps APPROVED and D1 can pick it up', async () => {
          await openDispatchDetail(a.page, control, { review: 'APPROVED' });
          const answer = await reviseInPage(a.page, { [products.pack.name]: 1 }, syntheticAgreementNote(), 2);
          await expectStaffDetailResponse(answer, storedOrderOf(control.trackingNumber), { id: control.orderId,
            version: orderVersion(control.trackingNumber), review: 'APPROVED', revised: { revisions: 1, quantities: [2, 1] } });
          await expect(reviewUi(a.page).reviewChip('APPROVED')).toBeVisible();
          const delivery = deliveryUi(dp.page);
          await delivery.reload();
          await delivery.selectTab('READY_FOR_DELIVERY');
          await expect(delivery.pickedUp(control.trackingNumber)).toBeVisible();
          expect((await pickUpInPage(dp.page, control.trackingNumber)).status(), 'D1 picks up the control').toBe(200);
        });
      } finally {
        await dp.context.close();
        await m.context.close();
        await a.context.close();
      }
    });
});

test.describe('E2E-39-04 reduce to empty points to Cancel order', () => {
  test('E2E-39-04 every line at 0 shows the pointer and sends nothing; Cancel order works; no revision record',
    t5('@cross-38-39', '@cross-40-39'), async ({ page, browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedRevisionProducts(admin, 'Revise empty');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const p = await accountRevisionOrder(api, k, 'threePack', products);
      await confirmOrder(mod.session, p);
      const reason = syntheticCancelReason();
      const m = await staffContext(browser, 'moderator');
      const recorded = recordPage(m.page);
      try {
        const ui = reviseUi(m.page);
        await test.step('M sets every line to 0: the pointer to Cancel order and a disabled Save; nothing is sent', async () => {
          await openDispatchDetail(m.page, p);
          await ui.reduceAction.click();
          await expect(ui.reviseHeading).toBeVisible();
          await ui.input(products.pack.name).fill('0');
          await ui.input(products.plain.name).fill('0');
          await ui.note.fill(syntheticAgreementNote());
          await expect(ui.removeAll).toBeVisible();
          await expect(ui.anySave).toBeDisabled();
          await ui.keep.click();
          await expect(ui.reviseDialog).toBeHidden();
          await recorded.settled();
          expect(countRevisionCalls(recorded), 'no revision request').toBe(0);
        });

        await test.step('M cancels the Order with the agreement as the reason; after a reload: Cancelled and no action', async () => {
          const staff = staffCancelUi(m.page);
          await expectStaffDetailResponse(await staffCancelInPage(m.page, reason), storedOrderOf(p.trackingNumber), { id: p.orderId });
          const detail = await openDispatchDetail(m.page, p);
          expectCancelledHistory(detail, { byCustomer: false, actor: m.user.username, note: reason });
          await expect(staff.statusChip('CANCELLED')).toBeVisible();
          await expect(ui.reduceAction).toHaveCount(0);
          await expect(staff.cancelAction).toHaveCount(0);
          await expect(staff.confirm).toHaveCount(0);
          await staff.open(staff.history);
          await expect(staff.noteLine(detail.history.at(-1)!.at, m.user.username, reason)).toBeVisible();
        });

        await test.step('K reloads the Order: Cancelled; SQL holds the cancellation and no revision', async () => {
          await signInWithCart(page, k);
          await openCustomerOrder(page, p, 'NONE');
          expect(cancellationRow(p.trackingNumber)).toMatchObject({
            fromStatus: 'CONFIRMED', actor: m.user.username, byCustomer: false, note: reason });
          expect(revisionRows(p.trackingNumber), 'no revision record').toEqual([]);
          expect(storedRevisionNumber(p.trackingNumber)).toBe(1);
          expect(revisedOutboxCount(p.trackingNumber)).toBe(0);
        });
      } finally {
        await m.context.close();
      }
    });
});

test.describe('E2E-39-05 a stale staff page is refused', () => {
  test('E2E-39-05 M2 revises first; M\'s save is 409 with a reload and the stale notice; a re-save at the new version works',
    t5('@regression'), async ({ browser, actors, api }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedRevisionProducts(admin, 'Revise stale');
      const k = await registerThroughApi(api);
      const m2 = await apiStaff(api, 'MODERATOR');
      const p = await accountRevisionOrder(api, k, 'threePack', products);
      const stored = storedOrderOf(p.trackingNumber);
      const m = await staffContext(browser, 'moderator');
      try {
        const ui = reviseUi(m.page);
        await test.step('M has the dialog open; M2 revises the Order through the API; M saves: 409, reload, stale notice', async () => {
          await openDispatchDetail(m.page, p);
          const reread = staffDetailResponseWhere(m.page);
          const answer = await reviseInPage(m.page, { [products.pack.name]: 1 }, syntheticAgreementNote(), 2, async () => {
            await revisedOrder(m2.session, p, { 1: 2 });
          });
          const version = orderVersion(p.trackingNumber);
          await expectRevisionRefusal(answer);
          await expectStaffDetailResponse(await reread, stored,
            { id: p.orderId, version, revised: { revisions: 1, quantities: [2, 1] } });
          await expect(ui.staleNotice).toBeVisible();
          await expect(contentsUi(m.page).currentTab(2)).toBeVisible();
          expect(orderVersion(p.trackingNumber), 'M wrote nothing').toBe(version);
          expect(revisionRows(p.trackingNumber), 'only M2\'s record').toHaveLength(1);
        });

        await test.step('positive control: M reduces again at the refreshed version', async () => {
          const answer = await reviseInPage(m.page, { [products.pack.name]: 1 }, syntheticAgreementNote(), 3);
          await expectStaffDetailResponse(answer, stored,
            { id: p.orderId, version: orderVersion(p.trackingNumber), revised: { revisions: 2, quantities: [1, 1] } });
          await expect(ui.revised).toBeVisible();
          expect(revisionRows(p.trackingNumber)).toHaveLength(2);
        });
      } finally {
        await m.context.close();
      }
    });
});

test.describe('E2E-39-06 invalid edits are refused', () => {
  test('E2E-39-06 4 for a line of 3, 2.5 and an empty note show linked inline errors and send nothing; a valid reduction works',
    t5(), async ({ browser, actors, api }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const products = await seedRevisionProducts(admin, 'Revise invalid');
      const k = await registerThroughApi(api);
      const p = await accountRevisionOrder(api, k, 'threePack', products);
      const stored = storedOrderOf(p.trackingNumber);
      const m = await staffContext(browser, 'moderator');
      const recorded = recordPage(m.page);
      try {
        const ui = reviseUi(m.page);
        await test.step('M enters 4 for a line of 3, then 2.5: a linked inline error each; Save stays disabled', async () => {
          await openDispatchDetail(m.page, p);
          await ui.reduceAction.click();
          await expect(ui.reviseHeading).toBeVisible();
          await ui.note.fill(syntheticAgreementNote());
          const input = ui.input(products.pack.name);
          for (const value of ['4', '2.5']) {
            await input.fill(value);
            await expect(ui.quantityInvalid).toBeVisible();
            await expect(input).toHaveAttribute('aria-invalid', 'true');
            const ids = (await input.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
            expect(ids.length > 0, 'the input has a description').toBe(true);
            await expect(input, 'the error is part of the description')
              .toHaveAccessibleDescription(new RegExp(reviseCopy.quantityInvalid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
            await expect(ui.anySave).toBeDisabled();
          }
        });

        await test.step('M restores a valid quantity and empties the note: the note error is linked and Save is disabled', async () => {
          await ui.input(products.pack.name).fill('2');
          await ui.note.fill('x');
          await ui.note.fill('');
          await ui.note.blur();
          await expect(ui.noteProblem('required')).toBeVisible();
          await expect(ui.note).toHaveAttribute('aria-invalid', 'true');
          await expect(ui.note, 'the error is part of the description')
            .toHaveAccessibleDescription(new RegExp(reviseCopy.noteProblem('required').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
          await expect(ui.anySave).toBeDisabled();
          await recorded.settled();
          expect(countRevisionCalls(recorded), 'no revision request').toBe(0);
          await expect(m.page.locator('main').getByRole('button', { name: /\b(add|replace)\b/i }),
            'nothing on the page adds or replaces a Product')
            .toHaveCount(0);
        });

        await test.step('after a reload the Order is unchanged; a valid reduction is accepted', async () => {
          await openDispatchDetail(m.page, p);
          expect(revisionRows(p.trackingNumber)).toEqual([]);
          const answer = await reviseInPage(m.page, { [products.pack.name]: 2 }, syntheticAgreementNote(), 2);
          await expectStaffDetailResponse(answer, stored,
            { id: p.orderId, version: orderVersion(p.trackingNumber), revised: { revisions: 1, quantities: [2, 1] } });
          await expect(ui.revised).toBeVisible();
        });
      } finally {
        await m.context.close();
      }
    });
});

test.describe('E2E-39-07 wrong actors see no controls', () => {
  test('E2E-39-07 K, D1 and the guest see no Reduce or remove and send no revision request; M sees it',
    t5('@security', '@cross-08-39'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedRevisionProducts(admin, 'Revise actors');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const p = await accountRevisionOrder(api, k, 'threePack', products);
      const g = await guestRevisionOrder(playwright, 'twoPackOnePlain', products);
      const customer = await userContext(browser, k);
      const dp = await userContext(browser, d1.user);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      const m = await staffContext(browser, 'moderator');
      const calls = [recordPage(customer.page), recordPage(dp.page)];
      try {
        await test.step('K opens the Order: no Reduce or remove', async () => {
          await openCustomerOrder(customer.page, p, 'SELF_SERVICE');
          await expect(reviseUi(customer.page).reduceAction).toHaveCount(0);
          expect(holdsAny(await customer.page.getByRole('main').innerText(), [reviseCopy.button]), 'no staff control text')
            .toBe(false);
        });

        await test.step('D1 opens a staff Order URL: the redirect to /account and no control', async () => {
          await settledGoto(dp.page, staffOrderRoutes.detailPage(p.orderId));
          await expectAccountRedirect(dp.page);
          await expect(reviseUi(dp.page).reduceAction).toHaveCount(0);
        });

        await test.step('the guest opens the tracking view: no Reduce or remove', async () => {
          const page = await guest.newPage();
          calls.push(recordPage(page));
          await settledGoto(page, guestTrackingRoutes.formPage);
          await trackOrder(page, g.trackingNumber, g.password);
          await expect(page.getByRole('main').getByRole('heading', { level: 1, name: g.trackingNumber, exact: true })).toBeVisible();
          await expect(reviseUi(page).reduceAction).toHaveCount(0);
        });

        await test.step('no revision request from any of them; the API refuses a Customer; positive control: M sees the control', async () => {
          for (const recorded of calls) {
            await recorded.settled();
            expect(countRevisionCalls(recorded), 'no revision request').toBe(0);
          }
          const session = await ApiSession.signIn(k);
          try {
            await expectStaffError(await revisionApi(session).raw(revisionRoutes.revise(p.orderId), JSON.stringify({
              version: orderVersion(p.trackingNumber), changes: [{ line: 1, quantity: 1 }], note: syntheticAgreementNote() })),
            403, 'ACCESS_DENIED');
          } finally {
            await session.dispose();
          }
          await openDispatchDetail(m.page, p);
          await expect(reviseUi(m.page).reduceAction).toBeVisible();
        });
      } finally {
        await m.context.close();
        await guest.close();
        await dp.context.close();
        await customer.context.close();
      }
    });
});
