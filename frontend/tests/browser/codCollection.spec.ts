import { readFileSync, statSync } from 'node:fs';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { formatDateTime, recordPage, storedText } from './accountRecoverySupport';
import { ApiSession } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { accountCartApi, expectTargets, horizontalOverflow, loadWithAccountCart, signInWithCart, test } from './cartSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placementResponseWhere, ready,
  syntheticRecipient,
} from './checkoutSupport';
import {
  collectedExpectation, collectedOrder, collectionApi, collectionCopy, collectionResponseWhere, collectionRows,
  collectionTotal, collectionUi, countCollectionCommands, deliveredAt, dhakaInput, dispatchedAt, expectCollectionAnswer,
  expectRecordRequestBody, minuteFloor, moneyDifference, moneySum, moneyTimes, openCollectionDetail, queueTabOrder,
  recordBody, syntheticCollectionNote, syntheticVoidReason, voidResponseWhere,
} from './codCollectionSupport';
import {
  deliveredOrder, dispatchedSnapshot, expectCustomerOrder, expectGuestView, expectOutcomeResponse, failedOrder, outcomeApi,
  outcomeKeysIn, outcomeUi, outOrder,
} from './deliveryOutcomeSupport';
import { deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { guestOrderRoutes, guestOrdersUi } from './guestOrdersSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { guestReviewOrder, moneyFingerprint, plainOrder, seedReviewProducts, type FixtureOrder } from './manualReviewSupport';
import { expectSame, holdsAny } from './orderHistorySupport';
import { accentColour, encodedForms } from './profileSupport';
import { refundCheck, refundRequestUi, type RefundEntryExpectation } from './refundSupport';
import {
  expectStaffDetailResponse, expectStaffError, findInQueue, orderEventCounts, orderVersion, queueUi,
  staffDetailResponseWhere, staffOrderRoutes, staffOrdersCopy, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, injection, watchForInjection } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, frontendUrl } from './testApi';

/**
 * Recording and voiding Cash on Delivery collections against the real jar, PostgreSQL and the built Next server. Staff
 * queues are global, so each case names its Orders by Tracking Number; each DeliveryPerson is fresh. No Tracking Number,
 * Order id, password, recipient, amount, note or reason is written to a title or message. No bare `page.reload()` or
 * `page.goto()`: `collectionUi`, `outcomeUi`, `queueUi`, `openCollectionDetail` and `settledGoto` wait first.
 */

/** `encodedForms` plus the JSON-escaped form, so markup is still found in an answer body or a log line. */
const scanForms = (value: string): string[] => [...encodedForms(value), JSON.stringify(value).slice(1, -1)];

/** The Order routes whose every answer is `no-store`. */
const orderAnswer = /^\/api\/(delivery\/orders|staff\/orders|user\/me\/orders|guest-orders)(\/|$)/;
const widths = [375, 1280] as const;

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

/** Waits for the status line of `requestId` and returns the log since `offset` without its timestamps. */
async function logSince(offset: number, requestId: string): Promise<string> {
  let slice = '';
  await expect.poll(() => {
    slice = completeLogLines(readFileSync(apiLogPath).subarray(offset).toString('utf8'));
    return hasStatusLog(slice, requestId, 200);
  }, { message: 'the API log has the record status line', timeout: 10_000 }).toBe(true);
  // The record time is not a value: an amount such as 43.56 can match a timestamp's seconds (13:46:43.563Z).
  return slice.replace(/"@timestamp":"[^"]*"/g, '');
}

/** The `aria-describedby` of `field` names the element `alert`. */
async function expectDescribedBy(field: Locator, alert: Locator, what: string): Promise<void> {
  const id = await alert.first().getAttribute('id');
  expect(id !== null && id !== '', `${what}: the alert has an id`).toBe(true);
  await expect(field, `${what}: the field is described by the alert`)
    .toHaveAttribute('aria-describedby', new RegExp(`(^|\\s)${id}(\\s|$)`));
}

/** What a collection must never change: the accepted money, the dispatched snapshot, the history and the notices. */
function untouched(trackingNumber: string) {
  return {
    accepted: moneyFingerprint(trackingNumber).accepted, snapshot: dispatchedSnapshot(trackingNumber),
    events: statusEvents(trackingNumber), notices: orderEventCounts(trackingNumber),
  };
}

function expectUntouched(trackingNumber: string, before: ReturnType<typeof untouched>): void {
  const now = untouched(trackingNumber);
  expectSame(now.accepted, before.accepted, 'the accepted money is unchanged');
  expectSame(now.snapshot, before.snapshot, 'the dispatched snapshot is unchanged');
  expect(now.events, 'the status history is unchanged').toEqual(before.events);
  expect(now.notices, 'the notices are unchanged').toEqual(before.notices);
}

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

test('E2E-42-01 D1 delivers without a cash field; M finds the Order under Cash to record, records it and it persists',
  {
    tag: ['@t42', '@t42-T5', '@t42-T7', '@smoke', '@regression', '@security', '@cross-08-42', '@cross-25-42',
      '@cross-26-42', '@cross-33-42', '@cross-34-42', '@cross-40-42', '@cross-41-42'],
  }, async ({ page, browser, actors, api }) => {
    test.setTimeout(420_000);
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Collection journey');
    const k = await registerThroughApi(api);
    await accountCartApi(api, k).seed([{ productId: products.plain.id, quantity: 2 }]);
    const d1 = await deliveryPerson(api);
    const kRecorded = recordPage(page);

    let trackingNumber = '';
    let placedAt = '';
    await test.step('K checks out a plain product in the browser', async () => {
      const ui = checkoutUi(page);
      await signInWithCart(page, k);
      await loadWithAccountCart(page, () => settledGoto(page, checkoutPath));
      await ready(ui, { account: true });
      await fillRecipient(ui, syntheticRecipient());
      const answered = placementResponseWhere(page);
      await ui.placeOrder.click();
      const placed = await expectPlacementResponse(await answered, { status: 201, guest: false });
      trackingNumber = placed.order.trackingNumber;
      placedAt = placed.order.placedAt;
      await expect(ui.placedHeading).toBeVisible();
    });
    const placedP: FixtureOrder = { trackingNumber, orderId: orderIdOf(trackingNumber), placedAt };

    const m = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(m.user);
    const p = await outOrder(mSession, placedP, d1);
    const dp = await userContext(browser, d1.user);
    const totalBefore = collectionTotal();
    const moneyBefore = moneyFingerprint(p.trackingNumber);
    try {
      await test.step('D1\'s Confirm delivery dialog has no cash field and sends only the version; no row, no money moved', async () => {
        const delivery = outcomeUi(dp.page);
        await delivery.openFromAccount();
        const version = orderVersion(p.trackingNumber);
        await delivery.openDelivered(p.trackingNumber);
        await expect(delivery.deliveredFields, 'no cash field').toHaveCount(0);
        await expect(delivery.deliveredDialog).not.toContainText(/cash|amount|collected|৳/i);
        await delivery.deliveredBack.click();
        const outcome = await delivery.deliver(p.trackingNumber);
        expect(JSON.parse(outcome.answer.request().postData() ?? 'null'), 'the body is exactly the version').toEqual({ version });
        await expectOutcomeResponse(outcome.answer, { id: p.orderId, status: 'DELIVERED', version: orderVersion(p.trackingNumber) });
        expectSame(collectionTotal(), totalBefore, 'delivery wrote no collection');
        expect(collectionRows(p.trackingNumber).length, 'no row for the Order').toBe(0);
        expectSame(moneyFingerprint(p.trackingNumber), moneyBefore, 'delivery moved no money');
        expect(await findInQueue(mSession, p.trackingNumber, 'CASH_TO_RECORD'), 'Delivered and uncollected: due').not.toBeNull();
      });

      await test.step('D1 opening the staff detail is sent to /account', async () => {
        await settledGoto(dp.page, staffOrderRoutes.detailPage(p.orderId));
        await expect(dp.page, 'sent to the account page').toHaveURL('/account');
      });
    } finally {
      await dp.context.close();
    }

    const before = untouched(p.trackingNumber);
    const stored = storedOrderOf(p.trackingNumber);
    const payable = stored.originalTotal;
    const collection = collectionUi(m.page);
    try {
      await test.step('M opens Cash to record, finds the Order on the page the API reports and opens it', async () => {
        const queue = queueUi(m.page);
        await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
        await queue.selectTab('CASH_TO_RECORD');
        await expect(queue.caption).toHaveText(staffOrdersCopy.caption.CASH_TO_RECORD);
        const hit = await findInQueue(mSession, p.trackingNumber, 'CASH_TO_RECORD');
        expect(hit, 'P is listed under Cash to record').not.toBeNull();
        const shown = await queue.showRow(p.trackingNumber, 'CASH_TO_RECORD');
        expect(shown.pageIndex, 'on the page the API reports').toBe(hit!.pageIndex);
        await expect(queue.statusCell(p.trackingNumber)).toHaveText(staffOrdersCopy.status.DELIVERED);
        const opened = staffDetailResponseWhere(m.page);
        await queue.rowLink(p.trackingNumber).click();
        const detail = await expectStaffDetailResponse(await opened, stored,
          { id: p.orderId, version: orderVersion(p.trackingNumber) });
        expect(detail.payment.state, 'nothing collected yet').toBe('NOT_COLLECTED');
      });

      await test.step('the header offers Record cash collected as the primary action; the Payment shows the total and 0.00 collected', async () => {
        await expect(collection.recordButton).toBeVisible();
        await expect(collection.recordButton).toHaveClass(/btn-primary/);
        await expect(collection.chip('NOT_COLLECTED'), 'the chip is closed-state text').toBeVisible();
        await collection.openPayment();
        await collection.expectRow(collectionCopy.orderTotal, payable);
        await collection.expectRow(collectionCopy.collected, '0.00');
        await collection.expectNoRow(collectionCopy.more);
        await collection.expectNoRow(collectionCopy.less);
        await expect(collection.voidButton, 'nothing to void').toHaveCount(0);
      });

      let recordedAt = '';
      await test.step('M keeps the prefilled amount and time and records: "Cash collection recorded.", COD · collected', async () => {
        await collection.openRecord(p.trackingNumber);
        await expect(collection.amount, 'the amount is prefilled with the total').toHaveValue(payable);
        await expect(collection.receivedAt, 'the time is prefilled with the Delivered minute')
          .toHaveValue(dhakaInput(deliveredAt(p.trackingNumber)));
        await expect(collection.timeHint).toBeVisible();
        await expect(collection.noteLabel('optional'), 'an equal amount needs no note').toBeVisible();
        const answer = await collection.record();
        const body = expectRecordRequestBody(answer.request().postData());
        expect(body.amount === payable && body.note === null, 'the request carries the prefilled amount and no note').toBe(true);
        expect(body.collectedAt, 'the request carries the Delivered minute').toBe(minuteFloor(deliveredAt(p.trackingNumber)));
        const detail = await expectCollectionAnswer(answer, p,
          collectedExpectation(payable, payable, { actor: m.user.username, note: null, collectedAt: body.collectedAt }));
        recordedAt = detail.payment.collections[0].recordedAt;
        await expect(collection.recordedNotice).toBeVisible();
        await expect(collection.recordDialog).toBeHidden();
        await expect(collection.chip('COLLECTED')).toBeVisible();
        await expect(collection.recordButton, 'no primary action once collected').toHaveCount(0);
      });

      await test.step('the Payment shows the amount, no difference row and the entry with the Dhaka time and M', async () => {
        await collection.openPayment();
        await collection.expectRow(collectionCopy.orderTotal, payable);
        await collection.expectRow(collectionCopy.collected, payable);
        await collection.expectNoRow(collectionCopy.more);
        await collection.expectNoRow(collectionCopy.less);
        await expect(collection.entryLine(payable, formatDateTime(minuteFloor(deliveredAt(p.trackingNumber))), m.user.username,
          formatDateTime(recordedAt))).toBeVisible();
        await expect(collection.voidButton, 'an active collection can be voided').toBeVisible();
      });

      await test.step('P is no longer under Cash to record (API) and the state is the same after a reload', async () => {
        expect(await findInQueue(mSession, p.trackingNumber, 'CASH_TO_RECORD'), 'collected: not due').toBeNull();
        await openCollectionDetail(m.page, p, collectedExpectation(payable, payable, { actor: m.user.username }), { reload: true });
        await expect(collection.chip('COLLECTED')).toBeVisible();
        await expect(collection.recordButton).toHaveCount(0);
        await collection.openPayment();
        await collection.expectRow(collectionCopy.collected, payable);
      });

      await test.step('D1\'s record and void are 403; one row by M; the status is still Delivered', async () => {
        await expectStaffError(await collectionApi(d1.session).record(p.orderId, recordBody({
          version: orderVersion(p.trackingNumber), amount: payable, collectedAt: minuteFloor(deliveredAt(p.trackingNumber)),
        })), 403, 'ACCESS_DENIED');
        await expectStaffError(await collectionApi(d1.session).void(p.orderId,
          { version: orderVersion(p.trackingNumber), reason: syntheticVoidReason() }), 403, 'ACCESS_DENIED');
        expectSame(collectionRows(p.trackingNumber).map((row) => [row.amount, row.actor, row.voided]),
          [[payable, m.user.username, false]], 'one active row by M');
        expect(storedOrderOf(p.trackingNumber).status, 'collection does not change the status').toBe('DELIVERED');
      });
    } finally {
      await m.context.close();
    }

    const kPage = await userContext(browser, k, null);
    const kViewRecorded = recordPage(kPage.page);
    try {
      await test.step('K sees Delivered and the Paid line but no money keys, and the database holds one active row by M', async () => {
        await expectCustomerOrder(kPage.page, p, 'DELIVERED', [d1.user.username]);
        await expect(kPage.page.getByRole('main'), 'K sees the Paid line').toContainText('Paid (cash on delivery)');
        await kRecorded.settled();
        expect(kRecorded.calls.some((call) => call.text !== ''), 'positive control: K read JSON answers').toBe(true);
        const text = kRecorded.calls.map((call) => call.text).join('\n');
        expect(holdsAny(text, ['"collections"', '"payable"', '"excess"', '"collected"']), 'no payment data in an answer K read')
          .toBe(false);
        expect(kRecorded.calls.flatMap((call) => outcomeKeysIn(call.text)), 'no outcome key in an answer K read').toEqual([]);
        await kViewRecorded.settled();
        expect(kViewRecorded.calls.some((call) => call.text !== ''), 'positive control: K read the collected Order').toBe(true);
        expect(holdsAny(kViewRecorded.calls.map((call) => call.text).join('\n'), ['"collections"', '"excess"']),
          'no collection data in the collected Order K read').toBe(false);
        expectSame(collectionRows(p.trackingNumber).map((row) => [row.amount, row.actor, row.voided, row.hasRequestId]),
          [[payable, m.user.username, false, true]], 'one active row by M');
        expectSame(collectionTotal(), {
          rows: totalBefore.rows + 1, sum: moneySum(totalBefore.sum, payable),
        }, 'one more active row and its amount');
        expectUntouched(p.trackingNumber, before);
      });
    } finally {
      await kPage.context.close();
    }
  });

test('E2E-42-02 an Admin records a shortfall and an excess with notes; staff figures and guest pages are right',
  { tag: ['@t42', '@t42-T5', '@t42-T6', '@security', '@cross-30-42', '@cross-41-42', '@cross-44-42'] },
  async ({ browser, actors, api, playwright }) => {
    test.setTimeout(420_000);
    const logOffset = statSync(apiLogPath).size;
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Collection difference');
    const d1 = await deliveryPerson(api);
    const a = await staffContext(browser, 'admin');
    const aSession = await ApiSession.signIn(a.user);
    const guest = await browser.newContext({ baseURL: frontendUrl });
    const guest2 = await browser.newContext({ baseURL: frontendUrl });

    /** Out, failed, retried to the same person and delivered, all through the API. */
    const retriedDelivered = async (placed: FixtureOrder) => {
      const failed = await failedOrder(aSession, placed, d1);
      await expectStaffDetailResponse(await outcomeApi(aSession).retry(placed.orderId, failed.version, d1.id),
        storedOrderOf(placed.trackingNumber), { id: placed.orderId, version: orderVersion(placed.trackingNumber) });
      await expectOutcomeResponse(await outcomeApi(d1.session).delivered(placed.orderId, orderVersion(placed.trackingNumber)),
        { id: placed.orderId, status: 'DELIVERED', version: orderVersion(placed.trackingNumber) });
      return placed;
    };
    const [rg, rg2] = [syntheticRecipient(), syntheticRecipient()];
    const gPlaced = await guestReviewOrder(playwright, 'plain', products, rg);
    const g2Placed = await guestReviewOrder(playwright, 'plain', products, rg2);
    const g = await retriedDelivered(gPlaced);
    const g2 = await retriedDelivered(g2Placed);
    const payable = storedOrderOf(g.trackingNumber).originalTotal;
    const payable2 = storedOrderOf(g2.trackingNumber).originalTotal;
    expect(BigInt(payable.replace('.', '')) > 1600n && BigInt(payable2.replace('.', '')) > 1600n,
      'the fixture totals leave room for a 16.00 shortfall').toBe(true);
    const staffRecorded = recordPage(a.page);
    const caching = recordOrderCaching([a.context, guest, guest2]);
    const titles: string[] = [];
    const stored: string[] = [];
    const keep = async (seen: Page): Promise<void> => {
      titles.push(await seen.title());
      stored.push(await storedText(seen));
    };
    const collection = collectionUi(a.page);
    try {
      let requestId = '';
      await test.step('A finds G on the staff guest-order list and opens it', async () => {
        const list = guestOrdersUi(a.page);
        await list.load(() => settledGoto(a.page, guestOrderRoutes.page));
        await list.filterBy({ trackingNumber: g.trackingNumber });
        await expect(list.statusCell(g.trackingNumber)).toHaveText(staffOrdersCopy.status.DELIVERED);
        const opened = staffDetailResponseWhere(a.page);
        await list.rowLink(g.trackingNumber).click();
        await expectStaffDetailResponse(await opened, storedOrderOf(g.trackingNumber),
          { id: g.orderId, version: orderVersion(g.trackingNumber) });
      });

      const short = moneyDifference(payable, '16.00');
      const shortNote = syntheticCollectionNote();
      const pickupMinute = minuteFloor(dispatchedAt(g.trackingNumber));
      let shortRecordedAt = '';
      await test.step('A records 16.00 less with the pickup minute and a note: the hint, the required label and the Less row', async () => {
        await collection.openRecord(g.trackingNumber);
        await expect(collection.noteLabel('optional')).toBeVisible();
        await collection.fillRecord({ amount: short, receivedAt: dhakaInput(pickupMinute) });
        await expect(collection.hint('16.00', 'less')).toBeVisible();
        await expect(collection.noteLabel('required'), 'the label switches to required').toBeVisible();
        await expect(collection.note).toHaveAttribute('aria-required', 'true');
        const answer = await collection.record({ note: shortNote });
        requestId = answer.headers()['x-request-id'] ?? '';
        expect(answer.headers()['cache-control'], 'the record answer is no-store').toBe('no-store');
        const body = expectRecordRequestBody(answer.request().postData());
        expect(body.collectedAt, 'the pickup minute, as UTC').toBe(pickupMinute);
        const detail = await expectCollectionAnswer(answer, g, collectedExpectation(payable, short,
          { actor: a.user.username, note: shortNote, collectedAt: body.collectedAt }));
        expect(detail.payment.excess === '0.00', 'a shortfall has no excess').toBe(true);
        shortRecordedAt = detail.payment.collections[0].recordedAt;
        await expect(collection.recordedNotice).toBeVisible();
        await expect(collection.chip('COLLECTED')).toBeVisible();
        await collection.openPayment();
        await collection.expectRow(collectionCopy.collected, short);
        await collection.expectRow(collectionCopy.less, '16.00');
        await collection.expectNoRow(collectionCopy.more);
        await expect(collection.entryLine(short, formatDateTime(pickupMinute), a.user.username, formatDateTime(shortRecordedAt)),
          'the entry shows the pickup minute').toBeVisible();
        await expect(collection.payment).toContainText(shortNote);
        await keep(a.page);
      });

      const excess = moneySum(payable2, '4.00');
      const excessNote = syntheticCollectionNote();
      await test.step('A records 4.00 more on G2 with the prefilled time and a note: the hint and the More row', async () => {
        const opened = staffDetailResponseWhere(a.page);
        await settledGoto(a.page, staffOrderRoutes.detailPage(g2.orderId));
        await expectStaffDetailResponse(await opened, storedOrderOf(g2.trackingNumber),
          { id: g2.orderId, version: orderVersion(g2.trackingNumber) });
        await collection.openRecord(g2.trackingNumber);
        await collection.fillRecord({ amount: excess });
        await expect(collection.hint('4.00', 'more')).toBeVisible();
        await expect(collection.noteLabel('required')).toBeVisible();
        const answer = await collection.record({ note: excessNote });
        const detail = await expectCollectionAnswer(answer, g2,
          collectedExpectation(payable2, excess, { actor: a.user.username, note: excessNote }));
        expect(detail.payment.excess === '4.00', 'the excess is shown by the API').toBe(true);
        await collection.openPayment();
        await collection.expectRow(collectionCopy.collected, excess);
        await collection.expectRow(collectionCopy.more, '4.00');
        await collection.expectNoRow(collectionCopy.less);
        await keep(a.page);
      });

      await test.step('the figures persist after a reload', async () => {
        await openCollectionDetail(a.page, g2, collectedExpectation(payable2, excess, { actor: a.user.username, note: excessNote }),
          { reload: true });
        await collection.openPayment();
        await collection.expectRow(collectionCopy.more, '4.00');
        await openCollectionDetail(a.page, g, collectedExpectation(payable, short,
          { actor: a.user.username, note: shortNote, collectedAt: pickupMinute }));
        await expect(collection.chip('COLLECTED')).toBeVisible();
        await collection.openPayment();
        await collection.expectRow(collectionCopy.less, '16.00');
        await expect(collection.entryLine(short, formatDateTime(pickupMinute), a.user.username, formatDateTime(shortRecordedAt)),
          'G keeps the pickup minute after a reload').toBeVisible();
      });

      const gPage = await guest.newPage();
      const g2Page = await guest2.newPage();
      const guestRecorded = recordPage(gPage);
      const guest2Recorded = recordPage(g2Page);
      const paidLine = (amount: string) => `৳${Number(amount).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
      await test.step('the guest of G sees the Paid line, no collection or excess figures and no note', async () => {
        await settledGoto(gPage, guestTrackingRoutes.formPage);
        await trackOrder(gPage, g.trackingNumber, gPlaced.password);
        await expect(gPage.getByRole('main'), 'the guest sees the Paid line and no collection or excess figures').toContainText('Paid (cash on delivery)');
        await expect(gPage.getByRole('main')).not.toContainText(/collected|excess|cash received/i);
        expect(holdsAny(await gPage.getByRole('main').innerText(), [shortNote, excessNote]), 'and no note').toBe(false);
        await keep(gPage);
      });

      await test.step('the guest of G2 sees the excess refund request without a reason, and no note or staff name', async () => {
        await settledGoto(g2Page, guestTrackingRoutes.formPage);
        await trackOrder(g2Page, g2.trackingNumber, g2Placed.password);
        await expectGuestView(g2Page, 'DELIVERED', [excessNote, a.user.username, rg2.recipientName]);
        const refund = refundRequestUi(g2Page);
        await expect(refund.chipRequested, 'the excess opened a refund request the guest sees').toBeVisible();
        await expect(refund.anyYourReason, 'an excess request has no customer reason').toHaveCount(0);
        await expect(g2Page.getByRole('main'), 'the Paid line shows the active collection').toContainText(paidLine(excess));
        await keep(g2Page);
      });

      const values = [g.trackingNumber, g2.trackingNumber, rg.recipientName, rg.mobile, rg.addressLine, rg2.recipientName,
        rg2.mobile, rg2.addressLine, gPlaced.password, g2Placed.password, shortNote, excessNote, short, excess]
        .flatMap(scanForms);
      await test.step('no note or collection key in a guest answer; no value in a URL, title, storage or console', async () => {
        await staffRecorded.settled();
        await guestRecorded.settled();
        await guest2Recorded.settled();
        for (const recorded of [guestRecorded, guest2Recorded]) {
          expect(recorded.calls.some((call) => call.path === guestTrackingRoutes.current && call.status === 200),
            'positive control: the guest read its Order').toBe(true);
          expect(holdsAny(recorded.calls.map((call) => call.text).join('\n'),
            [...scanForms(shortNote), ...scanForms(excessNote), '"collections"', '"excess"']),
          'no answer a guest read holds a note or collection keys').toBe(false);
        }
        const all = [staffRecorded, guestRecorded, guest2Recorded];
        expect(holdsAny(all.flatMap((recorded) => recorded.urls).join('\n'), values), 'no value in a URL').toBe(false);
        expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
        expect(holdsAny(stored.join('\n'), values), 'no value in storage or cookies').toBe(false);
        expect(holdsAny(all.flatMap((recorded) => recorded.console).join('\n'), values), 'no value in the console').toBe(false);
        expect(caching.length > 0, 'positive control: Order answers were recorded').toBe(true);
        for (const answer of caching) expect(answer.cacheControl, 'every Order answer is no-store').toBe('no-store');
      });

      await test.step('the API log holds the record status line and none of the values', async () => {
        expect(holdsAny(await logSince(logOffset, requestId), values), 'the log holds no Order value, password, amount or note')
          .toBe(false);
      });
    } finally {
      await guest2.close();
      await guest.close();
      await a.context.close();
    }
  });

test('E2E-42-06 M records ten times the total, A voids it and records the right amount; only the active entry counts',
  { tag: ['@t42', '@t42-T5', '@t42-T6', '@security'] }, async ({ browser, actors, api }) => {
    test.setTimeout(420_000);
    const logOffset = statSync(apiLogPath).size;
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Collection correction');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const a = await staffContext(browser, 'admin');
    const mSession = await ApiSession.signIn(m.user);
    const rk = syntheticRecipient({ addressLine: `${injection.categoryName} Road 7` });
    const p = await deliveredOrder(mSession, await plainOrder(api, k, products, rk), d1);
    const payable = storedOrderOf(p.trackingNumber).originalTotal;
    const mistaken = moneyTimes(payable, 10);
    const difference = moneyDifference(mistaken, payable);
    const note = `${injection.categoryName} ${syntheticCollectionNote()}`;
    const reason = `${injection.categoryName} ${syntheticVoidReason()}`;
    const totalBefore = collectionTotal();
    const kPage = await userContext(browser, k, null);
    const mRecorded = recordPage(m.page);
    const aRecorded = recordPage(a.page);
    const customerRecorded = recordPage(kPage.page);
    const caching = recordOrderCaching([m.context, a.context, kPage.context]);
    const mWatch = watchForInjection(m.page);
    const aWatch = watchForInjection(a.page);
    const titles: string[] = [];
    const stored: string[] = [];
    const keep = async (seen: Page): Promise<void> => {
      titles.push(await seen.title());
      stored.push(await storedText(seen));
    };
    const mCollection = collectionUi(m.page);
    const aCollection = collectionUi(a.page);
    const aCommands = countCollectionCommands(a.page);
    let voidedAt = '';
    // The excess record opens a pending excess request; A's void withdraws it and keeps it.
    const withdrawn: RefundEntryExpectation = {
      source: 'COLLECTION_EXCESS', state: 'WITHDRAWN', requestedAmount: difference, decidedBy: a.user.username,
    };
    try {
      let requestId = '';
      await test.step('M records ten times the total with a markup note: "more", the note as text and P leaves Cash to record', async () => {
        await openCollectionDetail(m.page, p);
        await mCollection.openRecord(p.trackingNumber);
        await mCollection.fillRecord({ amount: mistaken });
        await expect(mCollection.hint(difference, 'more')).toBeVisible();
        const answer = await mCollection.record({ note });
        requestId = answer.headers()['x-request-id'] ?? '';
        expect(answer.headers()['cache-control'], 'the record answer is no-store').toBe('no-store');
        expectRecordRequestBody(answer.request().postData());
        await expectCollectionAnswer(answer, p, collectedExpectation(payable, mistaken, { actor: m.user.username, note }));
        expect(await findInQueue(mSession, p.trackingNumber, 'CASH_TO_RECORD'), 'collected: not due').toBeNull();
        await mCollection.openPayment();
        await expect(mCollection.payment).toContainText(note);
        await mWatch.assertInert();
        await keep(m.page);
      });

      await test.step('A opens it: an empty reason is refused inline with no request; with a markup reason the void is announced', async () => {
        const detail = await openCollectionDetail(a.page, p,
          collectedExpectation(payable, mistaken, { actor: m.user.username, note }));
        expect(detail.payment.excess === difference, 'the mistaken excess is shown').toBe(true);
        await aCollection.openPayment();
        await aCollection.openVoid();
        await aCollection.voidSubmit.click();
        await expect(aCollection.voidAlerts, 'an empty reason is refused inline').toBeVisible();
        await expectDescribedBy(aCollection.reason, aCollection.voidAlerts, 'the empty reason');
        expect(aCommands.sent('void'), 'no void request for an empty reason').toBe(0);
        const answer = await aCollection.void(reason);
        expect(answer.headers()['cache-control'], 'the void answer is no-store').toBe('no-store');
        const voided = await expectCollectionAnswer(answer, p,
          { entries: 1, voided: 1, refund: refundCheck({ refundable: '0.00', refunds: [withdrawn] }) });
        voidedAt = voided.payment.collections[0].voidedAt!;
        await expect(aCollection.voidedNotice).toBeVisible();
        await expect(aCollection.voidDialog).toBeHidden();
      });

      await test.step('the Payment reads not collected, the primary action is back and the voided entry is under Earlier records', async () => {
        await expect(aCollection.chip('NOT_COLLECTED')).toBeVisible();
        await expect(aCollection.recordButton).toBeVisible();
        await expect(aCollection.voidButton).toHaveCount(0);
        await aCollection.openPayment();
        await aCollection.expectRow(collectionCopy.collected, '0.00');
        await aCollection.expectNoRow(collectionCopy.more);
        await aCollection.open(aCollection.earlier);
        await expect(aCollection.voidedLine(formatDateTime(voidedAt), a.user.username, reason)).toBeVisible();
        await expect(aCollection.earlier, 'the reason is text').toContainText(reason);
        await aWatch.assertInert();
        expect(await findInQueue(mSession, p.trackingNumber, 'CASH_TO_RECORD'), 'due again').not.toBeNull();
        await keep(a.page);
      });

      await test.step('A records the right amount: one active entry by A, one voided entry by M kept, and only the total counted', async () => {
        await aCollection.openRecord(p.trackingNumber);
        const answer = await aCollection.record();
        await expectCollectionAnswer(answer, p, collectedExpectation(payable, payable,
          { entries: 2, voided: 1, actor: a.user.username, refund: refundCheck({ refundable: payable, refunds: [withdrawn] }) }));
        await expect(aCollection.chip('COLLECTED')).toBeVisible();
        await aCollection.openPayment();
        await aCollection.expectRow(collectionCopy.collected, payable);
        await aCollection.open(aCollection.earlier);
        await expect(aCollection.voidedLine(formatDateTime(voidedAt), a.user.username, reason)).toBeVisible();
        expectSame(collectionRows(p.trackingNumber).map((row) => [row.amount, row.actor, row.voided, row.voidedBy]), [
          [mistaken, m.user.username, true, a.user.username], [payable, a.user.username, false, null]], 'oldest first: the voided mistake, then the active record');
        expectSame(collectionTotal(), {
          rows: totalBefore.rows + 1, sum: moneySum(totalBefore.sum, payable),
        }, 'only the active amount is counted');
        expect(await findInQueue(mSession, p.trackingNumber, 'CASH_TO_RECORD'), 'collected again: not due').toBeNull();
      });

      await test.step('after a reload the re-recorded state persists: collected by A, the voided entry kept', async () => {
        await openCollectionDetail(a.page, p,
          collectedExpectation(payable, payable,
            { entries: 2, voided: 1, actor: a.user.username, refund: refundCheck({ refundable: payable, refunds: [withdrawn] }) }),
          { reload: true });
        await expect(aCollection.chip('COLLECTED')).toBeVisible();
        await expect(aCollection.recordButton, 'no primary action once collected').toHaveCount(0);
        await aCollection.openPayment();
        await aCollection.expectRow(collectionCopy.collected, payable);
        await aCollection.open(aCollection.earlier);
        await expect(aCollection.voidedLine(formatDateTime(voidedAt), a.user.username, reason)).toBeVisible();
        expect(await findInQueue(mSession, p.trackingNumber, 'CASH_TO_RECORD'), 'still not due after the reload').toBeNull();
        await aWatch.assertInert();
        await keep(a.page);
      });

      await test.step('K sees Delivered and the Paid line but never the note, the reason, the voided amount or a staff name', async () => {
        await expectCustomerOrder(kPage.page, p, 'DELIVERED', [note, reason, mistaken, m.user.username, a.user.username]);
        await keep(kPage.page);
        await customerRecorded.settled();
        expect(customerRecorded.calls.some((call) => call.status === 200), 'positive control: K read its Order').toBe(true);
        expect(holdsAny(customerRecorded.calls.map((call) => call.text).join('\n'),
          [...scanForms(note), ...scanForms(reason), mistaken, '"collections"', '"excess"']),
        'no answer K read holds the note, reason, voided amount or collection keys').toBe(false);
      });

      const values = [p.trackingNumber, rk.recipientName, rk.mobile, rk.addressLine, k.email, note, reason, mistaken]
        .flatMap(scanForms);
      await test.step('no value in a URL, title, stored text or console line of M, A or K; every Order answer no-store', async () => {
        await mRecorded.settled();
        await aRecorded.settled();
        const all = [mRecorded, aRecorded, customerRecorded];
        expect(holdsAny(all.flatMap((recorded) => recorded.urls).join('\n'), values), 'no value in a URL').toBe(false);
        expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
        expect(holdsAny(stored.join('\n'), values), 'no value in storage or cookies').toBe(false);
        expect(holdsAny(all.flatMap((recorded) => recorded.console).join('\n'), values), 'no value in the console').toBe(false);
        const commands = [...mRecorded.calls, ...aRecorded.calls]
          .filter((call) => call.method === 'POST' && /\/collection(\/void)?$/.test(call.path));
        expect(commands.length > 0, 'positive control: collection answers were recorded').toBe(true);
        for (const call of commands) expect(call.status, 'the collection commands were accepted').toBe(200);
        expect(caching.length > commands.length, 'positive control: Order reads were recorded').toBe(true);
        for (const answer of caching) {
          expect(answer.cacheControl, `an ${answer.path.match(orderAnswer)?.[1]} answer is no-store`).toBe('no-store');
        }
      });

      await test.step('the API log holds the record status line and none of the values', async () => {
        expect(holdsAny(await logSince(logOffset, requestId), values), 'the log holds no Order value, amount, note or reason')
          .toBe(false);
      });
    } finally {
      await kPage.context.close();
      await a.context.close();
      await m.context.close();
    }
  });

test('E2E-42-11 A records first; the old page of M is refused and shows the collection of A; one entry exists',
  { tag: ['@chrome-only', '@t42', '@t42-T6', '@concurrency'] }, async ({ browser, actors, api }) => {
    test.setTimeout(360_000);
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Collection stale');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const a = await staffContext(browser, 'admin');
    const mSession = await ApiSession.signIn(m.user);
    const p = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
    const payable = storedOrderOf(p.trackingNumber).originalTotal;
    const mCollection = collectionUi(m.page);
    const aCollection = collectionUi(a.page);
    const total = collectionTotal();
    try {
      await test.step('M and A both open delivered P with the primary action', async () => {
        await openCollectionDetail(m.page, p);
        await openCollectionDetail(a.page, p);
        await expect(mCollection.recordButton).toBeVisible();
        await expect(aCollection.recordButton).toBeVisible();
      });

      await test.step('A records the total and sees "Cash collection recorded."', async () => {
        await aCollection.openRecord(p.trackingNumber);
        await expectCollectionAnswer(await aCollection.record(), p,
          collectedExpectation(payable, payable, { actor: a.user.username }));
        await expect(aCollection.recordedNotice).toBeVisible();
      });

      const version = orderVersion(p.trackingNumber);
      await test.step('M\'s stale page records a different amount with a note: 409, the page reloads with the stale alert and A\'s entry', async () => {
        await mCollection.openRecord(p.trackingNumber);
        const amount = moneySum(payable, '2.00');
        await mCollection.fillRecord({ amount });
        const answer = await mCollection.record({ note: syntheticCollectionNote() });
        expect(answer.status(), 'the stale record is refused').toBe(409);
        await expect(mCollection.stale).toBeVisible();
        await expect(mCollection.recordDialog, 'the dialog closed on 409').toBeHidden();
        await expect(mCollection.chip('COLLECTED')).toBeVisible();
        await expect(mCollection.recordButton, 'no primary action once collected').toHaveCount(0);
        await mCollection.openPayment();
        await mCollection.expectRow(collectionCopy.collected, payable);
        await expect(mCollection.anyEntryLine).toContainText(a.user.username);
        expect(await mCollection.anyEntryLine.count(), 'one entry on the page').toBe(1);
      });

      await test.step('the database holds exactly A\'s row and the version A set', async () => {
        expectSame(collectionRows(p.trackingNumber).map((row) => [row.amount, row.actor, row.voided]), [[payable, a.user.username, false]], 'one row, A\'s');
        expect(orderVersion(p.trackingNumber), 'the refused record did not bump the version').toBe(version);
        expectSame(collectionTotal(), {
          rows: total.rows + 1, sum: moneySum(total.sum, payable),
        }, 'one more active row and A\'s amount');
      });
    } finally {
      await a.context.close();
      await m.context.close();
    }
  });

test('E2E-42-21 record and void work by keyboard, with labels, announcements, 44 px targets and no overflow',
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
        await expect(collection.hint('1.00', 'less'), 'the difference hint is shown').toBeVisible();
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
        await tabTo(m.page, collection.note, 12);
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
        await tabTo(m.page, collection.reason, 12);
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
