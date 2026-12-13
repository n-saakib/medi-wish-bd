import type { Page } from '@playwright/test';
import { formatDateTime, recordPage } from './accountRecoverySupport';
import { ApiSession } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { accountCartApi, loadWithAccountCart, signInWithCart, test } from './cartSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placementResponseWhere, ready,
  syntheticRecipient,
} from './checkoutSupport';
import { guestOrdersUi } from './guestOrdersSupport';
import {
  expectTracked, expectTrackedView, guestTrackingRoutes, placeGuestOrderInBrowser, trackingUi, trackOrder,
} from './guestTrackingSupport';
import {
  approveInPage, countReviewCommands, flaggedOrder, historyLine, manualReviewCopy, mixedOrder, moneyFingerprint,
  plainOrder, rejectInPage, reviewRoutes, reviewRows, reviewUi, seedReviewProducts, syntheticReason,
} from './manualReviewSupport';
import { awaitDeliveryState, parseCapturedMessage } from './notificationStatus';
import {
  detailResponseWhere, detailUi, expectDetailResponse, expectHistoryResponse, expectSame, historyUi, holdsAny,
  openOrdersFromAccount, orderHistoryCopy, orderHistoryRoutes,
} from './orderHistorySupport';
import {
  acceptedSnapshot, captureNames, confirmInPage, expectStaffDetailResponse, findInQueue, newCaptures, openStaffDetail,
  orderEventCounts, orderVersion, queueHit, queueUi, signInFor, staffDetailResponseWhere, staffOrderRoutes,
  staffOrdersCopy, staffOrdersLink, statusEvents, storedOrderOf, type QueueFilter, type StaffOrderDetail,
} from './staffOrdersSupport';
import { registerThroughApi, signedInModerator, signIn } from './support';
import { apiUrl, frontendUrl, testNotificationCaptureVariable } from './testApi';

/**
 * Ticket 37 T5 page specs (E2E-37-01…04): manual Order review in the browser against the real jar, PostgreSQL and the
 * built Next server. The staff queues are global (every earlier test's Orders), so each test names its own Orders by
 * Tracking Number, finds them through the API (`findInQueue`) and compares the UI with that page. No Tracking Number,
 * Order id, password, reason or recipient is written to a title or message; assertion messages name the step.
 *
 * Written test-first on 2026-12-09. Before the feature each test fails at its first positive control: the queue has no
 * **Review** tab and the Review queue (`?review=PENDING`) answers 400.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t37', '@t37-T5', ...extra] });

/** Shows the row of `trackingNumber` under `filter` and checks it is on the page the API reports. */
async function expectRowWhereApiSays(page: Page, session: ApiSession, trackingNumber: string, filter: QueueFilter,
  what: string): Promise<void> {
  const hit = await queueHit(session, trackingNumber, filter);
  const shown = await queueUi(page).showRow(trackingNumber, filter);
  expect(shown.pageIndex, `${what}: the row is on the page findInQueue reports`).toBe(hit.pageIndex);
}

/** The staff detail's reload, checked for `expected` review with the version read from SQL. */
async function reloadDetail(page: Page, trackingNumber: string, review: StaffOrderDetail['review']):
  Promise<StaffOrderDetail> {
  const answered = staffDetailResponseWhere(page);
  await page.reload();
  return expectStaffDetailResponse(await answered, storedOrderOf(trackingNumber),
    { id: orderIdOf(trackingNumber), review, version: orderVersion(trackingNumber) });
}

/** Whether `first` appears before `second` in `text` (both present). */
function inOrder(text: string, first: string, second: string): boolean {
  const at = text.indexOf(first);
  return at >= 0 && text.indexOf(second, at + first.length) > at;
}

test.describe('E2E-37-01 a Moderator approves a flagged Order', () => {
  test('E2E-37-01 a Moderator approves a flagged Order; it persists, Confirm still works and the Customer sees no review',
    t5('@cross-25-37', '@cross-34-37', '@cross-33-37'), async ({ page, browser, actors, api }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Approve');
      const k = await registerThroughApi(api);
      await accountCartApi(api, k).seed([{ productId: products.flagged.id, quantity: 2 }]);
      const ui = checkoutUi(page);
      const kRecorded = recordPage(page);

      let trackingNumber = '';
      await test.step('step 1: K checks out F × 2 in the browser', async () => {
        await signInWithCart(page, k);
        await loadWithAccountCart(page, () => page.goto(checkoutPath));
        await ready(ui, { account: true });
        await fillRecipient(ui, syntheticRecipient());
        const answered = placementResponseWhere(page);
        await ui.placeOrder.click();
        trackingNumber = (await expectPlacementResponse(await answered, { status: 201, guest: false })).order.trackingNumber;
        await expect(ui.placedHeading).toBeVisible();
      });
      const orderId = orderIdOf(trackingNumber);
      const placed = storedOrderOf(trackingNumber);
      expect(placed.lines.every((line) => line.requireValidation), 'positive control: F\'s line needs validation').toBe(true);
      const accepted = acceptedSnapshot([trackingNumber]);

      const m = await staffContext(browser, 'moderator');
      const mRecorded = recordPage(m.page);
      const mSession = await ApiSession.signIn(m.user);
      try {
        const queue = queueUi(m.page);
        const review = reviewUi(m.page);
        let approved!: StaffOrderDetail;

        await test.step('step 2: M opens Orders, then Review, shows A\'s row and opens it', async () => {
          await queue.load(() => staffOrdersLink(m.page).click());
          await expect(m.page).toHaveURL(staffOrderRoutes.queuePage);
          await queue.selectTab('REVIEW');
          await expect(queue.caption).toHaveText(staffOrdersCopy.caption.REVIEW);
          await expectRowWhereApiSays(m.page, mSession, trackingNumber, 'REVIEW', 'A under Review');
          await expect(queue.statusCell(trackingNumber)).toHaveText(staffOrdersCopy.status.PLACED);
          await expect(queue.reviewCell(trackingNumber)).toHaveText(staffOrdersCopy.review.PENDING);
          const answered = staffDetailResponseWhere(m.page);
          await queue.rowLink(trackingNumber).click();
          await expect(m.page).toHaveURL(staffOrderRoutes.detailPage(orderId));
          const opened = await expectStaffDetailResponse(await answered, placed,
            { id: orderId, review: 'PENDING', version: orderVersion(trackingNumber) });
          expect(opened.reviews, 'no decision yet').toEqual([]);
        });

        await test.step('step 3: chips and the Manual review card; M approves in the dialog', async () => {
          await expect(review.statusChip('PLACED')).toBeVisible();
          await expect(review.reviewChip('PENDING')).toBeVisible();
          await expect(review.cardHeading).toBeVisible();
          await expect(review.cardText).toBeVisible();
          await expect(review.confirm, 'Confirm order is still offered').toBeVisible();
          await expect(review.approve).toBeVisible();
          await expect(review.reject).toBeVisible();
          const answer = await approveInPage(m.page);
          approved = await expectStaffDetailResponse(answer, storedOrderOf(trackingNumber),
            { id: orderId, review: 'APPROVED', version: orderVersion(trackingNumber) });
          await expect(review.approvedStatus, 'Order approved.').toBeVisible();
          await expect(review.approveDialog).toBeHidden();
          await expect(review.reviewChip('APPROVED')).toBeVisible();
          await expect(review.reviewChip('PENDING')).toHaveCount(0);
          await expect(review.cardHeading, 'the card is gone').toHaveCount(0);
          await review.open(review.history);
          await expect(review.history)
            .toContainText(historyLine('APPROVED', formatDateTime(approved.reviews[0].at), m.user.username));
        });

        await test.step('step 4: the approval persists; A left Review, stays in Placed and Confirm still works', async () => {
          const reloaded = await reloadDetail(m.page, trackingNumber, 'APPROVED');
          expectSame(reloaded, approved, 'the reload shows the approval');
          await expect(review.reviewChip('APPROVED')).toBeVisible();
          await expect(review.cardHeading).toHaveCount(0);
          await queue.load(() => review.ordersLink.click());
          await queue.selectTab('REVIEW');
          expect(await findInQueue(mSession, trackingNumber, 'REVIEW'), 'A has left the Review queue').toBeNull();
          await expect(queue.rowLink(trackingNumber), 'A is not on the Review page').toHaveCount(0);
          await expectRowWhereApiSays(m.page, mSession, trackingNumber, 'PLACED', 'A under Placed');
          await expect(queue.reviewCell(trackingNumber)).toHaveText(staffOrdersCopy.review.APPROVED);
          await openStaffDetail(m.page, orderId, storedOrderOf(trackingNumber),
            { review: 'APPROVED', version: orderVersion(trackingNumber) });
          const confirmed = await expectStaffDetailResponse(await confirmInPage(m.page), storedOrderOf(trackingNumber),
            { id: orderId, review: 'APPROVED', version: orderVersion(trackingNumber) });
          expect(confirmed.status, 'A is Confirmed').toBe('CONFIRMED');
          expect(confirmed.review, 'the approval survives the confirmation').toBe('APPROVED');
          await expect(review.statusChip('CONFIRMED')).toBeVisible();
          await expect(review.reviewChip('APPROVED')).toBeVisible();
        });

        await test.step('step 5: K sees A Confirmed with no reviewer and no review text', async () => {
          const listed = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
          const item = listed.items.find((entry) => entry.trackingNumber === trackingNumber);
          expect(item?.status, 'listed Confirmed').toBe('CONFIRMED');
          await expect(historyUi(page).row(trackingNumber)).toContainText(orderHistoryCopy.statusConfirmed);
          const answered = detailResponseWhere(page);
          await page.goto(orderHistoryRoutes.detailPage(orderId));
          await expectDetailResponse(await answered, storedOrderOf(trackingNumber), { id: orderId, placedAt: item!.placedAt });
          await expect(detailUi(page).chip).toHaveText(orderHistoryCopy.statusConfirmed);
          const text = await detailUi(page).main.innerText();
          expect(holdsAny(text, [m.user.username, staffOrdersCopy.review.APPROVED, staffOrdersCopy.review.PENDING]),
            'no reviewer and no review state').toBe(false);
          await kRecorded.settled();
          const recorded = [...kRecorded.calls.map((call) => call.text), ...kRecorded.urls, ...kRecorded.console];
          expect(recorded.some((entry) => entry.includes(m.user.username)), 'K\'s page never holds M\'s username')
            .toBe(false);
          await mRecorded.settled();
          expect(mRecorded.calls.filter((call) => call.method === 'POST' && call.status !== 401
            && call.path === reviewRoutes.approve(orderId)).map((call) => call.status),
            'M\'s page sent one approve, answered 200 (a 401 is resent by the session client)').toEqual([200]);
        });

        await test.step('database: one approval by M at revision 1; accepted values unchanged; no rejection notice', async () => {
          const rows = reviewRows(trackingNumber);
          expect(rows.map((row) => [row.decision, row.contentsRevision]), 'one approval at revision 1')
            .toEqual([['APPROVED', 1]]);
          expect(rows[0].actor === m.user.username, 'by M').toBe(true);
          expectSame(acceptedSnapshot([trackingNumber]), accepted, 'A\'s accepted values are unchanged');
          expect(statusEvents(trackingNumber).map((event) => event.toStatus), 'confirmed once').toEqual(['CONFIRMED']);
          expect(orderEventCounts(trackingNumber).ORDER_REJECTED, 'no rejection notice').toBeUndefined();
          expect(Object.keys(orderEventCounts(trackingNumber)).sort(), 'no approval notice')
            .toEqual(['ORDER_CONFIRMED', 'ORDER_PLACED']);
        });
      } finally {
        await mSession.dispose();
        await m.context.close();
      }
    });
});

test.describe('E2E-37-02 an Admin rejects a flagged guest Order', () => {
  test('E2E-37-02 an Admin rejects a flagged guest Order with a reason; the guest sees Cancelled only and gets one SMS',
    t5('@cross-30-37', '@cross-26-37', '@cross-08-37', '@cross-44-37'), async ({ page, browser, actors }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Reject');
      const recipient = syntheticRecipient();
      const g = await placeGuestOrderInBrowser(page, products.categoryId, products.flagged, recipient);
      const gId = orderIdOf(g.trackingNumber);
      const reason = syntheticReason();
      const money = moneyFingerprint(g.trackingNumber);
      const directory = process.env[testNotificationCaptureVariable];
      expect(directory, 'the run capture directory from the test API setup').toBeTruthy();

      const x = await staffContext(browser, 'admin');
      const signInX = signInFor(x.user);
      try {
        await awaitDeliveryState(signInX, g.trackingNumber, 'SMS', 'SENT', 30_000, apiUrl, 'ORDER_PLACED');
        const baseline = captureNames(directory!);
        const review = reviewUi(x.page);
        let rejected!: StaffOrderDetail;

        await test.step('the Admin rejects G with a reason in the dialog', async () => {
          const before = await openStaffDetail(x.page, gId, storedOrderOf(g.trackingNumber),
            { review: 'PENDING', version: orderVersion(g.trackingNumber) });
          expect(before.reviews, 'no decision yet').toEqual([]);
          await expect(review.cardHeading).toBeVisible();
          const answer = await rejectInPage(x.page, reason);
          rejected = await expectStaffDetailResponse(answer, storedOrderOf(g.trackingNumber),
            { id: gId, review: 'REJECTED', version: orderVersion(g.trackingNumber) });
          expect(rejected.reviews[0].reason === reason, 'the reason is stored as typed').toBe(true);
          await expect(review.rejectedStatus, 'Order rejected and cancelled.').toBeVisible();
        });

        await test.step('after a reload: Cancelled and Rejected, History lines in order, no card and no Confirm', async () => {
          const reloaded = await reloadDetail(x.page, g.trackingNumber, 'REJECTED');
          expectSame(reloaded, rejected, 'the reload shows the rejection');
          await expect(review.statusChip('CANCELLED')).toBeVisible();
          await expect(review.reviewChip('REJECTED')).toBeVisible();
          await expect(review.cardHeading).toHaveCount(0);
          await expect(review.confirm).toHaveCount(0);
          await review.open(review.history);
          const time = formatDateTime(rejected.reviews[0].at);
          const rejectedLine = historyLine('REJECTED', time, x.user.username);
          const cancelledLine = historyLine('CANCELLED', time, x.user.username);
          await expect(review.history).toContainText(rejectedLine);
          await expect(review.history).toContainText(reason);
          await expect(review.history).toContainText(cancelledLine);
          const text = await review.history.innerText();
          expect(inOrder(text, rejectedLine, reason) && inOrder(text, reason, cancelledLine),
            'Rejected, its reason, then Cancelled').toBe(true);
          await expect(review.paymentChip('NOT_COLLECTED'), 'COD not collected').toBeVisible();
          await review.open(review.payment);
          await expect(review.payment, 'no refund wording').not.toContainText(/refund/i);
        });

        await test.step('the All tab and the guest-order search list G as Cancelled', async () => {
          const queue = queueUi(x.page);
          await queue.open();
          await queue.showRow(g.trackingNumber, 'ALL');
          await expect(queue.statusCell(g.trackingNumber)).toHaveText(staffOrdersCopy.status.CANCELLED);
          await expect(queue.reviewCell(g.trackingNumber)).toHaveText(staffOrdersCopy.review.REJECTED);
          const search = guestOrdersUi(x.page);
          await search.open();
          await search.filterBy({ mobile: recipient.mobile });
          await expect(search.statusCell(g.trackingNumber)).toHaveText(staffOrdersCopy.status.CANCELLED);
        });

        await test.step('the guest tracks G: Cancelled, no reason, no "not approved"; also after a reload', async () => {
          await page.goto(guestTrackingRoutes.formPage);
          const tracked = await expectTracked(await trackOrder(page, g.trackingNumber, g.password),
            storedOrderOf(g.trackingNumber), g.placedAt);
          expect(tracked.status, 'the guest read is Cancelled').toBe('CANCELLED');
          for (const pass of ['shown', 'reloaded']) {
            if (pass === 'reloaded') await page.reload();
            await expectTrackedView(page, storedOrderOf(g.trackingNumber), g.placedAt);
            await expect(trackingUi(page).chip).toHaveText(orderHistoryCopy.statusCancelled);
            const text = (await page.getByRole('main').innerText()).toLowerCase();
            expect(text.includes(reason.toLowerCase()) || text.includes('not approved'),
              `${pass}: no reason and no "not approved"`).toBe(false);
            expect((text.match(/mw-[0-9a-z]{4}-[0-9a-z]{4}/g) ?? []).every((shown) => shown === g.trackingNumber.toLowerCase()),
              `${pass}: no other Order`).toBe(true);
            expect(text.includes(x.user.username.toLowerCase()), `${pass}: no staff identity`).toBe(false);
          }
        });

        await test.step('exactly one new capture for G: the rejection SMS with the reason verbatim, no email', async () => {
          await awaitDeliveryState(signInX, g.trackingNumber, 'SMS', 'SENT', 30_000, apiUrl, 'ORDER_REJECTED');
          const ours = newCaptures(directory!, baseline).filter((file) => file.text.includes(g.trackingNumber));
          expect(ours, 'one new capture holds G\'s Tracking Number').toHaveLength(1);
          const message = parseCapturedMessage(ours[0]);
          expect(message.channel, 'an SMS').toBe('SMS');
          expect(message.recipient === recipient.mobile, 'to G\'s delivery mobile').toBe(true);
          expect(message.text === manualReviewCopy.rejectionText(g.trackingNumber, reason), 'the English rejection text')
            .toBe(true);
          expect(orderEventCounts(g.trackingNumber), 'one rejection notice').toEqual({ ORDER_PLACED: 1, ORDER_REJECTED: 1 });
          expectSame(moneyFingerprint(g.trackingNumber), money, 'no money moved');
        });
      } finally {
        await x.context.close();
      }
    });
});

test.describe('E2E-37-03 rejecting without a valid reason is refused', () => {
  test('E2E-37-03 an empty, blank or 501-unit reason is refused in the dialog and sends nothing; a valid reason rejects once',
    t5('@cross-34-37'), async ({ page, actors, api }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Reason');
      const k = await registerThroughApi(api);
      const b = await flaggedOrder(api, k, products);
      await signedInModerator(page);
      const commands = countReviewCommands(page);
      const review = reviewUi(page);
      const rejectPath = reviewRoutes.reject(b.orderId);
      await openStaffDetail(page, b.orderId, storedOrderOf(b.trackingNumber),
        { review: 'PENDING', version: orderVersion(b.trackingNumber) });

      await test.step('empty, spaces only and 501 characters: a field error, focus on the field, no request', async () => {
        for (const [what, value] of [['empty', ''], ['spaces only', '     '], ['501 characters', 'x'.repeat(501)]]) {
          // A fresh dialog per case, so an earlier case's alert cannot satisfy this case's check.
          if (await review.rejectDialog.isVisible()) await review.keepOrder.click();
          await expect(review.rejectDialog).toBeHidden();
          await review.reject.click();
          await expect(review.rejectHeading).toBeVisible();
          await expect(review.reasonError, `${what}: no error before the press`).toHaveCount(0);
          await review.reason.fill(value);
          if (what === '501 characters') {
            await expect(review.counter, 'the counter shows the overflow').toHaveText(manualReviewCopy.counter(501));
            expect((await review.reason.inputValue()).length, 'no truncating maxLength').toBe(501);
          }
          await review.dialogReject.click();
          await expect(review.reasonError, `${what}: the field error is announced`).toBeVisible();
          await expect(review.reason, `${what}: focus on the field`).toBeFocused();
          await expect(review.rejectDialog, `${what}: the dialog stays open`).toBeVisible();
          expect(commands.sent(rejectPath), `${what}: no reject request`).toBe(0);
        }
      });

      await test.step('after a reload B is still pending, Placed and without a review row', async () => {
        await reloadDetail(page, b.trackingNumber, 'PENDING');
        await expect(review.reviewChip('PENDING')).toBeVisible();
        await expect(review.statusChip('PLACED')).toBeVisible();
        expect(reviewRows(b.trackingNumber), 'no review row').toEqual([]);
        expect(storedOrderOf(b.trackingNumber).status, 'B is Placed').toBe('PLACED');
      });

      await test.step('positive control: a valid reason rejects B once', async () => {
        const answer = await rejectInPage(page, syntheticReason());
        const body = await expectStaffDetailResponse(answer, storedOrderOf(b.trackingNumber),
          { id: b.orderId, review: 'REJECTED', version: orderVersion(b.trackingNumber) });
        expect(body.status, 'B is Cancelled').toBe('CANCELLED');
        expect(commands.sent(rejectPath), 'one reject request').toBe(1);
        expect(reviewRows(b.trackingNumber), 'one review row').toHaveLength(1);
      });
    });
});

test.describe('E2E-37-04 only flagged Orders enter the Review tab', () => {
  test('E2E-37-04 flagged and mixed Orders wait for review, a plain Order does not; no upload, no automatic or per-line decision',
    t5('@cross-25-37', '@cross-34-37'), async ({ page, browser, actors, api }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Only flagged');
      const k = await registerThroughApi(api);
      const a = await flaggedOrder(api, k, products);
      const c = await mixedOrder(api, k, products);
      const n = await plainOrder(api, k, products);
      const m = await signedInModerator(page);
      const mSession = await ApiSession.signIn(m);
      const queue = queueUi(page);
      const review = reviewUi(page);
      const kContext = await browser.newContext({ baseURL: frontendUrl });
      try {
        await test.step('the Review tab lists A and C on the pages the API reports, not N', async () => {
          await queue.open();
          await queue.selectTab('REVIEW');
          await expectRowWhereApiSays(page, mSession, a.trackingNumber, 'REVIEW', 'A under Review');
          await expectRowWhereApiSays(page, mSession, c.trackingNumber, 'REVIEW', 'C under Review');
          expect(await findInQueue(mSession, n.trackingNumber, 'REVIEW'), 'N is not in the Review queue').toBeNull();
          await expectRowWhereApiSays(page, mSession, n.trackingNumber, 'PLACED', 'N under Placed');
          await expect(queue.reviewCell(n.trackingNumber)).toHaveText(staffOrdersCopy.review.NOT_REQUIRED);
        });

        await test.step('N: no review chip, no card, no file input', async () => {
          await openStaffDetail(page, n.orderId, storedOrderOf(n.trackingNumber), { review: 'NOT_REQUIRED' });
          for (const state of ['PENDING', 'APPROVED', 'REJECTED'] as const) {
            await expect(review.reviewChip(state), `no ${state} chip`).toHaveCount(0);
          }
          await expect(review.cardHeading).toHaveCount(0);
          await expect(review.fileInputs).toHaveCount(0);
        });

        await test.step('C: one card for the whole Order, only F\'s line marked, no per-line control, no file input', async () => {
          await openStaffDetail(page, c.orderId, storedOrderOf(c.trackingNumber),
            { review: 'PENDING', version: orderVersion(c.trackingNumber) });
          await expect(review.cardHeading).toHaveCount(1);
          await expect(review.approve).toHaveCount(1);
          await expect(review.reject).toHaveCount(1);
          await expect(review.line(products.flagged.name)).toContainText(staffOrdersCopy.requiresReview);
          await expect(review.line(products.plain.name)).not.toContainText(staffOrdersCopy.requiresReview);
          for (const name of [products.flagged.name, products.plain.name]) {
            await expect(review.line(name).getByRole('button'), 'no per-line control').toHaveCount(0);
          }
          await expect(review.fileInputs).toHaveCount(0);
        });

        await test.step('A: pending with the card and no file input', async () => {
          await openStaffDetail(page, a.orderId, storedOrderOf(a.trackingNumber),
            { review: 'PENDING', version: orderVersion(a.trackingNumber) });
          await expect(review.reviewChip('PENDING')).toBeVisible();
          await expect(review.cardHeading).toBeVisible();
          await expect(review.fileInputs).toHaveCount(0);
        });

        await test.step('K\'s Order pages show no file input and no review text', async () => {
          const kPage = await kContext.newPage();
          await signIn(kPage, k.username, k.password);
          await expect(kPage).toHaveURL('/account');
          await openOrdersFromAccount(kPage);
          await expect(kPage.locator('input[type="file"]')).toHaveCount(0);
          for (const order of [a, c, n]) {
            const answered = detailResponseWhere(kPage);
            await kPage.goto(orderHistoryRoutes.detailPage(order.orderId));
            await expectDetailResponse(await answered, storedOrderOf(order.trackingNumber),
              { id: order.orderId, placedAt: order.placedAt });
            await expect(detailUi(kPage).chip).toHaveText(orderHistoryCopy.statusPlaced);
            await expect(kPage.locator('input[type="file"]')).toHaveCount(0);
            expect(holdsAny(await detailUi(kPage).main.innerText(),
              [staffOrdersCopy.review.PENDING, staffOrdersCopy.requiresReview]), 'no review text').toBe(false);
          }
        });

        await test.step('placement approved nothing: no review row for A, C or N', async () => {
          for (const order of [a, c, n]) expect(reviewRows(order.trackingNumber), 'no review row').toEqual([]);
        });
      } finally {
        await mSession.dispose();
        await kContext.close();
      }
    });
});
