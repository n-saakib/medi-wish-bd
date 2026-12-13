import type { Locator } from '@playwright/test';
import { formatDateTime, recordPage } from './accountRecoverySupport';
import { apiStaff, ApiSession } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { accountCartApi, loadWithAccountCart, signInWithCart, test } from './cartSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placementResponseWhere, ready,
  syntheticRecipient,
} from './checkoutSupport';
import {
  collectedExpectation, collectionApi, collectionCopy, collectionRows, collectionTotal, collectionUi,
  countCollectionCommands, deliveredAt, dhakaInput, dispatchedAt, expectCollectionAnswer, expectRecordRequestBody,
  minuteFloor, moneyDifference, moneySum, moneyTimes, openCollectionDetail, recordBody, shiftMinutes,
  syntheticCollectionNote, syntheticVoidReason, collectedAtOf,
} from './codCollectionSupport';
import {
  deliveredOrder, dispatchedSnapshot, expectCustomerOrder, expectOutcomeResponse, failedOrder, outcomeApi, outcomeKeysIn,
  outcomeUi, outOrder, returnedOrder,
} from './deliveryOutcomeSupport';
import { deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { guestOrderRoutes, guestOrdersUi } from './guestOrdersSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { guestReviewOrder, moneyFingerprint, plainOrder, seedReviewProducts, type FixtureOrder } from './manualReviewSupport';
import { expectSame, holdsAny } from './orderHistorySupport';
import {
  expectStaffDetailResponse, expectStaleAnswer, findInQueue, orderEventCounts, orderVersion, queueUi,
  staffDetailResponseWhere, staffOrderRoutes, staffOrdersCopy, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { refundCheck, type RefundEntryExpectation } from './refundSupport';
import { registerThroughApi } from './support';
import { frontendUrl } from './testApi';

/**
 * Ticket 42 T5 page specs (E2E-42-01…06): recording cash collections in the browser against the real jar, PostgreSQL
 * and the built Next server. Staff queues are global, so each test names its Orders by Tracking Number; each
 * DeliveryPerson is fresh. No Tracking Number, Order id, password, recipient, amount, note or reason is written to a
 * title or message. No bare `page.reload()` or `page.goto()`: `collectionUi`, `outcomeUi`, `queueUi`,
 * `openCollectionDetail` and `settledGoto` wait for the network first (Ticket 40 e2e plan §4).
 *
 * Written test-first on 2026-12-10. Before the feature each test fails at its first positive control: the staff detail
 * has no **Record cash collected**, the Cash to record tab does not exist and the `collection` routes answer 404.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t42', '@t42-T5', ...extra] });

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

test.describe('E2E-42-01 the Moderator records the cash of a delivered Order', () => {
  test('E2E-42-01 K orders, D1 delivers, M finds it under Cash to record and records it; it persists and nothing else changed',
    t5('@regression', '@cross-25-42', '@cross-26-42', '@cross-33-42', '@cross-34-42', '@cross-40-42', '@cross-41-42'),
    async ({ page, browser, actors, api }) => {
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
        await test.step('D1 records the Order delivered in the browser: no collection row and no money moved', async () => {
          const delivery = outcomeUi(dp.page);
          await delivery.openFromAccount();
          const outcome = await delivery.deliver(p.trackingNumber);
          await expectOutcomeResponse(outcome.answer, { id: p.orderId, status: 'DELIVERED', version: orderVersion(p.trackingNumber) });
          expectSame(collectionTotal(), totalBefore, 'delivery wrote no collection');
          expect(collectionRows(p.trackingNumber).length, 'no row for the Order').toBe(0);
          expectSame(moneyFingerprint(p.trackingNumber), moneyBefore, 'delivery moved no money');
          expect(await findInQueue(mSession, p.trackingNumber, 'CASH_TO_RECORD'), 'Delivered and uncollected: due').not.toBeNull();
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
      } finally {
        await m.context.close();
      }

      const kPage = await userContext(browser, k, null);
      try {
        await test.step('K sees Delivered and the Paid line but no money keys, and the database holds one active row by M', async () => {
          await expectCustomerOrder(kPage.page, p, 'DELIVERED', [d1.user.username]);
          await expect(kPage.page.getByRole('main'), 'K sees the Paid line').toContainText('Paid (cash on delivery)');
          await kRecorded.settled();
          const text = kRecorded.calls.map((call) => call.text).join('\n');
          expect(holdsAny(text, ['"collections"', '"payable"', '"excess"', '"collected"']), 'no payment data in an answer K read')
            .toBe(false);
          expect(kRecorded.calls.flatMap((call) => outcomeKeysIn(call.text)), 'no outcome key in an answer K read').toEqual([]);
          expectSame(collectionRows(p.trackingNumber).map((row) => [row.amount, row.actor, row.voided, row.hasRequestId]), [[payable, m.user.username, false, true]], 'one active row by M');
          expectSame(collectionTotal(), {
            rows: totalBefore.rows + 1, sum: moneySum(totalBefore.sum, payable),
          }, 'one more active row and its amount');
          expectUntouched(p.trackingNumber, before);
        });
      } finally {
        await kPage.context.close();
      }
    });
});

test.describe('E2E-42-02 shortfall and excess', () => {
  test('E2E-42-02 an Admin records a shortfall and an excess with notes on retried guest Orders; the figures, hints and times persist',
    t5('@cross-30-42', '@cross-41-42', '@cross-44-42'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Collection difference');
      const d1 = await deliveryPerson(api);
      const a = await staffContext(browser, 'admin');
      const aSession = await ApiSession.signIn(a.user);
      const guest = await browser.newContext({ baseURL: frontendUrl });

      /** Out, failed, retried to the same person and delivered, all through the API. */
      const retriedDelivered = async (placed: FixtureOrder) => {
        const failed = await failedOrder(aSession, placed, d1);
        await expectStaffDetailResponse(await outcomeApi(aSession).retry(placed.orderId, failed.version, d1.id),
          storedOrderOf(placed.trackingNumber), { id: placed.orderId, version: orderVersion(placed.trackingNumber) });
        await expectOutcomeResponse(await outcomeApi(d1.session).delivered(placed.orderId, orderVersion(placed.trackingNumber)),
          { id: placed.orderId, status: 'DELIVERED', version: orderVersion(placed.trackingNumber) });
        return placed;
      };
      const gPlaced = await guestReviewOrder(playwright, 'plain', products);
      const g2Placed = await guestReviewOrder(playwright, 'plain', products);
      const g = await retriedDelivered(gPlaced);
      const g2 = await retriedDelivered(g2Placed);
      const payable = storedOrderOf(g.trackingNumber).originalTotal;
      const payable2 = storedOrderOf(g2.trackingNumber).originalTotal;
      expect(BigInt(payable.replace('.', '')) > 1600n && BigInt(payable2.replace('.', '')) > 1600n,
        'the fixture totals leave room for a 16.00 shortfall').toBe(true);
      const collection = collectionUi(a.page);
      try {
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
        });

        await test.step('the figures persist after a reload and the guest tracking view is unchanged', async () => {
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
          const gPage = await guest.newPage();
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          await trackOrder(gPage, g.trackingNumber, gPlaced.password);
          await expect(gPage.getByRole('main'), 'the guest sees the Paid line and no collection or excess figures').toContainText('Paid (cash on delivery)');
          await expect(gPage.getByRole('main')).not.toContainText(/collected|excess|cash received/i);
          expect(holdsAny(await gPage.getByRole('main').innerText(), [shortNote, excessNote]), 'and no note').toBe(false);
        });
      } finally {
        await guest.close();
        await a.context.close();
      }
    });
});

test.describe('E2E-42-03 only a Delivered Order can be collected', () => {
  test('E2E-42-03 Out, Returned and Delivered Orders all read "not collected"; only Delivered offers the action; Returned is 409',
    t5('@regression', '@cross-34-42', '@cross-41-42'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Collection statuses');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const out = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const returned = await returnedOrder(mSession, await plainOrder(api, k, products), d1);
      const delivered = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
      const collection = collectionUi(m.page);
      try {
        for (const [what, order, offered] of [['Out for delivery', out, false], ['Returned', returned, false],
          ['Delivered', delivered, true]] as const) {
          await test.step(`the ${what} Order reads "COD · not collected" with 0.00 collected${offered ? ' and offers the action' : ' and no action'}`, async () => {
            const detail = await openCollectionDetail(m.page, order);
            expect(detail.payment.collections, 'nothing recorded').toEqual([]);
            await expect(collection.chip('NOT_COLLECTED')).toBeVisible();
            await collection.openPayment();
            await collection.expectRow(collectionCopy.collected, '0.00');
            await expect(collection.recordButton).toHaveCount(offered ? 1 : 0);
            await expect(collection.voidButton).toHaveCount(0);
            const hit = await findInQueue(mSession, order.trackingNumber, 'CASH_TO_RECORD');
            expect(hit !== null, 'only the Delivered Order is under Cash to record').toBe(offered);
          });
        }

        await test.step('a record on the Returned Order is 409 and writes nothing; the Delivered Order accepts the same body', async () => {
          const own = collectionApi(mSession);
          const payable = storedOrderOf(returned.trackingNumber).originalTotal;
          const total = collectionTotal();
          await expectStaleAnswer(await own.record(returned.orderId, recordBody({
            version: orderVersion(returned.trackingNumber), amount: payable,
            collectedAt: minuteFloor(dispatchedAt(returned.trackingNumber)),
          })));
          expect(collectionRows(returned.trackingNumber).length, 'no row for the Returned Order').toBe(0);
          expectSame(collectionTotal(), total, 'nothing was counted');
          const deliveredPayable = storedOrderOf(delivered.trackingNumber).originalTotal;
          await expectCollectionAnswer(await own.record(delivered.orderId, recordBody({
            version: orderVersion(delivered.trackingNumber), amount: deliveredPayable,
            collectedAt: minuteFloor(deliveredAt(delivered.trackingNumber)),
          })), delivered, collectedExpectation(deliveredPayable, deliveredPayable, { actor: m.user.username }));
        });
      } finally {
        await m.context.close();
      }
    });
});

test.describe('E2E-42-04 the dialog refuses bad entries before sending', () => {
  test('E2E-42-04 empty, zero, early, future and unexplained entries show inline alerts and send nothing; blank notes become null',
    t5(), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Collection validation');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const p = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
      const payable = storedOrderOf(p.trackingNumber).originalTotal;
      const valid = { amount: payable, receivedAt: dhakaInput(deliveredAt(p.trackingNumber)), note: '' };
      const commands = countCollectionCommands(m.page);
      const collection = collectionUi(m.page);
      const total = collectionTotal();
      try {
        await openCollectionDetail(m.page, p);
        await collection.openRecord(p.trackingNumber);

        const attempt = async (what: string, input: Partial<typeof valid>, error: string, field: Locator) => {
          await collection.fillRecord({ ...valid, ...input });
          await collection.recordSubmit.click();
          const alert = collection.recordError(error);
          await expect(alert, `${what}: the inline alert is shown`).toBeVisible();
          await expectDescribedBy(field, alert, what);
          await expect(collection.recordDialog, `${what}: the dialog stays open`).toBeVisible();
          expect(commands.sent('record'), `${what}: nothing was sent`).toBe(0);
        };

        await test.step('an empty amount and a zero amount show "Enter an amount such as 316 or 316.50."', async () => {
          await attempt('an empty amount', { amount: '' }, collectionCopy.amountError, collection.amount);
          await attempt('a zero amount', { amount: '0' }, collectionCopy.amountError, collection.amount);
        });

        await test.step('a time before the parcel left the store and a time in the future are refused', async () => {
          await attempt('a time before pickup', { receivedAt: dhakaInput(shiftMinutes(dispatchedAt(p.trackingNumber), -10)) },
            collectionCopy.beforePickupError, collection.receivedAt);
          await attempt('a time in the future', { receivedAt: dhakaInput(shiftMinutes(Date.now(), 60)) },
            collectionCopy.futureError, collection.receivedAt);
        });

        await test.step('a shortfall with an empty note, then a whitespace note, asks for the explanation', async () => {
          const short = moneyDifference(payable, '1.00');
          await attempt('a shortfall with an empty note', { amount: short, note: '' }, collectionCopy.noteError, collection.note);
          await expect(collection.noteLabel('required'), 'the note is labelled required while the error shows').toBeVisible();
          await attempt('a shortfall with a whitespace note', { amount: short, note: '   ' }, collectionCopy.noteError, collection.note);
          await expect(collection.noteLabel('required'), 'still labelled required').toBeVisible();
        });

        await test.step('the API refuses a three-decimal amount and a shortfall without a note; the Order stays not collected after a reload', async () => {
          const own = collectionApi(mSession);
          const version = orderVersion(p.trackingNumber);
          const at = minuteFloor(deliveredAt(p.trackingNumber));
          expect((await own.record(p.orderId, { version, amount: '1.234', collectedAt: at, note: null })).status(),
            'three decimals').toBe(400);
          expect((await own.record(p.orderId, recordBody({
            version, amount: moneyDifference(payable, '1.00'), collectedAt: at, note: null,
          }))).status(), 'a shortfall without a note').toBe(400);
          expect(collectionRows(p.trackingNumber).length, 'no row').toBe(0);
          expectSame(collectionTotal(), total, 'nothing was counted');
          expect(commands.sent('record'), 'the page still sent nothing').toBe(0);
          const reloaded = await openCollectionDetail(m.page, p, undefined, { reload: true });
          expect(reloaded.payment.state, 'still not collected after the reload').toBe('NOT_COLLECTED');
          await expect(collection.chip('NOT_COLLECTED'), 'the chip reads not collected after the reload').toBeVisible();
          await expect(collection.chip('COLLECTED')).toHaveCount(0);
          await expect(collection.recordButton, 'the primary action is still offered').toBeVisible();
        });

        await test.step('positive control: the prefilled amount with a whitespace-only note is accepted and sent as note null', async () => {
          await collection.openRecord(p.trackingNumber);
          await expect(collection.noteLabel('optional'), 'an equal amount needs no note').toBeVisible();
          await collection.fillRecord({ ...valid, note: '   ' });
          const answer = await collection.record();
          const body = expectRecordRequestBody(answer.request().postData());
          expect(body.note, 'a blank note is sent as null').toBeNull();
          expect(body.collectedAt, 'the time is the Delivered minute').toBe(collectedAtOf(valid.receivedAt));
          await expectCollectionAnswer(answer, p, collectedExpectation(payable, payable, { actor: m.user.username, note: null }));
          expectSame(collectionRows(p.trackingNumber).map((row) => [row.amount, row.hasNote]), [[payable, false]], 'one row without a note');
          expect(commands.sent('record'), 'exactly one request was sent').toBe(1);
        });
      } finally {
        await m.context.close();
      }
    });
});

test.describe('E2E-42-05 the delivery person cannot record cash', () => {
  // Split per e2e plan section 13 step 3: the browser guard is a characterization test that is green before the feature;
  // the API half is red until T4 wires the routes (before T4 a 403 could come from CSRF, so its positive control decides).
  test('E2E-42-05 browser guard: Confirm delivery has no cash field and sends only the version; D1 cannot reach staff pages',
    t5('@security', '@cross-08-42', '@cross-40-42'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Collection delivery person');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const p = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const dp = await userContext(browser, d1.user);
      try {
        const delivery = outcomeUi(dp.page);
        await delivery.openFromAccount();
        const version = orderVersion(p.trackingNumber);

        await test.step('the Confirm delivery dialog has no cash field and the request is exactly {version}', async () => {
          await delivery.openDelivered(p.trackingNumber);
          await expect(delivery.deliveredFields, 'no cash field').toHaveCount(0);
          await expect(delivery.deliveredDialog).not.toContainText(/cash|amount|collected|৳/i);
          await delivery.deliveredBack.click();
          const outcome = await delivery.deliver(p.trackingNumber);
          expect(JSON.parse(outcome.answer.request().postData() ?? 'null'), 'the body is exactly the version').toEqual({ version });
          await expectOutcomeResponse(outcome.answer, { id: p.orderId, status: 'DELIVERED', version: orderVersion(p.trackingNumber) });
        });

        await test.step('D1 opening the staff detail is sent to /account', async () => {
          await settledGoto(dp.page, staffOrderRoutes.detailPage(p.orderId));
          await expect(dp.page, 'sent to the account page').toHaveURL('/account');
        });
      } finally {
        await dp.context.close();
      }
    });

  test('E2E-42-05 API: D1\'s record and void on the Order D1 delivered are 403 with no row; the Moderator records it',
    t5('@security', '@cross-08-42', '@cross-40-42'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Collection delivery person API');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      try {
        const mSession = await ApiSession.signIn(m.user);
        const p = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
        const payable = storedOrderOf(p.trackingNumber).originalTotal;
        const total = collectionTotal();

        await test.step('D1\'s record and void are 403 and write nothing', async () => {
          const own = collectionApi(d1.session);
          const answer = await own.record(p.orderId, recordBody({
            version: orderVersion(p.trackingNumber), amount: payable, collectedAt: minuteFloor(deliveredAt(p.trackingNumber)),
          }));
          expect(answer.status(), 'D1 may not record').toBe(403);
          expect((await own.void(p.orderId, { version: orderVersion(p.trackingNumber), reason: syntheticVoidReason() })).status(),
            'D1 may not void').toBe(403);
          expect(collectionRows(p.trackingNumber).length, 'no row').toBe(0);
          expectSame(collectionTotal(), total, 'nothing was counted');
        });

        await test.step('positive control: M records the same Order', async () => {
          await expectCollectionAnswer(await collectionApi(mSession).record(p.orderId, recordBody({
            version: orderVersion(p.trackingNumber), amount: payable, collectedAt: minuteFloor(deliveredAt(p.trackingNumber)),
          })), p, collectedExpectation(payable, payable, { actor: m.user.username }));
          expectSame(collectionRows(p.trackingNumber).map((row) => row.actor), [m.user.username], 'one row, by M');
        });
      } finally {
        await m.context.close();
      }
    });
});

test.describe('E2E-42-06 void and record again', () => {
  test('E2E-42-06 M records ten times the total, A voids it with a reason, A records the right amount; history keeps both',
    t5(), async ({ browser, actors, api }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Collection correction');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const a = await staffContext(browser, 'admin');
      const mSession = await ApiSession.signIn(m.user);
      const p = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
      const payable = storedOrderOf(p.trackingNumber).originalTotal;
      const mistaken = moneyTimes(payable, 10);
      const difference = moneyDifference(mistaken, payable);
      const note = syntheticCollectionNote();
      const reason = syntheticVoidReason();
      const totalBefore = collectionTotal();
      const mCollection = collectionUi(m.page);
      const aCollection = collectionUi(a.page);
      const aCommands = countCollectionCommands(a.page);
      let voidedAt = '';
      // Ticket 35 (D14, A7): the excess record opens a pending excess request; A's void withdraws it and keeps it.
      const withdrawn: RefundEntryExpectation = {
        source: 'COLLECTION_EXCESS', state: 'WITHDRAWN', requestedAmount: difference, decidedBy: a.user.username,
      };
      try {
        await test.step('M records ten times the total with a note: the hint says "more" and P leaves Cash to record', async () => {
          await openCollectionDetail(m.page, p);
          await mCollection.openRecord(p.trackingNumber);
          await mCollection.fillRecord({ amount: mistaken });
          await expect(mCollection.hint(difference, 'more')).toBeVisible();
          const answer = await mCollection.record({ note });
          await expectCollectionAnswer(answer, p, collectedExpectation(payable, mistaken, { actor: m.user.username, note }));
          expect(await findInQueue(mSession, p.trackingNumber, 'CASH_TO_RECORD'), 'collected: not due').toBeNull();
        });

        await test.step('A opens it: an empty reason is refused inline with no request; with a reason the void is announced', async () => {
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
          expect(await findInQueue(mSession, p.trackingNumber, 'CASH_TO_RECORD'), 'due again').not.toBeNull();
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
        });
      } finally {
        await a.context.close();
        await m.context.close();
      }
    });
});
