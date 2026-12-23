import { readFileSync, statSync } from 'node:fs';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { formatDateTime, holdNext, loseFirstResponse, recordPage, storedText } from './accountRecoverySupport';
import { apiStaff } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { accountCartApi, expectTargets, horizontalOverflow, loadWithAccountCart, signInWithCart, test } from './cartSupport';
import { openCustomerOrder } from './cancellationSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placementResponseWhere, ready,
  syntheticRecipient,
} from './checkoutSupport';
import {
  answeredWhere, cashPattern, deliveryItems, deliveryPerson, deliveryUi, expectDeliveryItem, openDispatchDetail,
  pickUpInPage, readyOrder, settledGoto, userContext,
} from './dispatchSupport';
import { guestOrderRoutes, guestOrdersUi } from './guestOrdersSupport';
import {
  expectTrackedOrder, guestTrackingRoutes, isCurrentRequest, trackOrder, trackingResponseWhere,
} from './guestTrackingSupport';
import { contentsRevision, historyLine, moneyFingerprint, reviewUi, type FixtureOrder } from './manualReviewSupport';
import { detailUi, expectSame, historyUi, holdsAny, openOrdersFromAccount } from './orderHistorySupport';
import { accentColour, encodedForms } from './profileSupport';
import {
  accountRevisionOrder, approveRevisedInPage, contentsCopy, contentsUi, countRevisionCalls, expectedRevisedTotals,
  expectRevisedCustomerView, expectRevisionRefusal, expectTotalsLine, guestRevisionOrder, isRevisionRequest, reviseCopy,
  reviseInPage, reviseResponseWhere, reviseUi, revisedLinesUi, revisedOrder, revisedOutboxCount,
  revisionLines, revisionRows, seedRevisionProducts, storedRevisionNumber, syntheticAgreementNote, takaRegExp,
  type RevisionProducts,
} from './revisionSupport';
import {
  expectStaffDetailResponse, expectStaffError, orderVersion, queueUi, staffDetailResponseWhere, staffOrderRoutes,
  staffOrdersCopy, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, injection, watchForInjection } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, frontendUrl } from './testApi';

/**
 * Support-agreed reductions of an Order against the real jar, PostgreSQL and the built Next server. Staff queues are
 * global, so each case names its Orders by Tracking Number. No Tracking Number, id, password, recipient, product or note
 * is written to a title or message. Line numbers are `pack` 1 and `plain` 2 of `threePack` and `twoPackOnePlain`, and
 * `flagged` 1 and `pack` 2 of `flaggedTwoPackTwo`. No bare `page.reload()` or `page.goto()` on the Order pages:
 * `openCustomerOrder`, `openDispatchDetail` and `settledGoto` wait first.
 */

/** `encodedForms` plus the JSON-escaped form, so markup is still found in an answer body or a log line. */
const scanForms = (value: string): string[] => [...encodedForms(value), JSON.stringify(value).slice(1, -1)];

/** The Order routes whose every answer is `no-store`. */
const orderAnswer = /^\/api\/(staff\/orders|user\/me\/orders|guest-orders)(\/|$)/;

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

/** The product names of `threePack` and `twoPackOnePlain` Orders, in line order. */
const packAndPlain = (products: RevisionProducts) => [products.pack.name, products.plain.name];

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

/** Whether `locator` or any element inside it is struck through. */
function isStruck(locator: Locator): Promise<boolean> {
  return locator.first().evaluate((element) => [element, ...element.querySelectorAll('*')]
    .some((node) => getComputedStyle(node).textDecorationLine.includes('line-through')));
}

test('E2E-39-01 M reduces a pack with a note; staff and K see the same new total after a reload; the note stays with staff',
  {
    tag: ['@t39', '@t39-T5', '@t39-T6', '@t39-T7', '@smoke', '@regression', '@security', '@cross-25-39', '@cross-33-39',
      '@cross-34-39'],
  }, async ({ page, browser, actors, api }) => {
    test.setTimeout(300_000);
    const logOffset = statSync(apiLogPath).size;
    const admin = await actors('admin');
    const products = await seedRevisionProducts(admin, 'Revise journey');
    const k = await registerThroughApi(api);
    await accountCartApi(api, k).seed(revisionLines('threePack', products));
    const rk = syntheticRecipient();

    let p: FixtureOrder = { trackingNumber: '', orderId: '', placedAt: '' };
    await test.step('K checks out pack x 3 and plain x 1 in the browser', async () => {
      const ui = checkoutUi(page);
      await signInWithCart(page, k);
      await loadWithAccountCart(page, () => settledGoto(page, checkoutPath));
      await ready(ui, { account: true });
      await fillRecipient(ui, rk);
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
    const note = `${injection.categoryName} ${syntheticAgreementNote()}`;
    const m = await staffContext(browser, 'moderator');
    const staffRecorded = recordPage(m.page);
    const customerRecorded = recordPage(page);
    const watch = watchForInjection(m.page);
    const caching = recordOrderCaching([m.context, page.context()]);
    const titles: string[] = [];
    const storage: string[] = [];
    const keep = async (seen: Page): Promise<void> => {
      titles.push(await seen.title());
      storage.push(await storedText(seen));
    };
    try {
      const ui = reviseUi(m.page);
      let requestId = '';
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
        const answer = await answered;
        requestId = answer.headers()['x-request-id'] ?? '';
        expect(answer.headers()['cache-control'], 'the revision answer is no-store').toBe('no-store');
        await expectStaffDetailResponse(answer, stored,
          { id: p.orderId, version: orderVersion(p.trackingNumber), revised: { revisions: 1, quantities: [2, 1] } });
        await expect(ui.revised).toBeVisible();
        await openDispatchDetail(m.page, p, { revised: { revisions: 1, quantities: [2, 1] } });
      });

      await test.step('Current and Original tabs, the totals and the History entry with the markup note as literal text', async () => {
        const contents = contentsUi(m.page);
        await expect(contents.currentTab(2)).toHaveAttribute('aria-selected', 'true');
        await expect(contents.changeText(products.pack.name, 3, 2)).toBeVisible();
        await expectTotalsLine(m.page, contentsCopy.currentTotal, figures.total);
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
        await expect(ui.history).toContainText(note);
        await watch.assertInert();
        await keep(m.page);
      });

      await test.step('K opens the Order after a reload: pack x 2, Originally, Total to pay, no actor and no note; the list total', async () => {
        await openCustomerOrder(page, p, 'SELF_SERVICE', { quantities: [2, 1] });
        await expectRevisedCustomerView(page, { names: packAndPlain(products), originals: [3, 1], quantities: [2, 1],
          figures, forbidden: [m.user.username, note] });
        expect(holdsAny(await detailUi(page).main.innerText(), [note, m.user.username]), 'no note or actor for K')
          .toBe(false);
        await keep(page);
        await settledGoto(page, '/account');
        await openOrdersFromAccount(page);
        await expect(historyUi(page).row(p.trackingNumber)).toContainText(takaRegExp(figures.total));
        await keep(page);
      });

      await test.step('SQL: one revision record, one ORDER_REVISED, the accepted snapshot and money unchanged', async () => {
        expect(revisionRows(p.trackingNumber)).toHaveLength(1);
        expect(storedRevisionNumber(p.trackingNumber)).toBe(2);
        expect(revisedOutboxCount(p.trackingNumber)).toBe(1);
        expectSame(moneyFingerprint(p.trackingNumber), money, 'the accepted snapshot and money are unchanged');
      });

      const values = [p.trackingNumber, rk.recipientName, rk.mobile, rk.addressLine, note, products.pack.name,
        products.plain.name].flatMap(scanForms);
      await test.step('no note in K\'s answers; no value in a URL, title, storage or console; every answer no-store', async () => {
        await staffRecorded.settled();
        await customerRecorded.settled();
        expect(customerRecorded.calls.some((call) => call.text !== ''), 'positive control: K read answers').toBe(true);
        expect(holdsAny(customerRecorded.calls.map((call) => call.text).join('\n'), [...scanForms(note), m.user.username]),
          'no customer answer holds the note or the actor').toBe(false);
        const all = [staffRecorded, customerRecorded];
        expect(holdsAny(all.flatMap((recorded) => recorded.urls).join('\n'), values), 'no value in a URL').toBe(false);
        expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
        expect(holdsAny(storage.join('\n'), values), 'no value in storage or cookies').toBe(false);
        expect(holdsAny(all.flatMap((recorded) => recorded.console).join('\n'), values), 'no value in the console').toBe(false);
        expect(caching.length > 0, 'positive control: Order answers were recorded').toBe(true);
        for (const answer of caching) expect(answer.cacheControl, 'every Order answer is no-store').toBe('no-store');
      });

      await test.step('the API log holds the status line and none of the values', async () => {
        let slice = '';
        await expect.poll(() => {
          slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
          return hasStatusLog(slice, requestId, 200);
        }, { message: 'the API log has the revision status line', timeout: 10_000 }).toBe(true);
        expect(holdsAny(slice, values), 'the log holds no Order value or note').toBe(false);
      });
    } finally {
      await m.context.close();
    }
  });

test('E2E-39-02 M removes a line of a Ready guest Order; the guest, D1 and staff agree; an old pickup card is refused',
  { tag: ['@t39', '@t39-T5', '@t39-T6', '@regression', '@security', '@cross-30-39', '@cross-40-39', '@cross-44-39'] },
  async ({ browser, actors, api, playwright }) => {
    test.setTimeout(360_000);
    const logOffset = statSync(apiLogPath).size;
    const admin = await actors('admin');
    const products = await seedRevisionProducts(admin, 'Revise guest');
    const mod = await apiStaff(api, 'MODERATOR');
    const d1 = await deliveryPerson(api);
    const rg = syntheticRecipient();
    const g1 = await guestRevisionOrder(playwright, 'twoPackOnePlain', products, rg);
    await readyOrder(mod.session, g1, d1);
    const stored = storedOrderOf(g1.trackingNumber);
    const figures = expectedRevisedTotals(stored, [2, 0]);
    const note = `${injection.categoryName} ${syntheticAgreementNote()}`;
    const m = await staffContext(browser, 'moderator');
    const guest = await browser.newContext({ baseURL: frontendUrl });
    const dp = await userContext(browser, d1.user);
    const staffRecorded = recordPage(m.page);
    const watch = watchForInjection(m.page);
    const caching = recordOrderCaching([m.context, guest]);
    const titles: string[] = [];
    const storage: string[] = [];
    const keep = async (seen: Page): Promise<void> => {
      titles.push(await seen.title());
      storage.push(await storedText(seen));
    };
    try {
      const delivery = deliveryUi(dp.page);
      const gPage = await guest.newPage();
      const guestRecorded = recordPage(gPage);
      let requestId = '';

      await test.step('D1 opens My deliveries: the Ready card of G1 is open before the change', async () => {
        await delivery.open();
        await delivery.selectTab('READY_FOR_DELIVERY');
        await expect(delivery.card(g1.trackingNumber)).toBeVisible();
      });

      await test.step('M removes plain with a markup note and reloads: struck with the Removed chip, "1 → 0", the note as text', async () => {
        await openDispatchDetail(m.page, g1);
        const answer = await reviseInPage(m.page, { [products.plain.name]: 0 }, note, 2);
        requestId = answer.headers()['x-request-id'] ?? '';
        expect(answer.headers()['cache-control'], 'the revision answer is no-store').toBe('no-store');
        await expectStaffDetailResponse(answer, stored,
          { id: g1.orderId, version: orderVersion(g1.trackingNumber), revised: { revisions: 1, quantities: [2, 0] } });
        await openDispatchDetail(m.page, g1, { revised: { revisions: 1, quantities: [2, 0] } });
        const contents = contentsUi(m.page);
        await expect(contents.removedChip(products.plain.name)).toBeVisible();
        await expect(contents.changeText(products.plain.name, 1, 0)).toBeVisible();
        const ui = reviseUi(m.page);
        await ui.open(ui.history);
        await expect(ui.history).toContainText(note);
        await watch.assertInert();
        await keep(m.page);
      });

      await test.step('D1 presses Picked up on the old card: refused with the changed notice, no pickup row', async () => {
        const events = statusEvents(g1.trackingNumber);
        await expectStaffError(await pickUpInPage(dp.page, g1.trackingNumber), 409, 'STALE_UPDATE');
        await expect(delivery.changed).toBeVisible();
        expectSame(statusEvents(g1.trackingNumber), events, 'no pickup row was written');
      });

      await test.step('D1 reloads: only pack x 2 and the cash to collect is the revised payable', async () => {
        await delivery.reload();
        const listed = await delivery.selectTab('READY_FOR_DELIVERY');
        const item = listed.items.find((entry) => entry.trackingNumber === g1.trackingNumber);
        expect(item, 'G1 is on D1\'s Ready list').toBeDefined();
        expectDeliveryItem(item, { stored, id: g1.orderId, status: 'READY_FOR_DELIVERY', revised: { quantities: [2, 0] } });
        await expect(delivery.card(g1.trackingNumber)).toContainText(cashPattern(figures.total));
        await delivery.productsSummary(g1.trackingNumber).click();
        await expect(delivery.products(g1.trackingNumber)).toContainText(products.pack.name);
        await expect(delivery.products(g1.trackingNumber)).not.toContainText(products.plain.name);
      });

      await test.step('the guest signs in with the unchanged password: plain removed, the total revised, no note; same after a reload', async () => {
        await settledGoto(gPage, guestTrackingRoutes.formPage);
        const answered = await trackOrder(gPage, g1.trackingNumber, g1.password);
        expect(answered.current?.status(), 'the same password still works').toBe(200);
        expectTrackedOrder(await answered.current!.json(), stored,
          { placedAt: g1.placedAt, cancellation: 'SUPPORT', quantities: [2, 0] });
        const view = { names: packAndPlain(products), originals: [2, 1], quantities: [2, 0], figures,
          forbidden: [note, m.user.username] };
        await expectRevisedCustomerView(gPage, view);
        const reread = trackingResponseWhere(gPage, isCurrentRequest);
        await gPage.reload();
        expect((await reread).status(), 'the read after the reload').toBe(200);
        await expectRevisedCustomerView(gPage, view);
        expect(holdsAny(await gPage.locator('main').innerText(), [note, m.user.username]), 'no note or actor for the guest')
          .toBe(false);
        await keep(gPage);
      });

      await test.step('the staff guest-order list shows G1 Ready with the revised total', async () => {
        const list = guestOrdersUi(m.page);
        await list.load(() => settledGoto(m.page, guestOrderRoutes.page));
        await list.filterBy({ trackingNumber: g1.trackingNumber });
        await expect(list.statusCell(g1.trackingNumber)).toHaveText(staffOrdersCopy.status.READY_FOR_DELIVERY);
        await expect(list.totalCell(g1.trackingNumber)).toContainText(takaRegExp(figures.total));
      });

      const values = [g1.trackingNumber, rg.recipientName, rg.mobile, rg.addressLine, g1.password, note,
        products.pack.name, products.plain.name].flatMap(scanForms);
      await test.step('no note in the guest\'s answers; no value in a URL, title, storage or console; every answer no-store', async () => {
        await staffRecorded.settled();
        await guestRecorded.settled();
        expect(guestRecorded.calls.some((call) => call.text !== ''), 'positive control: the guest read answers').toBe(true);
        expect(holdsAny(guestRecorded.calls.map((call) => call.text).join('\n'), [...scanForms(note), m.user.username]),
          'no guest answer holds the note or the actor').toBe(false);
        const all = [staffRecorded, guestRecorded];
        expect(holdsAny(all.flatMap((recorded) => recorded.urls).join('\n'), values), 'no value in a URL').toBe(false);
        expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
        expect(holdsAny(storage.join('\n'), values), 'no value in storage or cookies').toBe(false);
        expect(holdsAny(all.flatMap((recorded) => recorded.console).join('\n'), values), 'no value in the console').toBe(false);
        expect(caching.length > 0, 'positive control: Order answers were recorded').toBe(true);
        for (const answer of caching) expect(answer.cacheControl, 'every Order answer is no-store').toBe('no-store');
      });

      await test.step('the API log holds the status line and none of the values', async () => {
        let slice = '';
        await expect.poll(() => {
          slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
          return hasStatusLog(slice, requestId, 200);
        }, { message: 'the API log has the revision status line', timeout: 10_000 }).toBe(true);
        expect(holdsAny(slice, values), 'the log holds no Order value, password or note').toBe(false);
      });
    } finally {
      await dp.context.close();
      await guest.close();
      await m.context.close();
    }
  });

test('E2E-39-03 lowering a flagged Product sends a Ready Order back to review; D1 cannot pick up until it is approved',
  { tag: ['@chrome-only', '@t39', '@t39-T5', '@cross-37-39', '@cross-40-39'] }, async ({ browser, actors, api }) => {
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

test('E2E-39-05 another revision or a pickup comes first; the save is refused, the page reloads and a new save works',
  { tag: ['@chrome-only', '@t39', '@t39-T5', '@t39-T6', '@regression', '@cross-40-39'] },
  async ({ browser, actors, api }) => {
    test.setTimeout(360_000);
    const admin = await actors('admin');
    const products = await seedRevisionProducts(admin, 'Revise stale');
    const k = await registerThroughApi(api);
    const m2 = await apiStaff(api, 'MODERATOR');
    const d1 = await deliveryPerson(api);
    const p = await accountRevisionOrder(api, k, 'threePack', products);
    const p2 = await readyOrder(m2.session, await accountRevisionOrder(api, k, 'threePack', products), d1);
    const stored = storedOrderOf(p.trackingNumber);
    const m = await staffContext(browser, 'moderator');
    const dp = await userContext(browser, d1.user);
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

      await test.step('M has the dialog open on Ready P2; D1 picks it up; M saves: 409, Out for delivery, no control', async () => {
        const delivery = deliveryUi(dp.page);
        await delivery.open();
        await delivery.selectTab('READY_FOR_DELIVERY');
        await openDispatchDetail(m.page, p2);
        const reread = staffDetailResponseWhere(m.page);
        const answer = await reviseInPage(m.page, { [products.pack.name]: 2 }, syntheticAgreementNote(), 2, async () => {
          expect((await pickUpInPage(dp.page, p2.trackingNumber)).status(), 'D1 picked P2 up').toBe(200);
        });
        await expectRevisionRefusal(answer);
        const detail = await expectStaffDetailResponse(await reread, storedOrderOf(p2.trackingNumber),
          { id: p2.orderId, version: orderVersion(p2.trackingNumber) });
        expect(detail.status).toBe('OUT_FOR_DELIVERY');
        await expect(ui.staleNotice).toBeVisible();
        await expect(ui.statusChip('OUT_FOR_DELIVERY')).toBeVisible();
        await expect(ui.reduceAction).toHaveCount(0);
        expect(revisionRows(p2.trackingNumber), 'no revision record').toEqual([]);
        const item = (await deliveryItems(d1.session, 'OUT_FOR_DELIVERY'))
          .find((entry) => entry.trackingNumber === p2.trackingNumber);
        expect(item, 'P2 is on D1\'s Out list').toBeDefined();
        expectDeliveryItem(item, { stored: storedOrderOf(p2.trackingNumber), id: p2.orderId, status: 'OUT_FOR_DELIVERY' });
      });
    } finally {
      await dp.context.close();
      await m.context.close();
    }
  });

test('E2E-39-21 the revision works by keyboard, with labels, announcements, 44 px targets and no overflow',
  { tag: ['@t39', '@t39-T7', '@a11y', '@compat'] }, async ({ page, browser, actors, api, playwright }) => {
    test.setTimeout(360_000);
    const admin = await actors('admin');
    const products = await seedRevisionProducts(admin, 'Revise access');
    const k = await registerThroughApi(api);
    const mod = await apiStaff(api, 'MODERATOR');
    const p = await accountRevisionOrder(api, k, 'threePack', products);
    const dialogOrder = await accountRevisionOrder(api, k, 'threePack', products);
    const g = await guestRevisionOrder(playwright, 'twoPackOnePlain', products);
    await page.setViewportSize({ width: 375, height: 812 });
    let accent = '';
    const guest = await browser.newContext({ baseURL: frontendUrl, viewport: { width: 375, height: 812 } });
    const m = await staffContext(browser, 'moderator');
    try {
      const ui = reviseUi(m.page);
      const calls = recordPage(m.page);

      await test.step('375 px: the staff dialog has no overflow, labelled inputs and 44 px targets', async () => {
        await m.page.setViewportSize({ width: 375, height: 812 });
        accent = await accentColour(m.page);
        expect(accent, 'the accent colour is read from the site').not.toBe('rgb(0, 0, 0)');
        await openDispatchDetail(m.page, dialogOrder);
        await ui.reduceAction.click();
        await expect(ui.reviseHeading).toBeVisible();
        await expect(ui.input(products.pack.name), 'a labelled numeric text input per line').toBeVisible();
        await expect(ui.input(products.plain.name)).toBeVisible();
        await expectTargets([ui.keep, ui.close, ui.input(products.pack.name), ui.input(products.plain.name)]);
        await expectNoOverflow(m.page, 'the staff dialog at 375 px');
        await ui.keep.click();
        await expect(ui.reviseDialog).toBeHidden();
      });

      await test.step('1280 px keyboard: Reduce or remove opens a labelled, trapped dialog; Escape and the X button return focus and send nothing', async () => {
        await m.page.setViewportSize({ width: 1280, height: 900 });
        await openDispatchDetail(m.page, p);
        await expectNoOverflow(m.page, 'the staff detail');
        await tabTo(m.page, ui.reduceAction);
        expect(await outlineColour(ui.reduceAction), 'amber focus ring on Reduce or remove').toBe(accent);
        await expectTargets([ui.reduceAction]);
        await m.page.keyboard.press('Enter');
        await expect(ui.reviseHeading).toBeVisible();
        await expect(ui.reviseDialog, 'the dialog is labelled by its title').toHaveAccessibleName(/\S/);
        await expect(ui.note, 'the agreement note is labelled').toHaveAccessibleName(/\S/);
        await expect(ui.inputs, 'one labelled input per line').toHaveCount(2);
        await expectTargets([ui.keep, ui.close, ui.inputs.first(), ui.inputs.nth(1)]);
        await expectFocusTrapped(m.page, ui.reviseDialog);
        await m.page.keyboard.press('Escape');
        await expect(ui.reviseDialog).toBeHidden();
        await expect(ui.reduceAction, 'Escape returns focus to Reduce or remove').toBeFocused();
        expect(countRevisionCalls(calls), 'Escape sends nothing').toBe(0);
        await m.page.keyboard.press('Enter');
        await expect(ui.reviseHeading).toBeVisible();
        await tabTo(m.page, ui.close, 12);
        await m.page.keyboard.press('Enter');
        await expect(ui.reviseDialog).toBeHidden();
        await expect(ui.reduceAction, 'the X button returns focus to Reduce or remove').toBeFocused();
        expect(countRevisionCalls(calls), 'the X button sends nothing').toBe(0);
      });

      await test.step('keyboard: a bad quantity is announced through its description; a good one updates the polite total; Save by Enter', async () => {
        await m.page.keyboard.press('Enter');
        await expect(ui.reviseHeading).toBeVisible();
        const pack = ui.input(products.pack.name);
        await typeInto(m.page, pack, '4');
        await expect(pack).toHaveAttribute('aria-invalid', 'true');
        await expect(pack, 'the error is linked')
          .toHaveAccessibleDescription(new RegExp(reviseCopy.quantityInvalid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
        await expect(ui.anySave).toBeDisabled();
        await typeInto(m.page, pack, '2');
        const figures = expectedRevisedTotals(storedOrderOf(p.trackingNumber), [2, 1]);
        await expect(ui.newTotal(figures.total, figures.originalTotal), 'the new total is in a polite live region').toBeVisible();
        await ui.note.focus();
        await m.page.keyboard.type(syntheticAgreementNote());
        await tabTo(m.page, ui.save(2), 12);
        await expectTargets([ui.save(2)]);
        const answered = answeredWhere(m.page, isRevisionRequest);
        await m.page.keyboard.press('Enter');
        await expectStaffDetailResponse(await answered, storedOrderOf(p.trackingNumber),
          { id: p.orderId, version: orderVersion(p.trackingNumber), revised: { revisions: 1, quantities: [2, 1] } });
        await expect(ui.revised, 'announced in a polite status region').toBeVisible();
      });

      await test.step('1280 px: a removed line by text and strike; the tabs by arrow keys; no overflow with the Original tab and History', async () => {
        await revisedOrder(mod.session, p, { 2: 0 }, { from: { revisions: 1, quantities: [2, 1] } });
        await openDispatchDetail(m.page, p, { revised: { revisions: 2, quantities: [2, 0] } });
        const contents = contentsUi(m.page);
        await expect(contents.tablist).toBeVisible();
        await expect(contents.removedChip(products.plain.name), 'removed by text').toBeVisible();
        await expect(contents.changeText(products.plain.name, 1, 0)).toBeVisible();
        expect(await isStruck(contents.row(products.plain.name)), 'and by a strike, not colour alone').toBe(true);
        await expect(ui.statusChip('PLACED'), 'status as text').toBeVisible();
        await expectTargets([contents.currentTab(3), contents.originalTab]);
        await tabTo(m.page, contents.currentTab(3));
        expect(await outlineColour(contents.currentTab(3)), 'amber focus ring on the tab').toBe(accent);
        await m.page.keyboard.press('ArrowRight');
        await expect(contents.originalTab, 'ArrowRight selects Original').toHaveAttribute('aria-selected', 'true');
        await expect(contents.originalTab).toBeFocused();
        await m.page.keyboard.press('ArrowLeft');
        await expect(contents.currentTab(3), 'ArrowLeft selects Current').toHaveAttribute('aria-selected', 'true');
        await m.page.keyboard.press('ArrowRight');
        await ui.open(ui.history);
        await expectNoOverflow(m.page, 'the staff detail with the Original tab and History');
      });

      await test.step('375 px: the customer Order with a removed line and the guest view have no overflow', async () => {
        await signInWithCart(page, k);
        await openCustomerOrder(page, p, 'SELF_SERVICE', { quantities: [2, 0] });
        await expect(revisedLinesUi(page).removedLines).toHaveCount(1);
        await expectRevisedCustomerView(page, { names: [products.pack.name, products.plain.name], originals: [3, 1],
          quantities: [2, 0], figures: expectedRevisedTotals(storedOrderOf(p.trackingNumber), [2, 0]) });
        await expectNoOverflow(page, 'the customer Order with a removed line');
        await revisedOrder(mod.session, g, { 2: 0 });
        const gPage = await guest.newPage();
        await settledGoto(gPage, guestTrackingRoutes.formPage);
        await trackOrder(gPage, g.trackingNumber, g.password);
        await expect(revisedLinesUi(gPage).removedLines).toHaveCount(1);
        await expectNoOverflow(gPage, 'the guest view with a removed line');
      });
    } finally {
      await m.context.close();
      await guest.close();
    }
  });

// Goes when Ticket 70's N-39-01 test is on dev.
test('E2E-39-13 a held save sends once; a lost answer reloads showing the revision and "Your revision went through."',
  { tag: ['@t39', '@t39-T6', '@recovery'] }, async ({ browser, actors, api }) => {
    test.setTimeout(300_000);
    const admin = await actors('admin');
    const products = await seedRevisionProducts(admin, 'Revise recovery');
    const k = await registerThroughApi(api);
    const p = await accountRevisionOrder(api, k, 'threePack', products);
    const s = await accountRevisionOrder(api, k, 'threePack', products);
    const m = await staffContext(browser, 'moderator');
    try {
      const ui = reviseUi(m.page);
      await test.step('(a) a held save: Save is disabled, a double press sends one request, one record', async () => {
        const recorded = recordPage(m.page);
        await openDispatchDetail(m.page, p);
        await ui.reduceAction.click();
        await expect(ui.reviseHeading).toBeVisible();
        await ui.input(products.pack.name).fill('2');
        await ui.note.fill(syntheticAgreementNote());
        const release = await holdNext(m.page, isRevisionRequest);
        const sent = m.page.waitForRequest((request) => isRevisionRequest(new URL(request.url()), request.method()));
        await ui.save(2).dblclick();
        await sent;
        await expect(ui.anySave, 'disabled while held').toBeDisabled();
        release();
        await expect(ui.revised).toBeVisible();
        await recorded.settled();
        expect(countRevisionCalls(recorded), 'one revision request').toBe(1);
        expect(revisionRows(p.trackingNumber), 'one revision record').toHaveLength(1);
      });

      await test.step('(b) a lost answer: the page reloads showing the revised contents and the went-through notice; one record', async () => {
        const recorded = recordPage(m.page);
        const stored = storedOrderOf(s.trackingNumber);
        await openDispatchDetail(m.page, s);
        const answers = await loseFirstResponse(m.page, isRevisionRequest);
        const reread = staffDetailResponseWhere(m.page);
        await ui.reduceAction.click();
        await ui.input(products.pack.name).fill('2');
        await ui.note.fill(syntheticAgreementNote());
        await ui.save(2).click();
        const detail = await expectStaffDetailResponse(await reread, stored,
          { id: s.orderId, version: orderVersion(s.trackingNumber), revised: { revisions: 1, quantities: [2, 1] } });
        expect(detail.revisions, 'the reload shows the revision').toHaveLength(1);
        await expect(ui.reviseWentThrough).toBeVisible();
        expect(answers.map((answer) => answer.status), 'the server answered once').toEqual([200]);
        await recorded.settled();
        expect(countRevisionCalls(recorded), 'no second POST').toBe(1);
        expect(revisionRows(s.trackingNumber), 'one revision record').toHaveLength(1);
        await m.page.unrouteAll({ behavior: 'ignoreErrors' });
      });
    } finally {
      await m.context.close();
    }
  });
