import type { Page } from '@playwright/test';
import { formatDateTime, recordPage } from './accountRecoverySupport';
import { ApiSession } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import {
  addNoteInPage, byLine, cancelRequestRows, countNoteCalls, countRequestCalls, expectRequestLine, queueRequestChip,
  r1Fingerprint, recordRequestInPage, requestCardUi, requestCopy, requestedOrder, requestKeysIn, requestUi,
  syntheticCoordinationNote, syntheticRequestNote,
} from './cancellationRequestSupport';
import { expectCancelState, openCustomerOrder, refundWording, staffCancelUi } from './cancellationSupport';
import { collectedExpectation, collectionApi, collectionRows, deliveredAt, minuteFloor, recordBody } from './codCollectionSupport';
import {
  deliveredOrder, expectCustomerOrder, expectGuestView, expectOutcomeResponse, failedOrder, outcomeApi, outcomeCopy, outOrder,
  reloadGuestTracking, returnedResponseWhere, returnInPage,
} from './deliveryOutcomeSupport';
import { deliveryPerson, readyOrder, settledGoto, userContext } from './dispatchSupport';
import { guestOrderRoutes, guestOrdersUi } from './guestOrdersSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { holdsAny } from './orderHistorySupport';
import { refundRows } from './refundSupport';
import {
  expectStaffDetailResponse, expectStaffError, openStaffDetail, orderVersion, queueHit, queueUi, staffOrderRoutes,
  staffOrdersApi, staffOrdersCopy, statusEvents, storedOrderOf, type DetailExpectation, type StaffOrderDetail,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { frontendUrl } from './testApi';

/**
 * Ticket 43 T5 page specs (E2E-43-01…06): coordinating a cancellation after dispatch in the browser against the real
 * jar, PostgreSQL and the built Next server. Staff queues are global, so each test names its Orders by Tracking Number;
 * each DeliveryPerson is fresh, so its list is asserted exactly. No Tracking Number, Order id, password, recipient or
 * note is written to a title or message. No bare `page.reload()` or `page.goto()`: `openStaffDetail` (after the network
 * is idle), `settledGoto`, `deliveryUi` and the guest tracking page objects wait for the network first (e2e plan
 * section 4). Every refusal is paired with an accepted command or read in the same test, and the R1 fingerprint
 * (`r1Fingerprint`) is compared before and after.
 *
 * Written test-first on 2026-12-14. Before the feature each test fails at its first positive control: the staff detail
 * has no **Record cancellation request** and the copy keys of C16 do not exist.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t43', '@t43-T5', ...extra] });

const contains = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

/** Opens (or reloads) the staff detail of `order` after the network is idle; the answer is checked with the request. */
async function openDetail(page: Page, order: { orderId: string; trackingNumber: string },
  cancellationRequest?: DetailExpectation['cancellationRequest']): Promise<StaffOrderDetail> {
  await page.waitForLoadState('networkidle');
  return openStaffDetail(page, order.orderId, storedOrderOf(order.trackingNumber),
    { version: orderVersion(order.trackingNumber), ...(cancellationRequest ? { cancellationRequest } : {}) });
}

/**
 * Loads the staff queue, shows the All-tab row of `order` on the page the API reports and checks its chip: the queue
 * item flag, the "Cancel requested" chip and the Out-for-delivery status cell (Out has no queue tab of its own).
 */
async function expectQueueRow(page: Page, session: ApiSession, order: { trackingNumber: string }, flagged: boolean,
  status: keyof typeof staffOrdersCopy.status): Promise<void> {
  const hit = await queueHit(session, order.trackingNumber, 'ALL');
  expect(hit.item.cancellationRequested, 'the queue item flag').toBe(flagged);
  const queue = queueUi(page);
  await queue.load(() => settledGoto(page, staffOrderRoutes.queuePage));
  const shown = await queue.showRow(order.trackingNumber, 'ALL');
  expect(shown.pageIndex, 'on the page the API reports').toBe(hit.pageIndex);
  await expect(queue.statusCell(order.trackingNumber)).toHaveText(staffOrdersCopy.status[status]);
  await expect(queueRequestChip(page, order.trackingNumber), flagged ? 'the Cancel requested chip' : 'no chip')
    .toHaveCount(flagged ? 1 : 0);
}

test.describe('E2E-43-01 interception fails: request, coordination, Delivered', () => {
  test('E2E-43-01 M records a request and a note; K and D1 see it; D1 delivers anyway and nothing else moved',
    t5('@regression', '@cross-33-43', '@cross-35-43', '@cross-40-43', '@cross-41-43', '@cross-42-43'),
    async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Request journey');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const p = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const other = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const requestNote = syntheticRequestNote();
      const coordination = syntheticCoordinationNote();
      const before = r1Fingerprint(p.trackingNumber);
      const kPage = await userContext(browser, k, null);
      const kRecorded = recordPage(kPage.page);
      const dp = await userContext(browser, d1.user);
      try {
        const staff = requestUi(m.page);
        const card = requestCardUi(dp.page);

        await test.step('K opens the Out Order: the support line, no Cancel button', async () => {
          await openCustomerOrder(kPage.page, p, 'SUPPORT');
          await expectCancelState(kPage.page, 'SUPPORT');
        });

        await test.step('M presses Record cancellation request, picks the customer reason, saves: "Cancellation request recorded."', async () => {
          await openDetail(m.page, p);
          await expect(staff.statusChip('OUT_FOR_DELIVERY')).toBeVisible();
          await expect(staff.cardHeading, 'no card before a request').toHaveCount(0);
          const answer = await recordRequestInPage(m.page, 'CUSTOMER_REQUEST', requestNote);
          const detail = await expectStaffDetailResponse(answer, storedOrderOf(p.trackingNumber), {
            id: p.orderId, version: orderVersion(p.trackingNumber),
            cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [] },
          });
          expect(detail.status, 'the request does not move the status').toBe('OUT_FOR_DELIVERY');
          await expect(staff.recorded).toBeVisible();
        });

        await test.step('M reloads: the open card shows the reason, the note, the time and actor; no History entry for it', async () => {
          const detail = await openDetail(m.page, p, { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [] });
          await expect(staff.statusChip('OUT_FOR_DELIVERY')).toBeVisible();
          await expect(staff.cardHeading).toBeVisible();
          await expect(staff.cardReason('CUSTOMER_REQUEST')).toBeVisible();
          await expect(staff.cardText(requestNote)).toBeVisible();
          await expect(staff.cardBy(detail.cancellationRequest!.at, m.user.username)).toBeVisible();
          await expect(staff.openHint).toBeVisible();
          await expect(staff.recordRequest, 'one request per Order').toHaveCount(0);
          await staff.open(staff.history);
          expect(holdsAny(await staff.history.innerText(), [requestNote]), 'the request is not a History entry').toBe(false);
        });

        await test.step('M adds a coordination note: it is listed under Coordination with its time and actor', async () => {
          const answer = await addNoteInPage(m.page, coordination);
          const detail = await expectStaffDetailResponse(answer, storedOrderOf(p.trackingNumber), {
            id: p.orderId, version: orderVersion(p.trackingNumber),
            cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordination] },
          });
          await expect(staff.noteAdded).toBeVisible();
          await expect(staff.coordinationHeading).toBeVisible();
          await expect(staff.notes).toHaveCount(1);
          await expect(staff.notes.first()).toContainText(coordination);
          await expect(staff.notes.first()).toContainText(byLine(detail.cancellationRequest!.notes[0].at, m.user.username));
        });

        await test.step('the All-tab queue row of P shows the chip "Cancel requested"; a plain Out row does not', async () => {
          await expectQueueRow(m.page, mSession, p, true, 'OUT_FOR_DELIVERY');
          await expectQueueRow(m.page, mSession, other, false, 'OUT_FOR_DELIVERY');
        });

        await test.step('K reloads: Out for delivery and the information line; no note, no refund, no Cancel', async () => {
          await openCustomerOrder(kPage.page, p, 'REQUESTED');
          await expectRequestLine(kPage.page, true);
          const text = await kPage.page.getByRole('main').innerText();
          expect(holdsAny(text, [requestNote, coordination, d1.user.username, m.user.username]), 'no note or actor on the page')
            .toBe(false);
          expect(refundWording.test(text), 'no refund wording while the request is open').toBe(false);
          await kRecorded.settled();
          expect(kRecorded.calls.flatMap((call) => call.method === 'GET' ? requestKeysIn(call.text) : []),
            'no request key in any answer K read').toEqual([]);
        });

        await test.step('D1 opens My deliveries: the chip replaces Out for delivery on P; the plain card keeps it', async () => {
          const listed = await card.openFromAccount();
          expect(listed.items.find((item) => item.id === p.orderId)?.cancellationRequested, 'P is flagged').toBe(true);
          expect(listed.items.find((item) => item.id === other.orderId)?.cancellationRequested, 'the other card is not').toBe(false);
          await expect(card.requestChip(p.trackingNumber)).toBeVisible();
          await expect(card.outChip(p.trackingNumber), 'the Out chip is replaced').toHaveCount(0);
          await expect(card.warning(p.trackingNumber)).toBeVisible();
          await card.expectDeliveredStyle(p.trackingNumber, true);
          await expect(card.outChip(other.trackingNumber), 'positive control: the plain card keeps the Out chip').toBeVisible();
          await expect(card.requestChip(other.trackingNumber)).toHaveCount(0);
          await expect(card.warning(other.trackingNumber)).toHaveCount(0);
          await card.expectDeliveredStyle(other.trackingNumber, false);
        });

        await test.step('until Delivered: staff payment is unchanged, no refund row, and the R1 fingerprint equals the start', async () => {
          await expectStaffDetailResponse(await staffOrdersApi(mSession).detail(p.orderId), storedOrderOf(p.trackingNumber), {
            id: p.orderId, version: orderVersion(p.trackingNumber),
            cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordination] },
          });
          expect(refundRows(p.trackingNumber), 'no refund request row').toEqual([]);
          expect(r1Fingerprint(p.trackingNumber), 'only the version and the request rows changed').toEqual(before);
        });

        await test.step('D1 records Delivered anyway: "Marked delivered.", P leaves To deliver, the plain card stays', async () => {
          const outcome = await card.deliver(p.trackingNumber);
          await expectOutcomeResponse(outcome.answer, {
            id: p.orderId, status: 'DELIVERED', version: orderVersion(p.trackingNumber), cancellationRequested: false,
          });
          expect(outcome.list.items.map((item) => item.id), 'only the plain Order is left').toEqual([other.orderId]);
          await expect(card.markedDelivered).toBeVisible();
        });

        let total = '';
        await test.step('M reloads: Delivered, "Delivered despite the request.", the controls are gone, the row has no chip', async () => {
          const detail = await openDetail(m.page, p, { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordination] });
          total = detail.summary.total;
          expect(detail.cancellationRequest?.outcome, 'the outcome is Delivered').toBe('DELIVERED');
          await expect(staff.statusChip('DELIVERED')).toBeVisible();
          await expect(staff.outcomeLine('DELIVERED')).toBeVisible();
          await expect(staff.openHint).toHaveCount(0);
          await expect(staff.addNote).toHaveCount(0);
          await expect(staff.recordRequest).toHaveCount(0);
          await expectQueueRow(m.page, mSession, p, false, 'DELIVERED');
        });

        await test.step('M records the COD collection of the payable: 200 and still Delivered (Ticket 42)', async () => {
          const answer = await collectionApi(mSession).record(p.orderId, recordBody({
            version: orderVersion(p.trackingNumber), amount: total, collectedAt: minuteFloor(deliveredAt(p.trackingNumber)),
          }));
          const detail = await expectStaffDetailResponse(answer, storedOrderOf(p.trackingNumber), {
            id: p.orderId, version: orderVersion(p.trackingNumber), payment: collectedExpectation(total, total),
            cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordination] },
          });
          expect(detail.status, 'the Order stays Delivered').toBe('DELIVERED');
        });

        await test.step('K sees Delivered, no information line and no note', async () => {
          await expectCustomerOrder(kPage.page, p, 'DELIVERED', [requestNote, coordination, d1.user.username]);
          await expectRequestLine(kPage.page, false);
        });

        await test.step('database: one request row, one note row, one Delivered row and no refund row', async () => {
          const rows = cancelRequestRows(p.trackingNumber);
          expect(rows.request?.reason, 'one request row').toBe('CUSTOMER_REQUEST');
          expect(rows.notes.map((row) => row.note), 'one note row').toEqual([coordination]);
          expect(statusEvents(p.trackingNumber).filter((event) => event.toStatus === 'DELIVERED'), 'one Delivered row')
            .toHaveLength(1);
          expect(refundRows(p.trackingNumber), 'no refund request row').toEqual([]);
        });
      } finally {
        await dp.context.close();
        await kPage.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-43-02 interception succeeds: Returned from Out for a guest Order', () => {
  test('E2E-43-02 an Admin records the return of a requested guest Order from Out; D1 and the guest see Returned',
    t5('@cross-30-43', '@cross-41-43', '@cross-44-43'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Request guest return');
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const placed = await guestReviewOrder(playwright, 'plain', products);
      const g1 = await outOrder(mSession, placed, d1);
      const requestNote = syntheticRequestNote();
      const requested = await requestedOrder(mSession, g1, 'STORE_CAUSED', requestNote);
      const a = await staffContext(browser, 'admin');
      const guest = await browser.newContext({ baseURL: frontendUrl });
      const dp = await userContext(browser, d1.user);
      try {
        const staff = requestUi(a.page);
        const delivery = requestCardUi(dp.page);
        const gPage = await guest.newPage();

        await test.step('before: G signs in at /track and sees Out for delivery with the line and no note', async () => {
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          const answer = await trackOrder(gPage, g1.trackingNumber, placed.password);
          expect(answer.current?.status(), 'the tracked Order is read').toBe(200);
          await expectGuestView(gPage, 'OUT_FOR_DELIVERY', [requestNote, d1.user.username]);
          await expectRequestLine(gPage, true);
        });

        await test.step('before: D1 still holds G1 with the request chip', async () => {
          const listed = await delivery.openFromAccount();
          expect(listed.items.map((item) => item.id), 'G1 is to deliver').toEqual([g1.orderId]);
          await expect(delivery.requestChip(g1.trackingNumber)).toBeVisible();
        });

        await test.step('A opens G1: Record return is there and Record cancellation request is not', async () => {
          await openDetail(a.page, g1, { reason: requested.reason, note: requestNote, notes: [] });
          await expect(staff.recordReturn).toBeVisible();
          await expect(staff.recordRequest, 'the request already exists').toHaveCount(0);
        });

        await test.step('A confirms the return: the dialog has no note field; "Return recorded." and the status is Returned', async () => {
          await staff.recordReturn.click();
          await expect(staff.returnHeading).toBeVisible();
          await expect(staff.returnBody).toBeVisible();
          await expect(staff.returnFields, 'no note field').toHaveCount(0);
          const answered = returnedResponseWhere(a.page);
          await staff.confirmReturn.click();
          const detail = await expectStaffDetailResponse(await answered, storedOrderOf(g1.trackingNumber), {
            id: g1.orderId, version: orderVersion(g1.trackingNumber),
            cancellationRequest: { reason: requested.reason, note: requestNote, notes: [] },
          });
          expect(detail.status, 'Returned').toBe('RETURNED');
          await expect(staff.returnRecorded).toBeVisible();
        });

        await test.step('A reloads: Returned, "Parcel returned to the store.", History Out to Returned by A, no more controls', async () => {
          const detail = await openDetail(a.page, g1, { reason: requested.reason, note: requestNote, notes: [] });
          await expect(staff.statusChip('RETURNED')).toBeVisible();
          await expect(staff.outcomeLine('RETURNED')).toBeVisible();
          await staff.open(staff.history);
          const at = detail.history.find((entry) => entry.status === 'RETURNED')!.at;
          await expect(staff.history).toContainText(outcomeCopy.returnedEntry(formatDateTime(at), a.user.username));
          await expect(staff.outcomeControls).toHaveCount(0);
          await expect(staff.addNote).toHaveCount(0);
          const events = statusEvents(g1.trackingNumber);
          expect(events.at(-1)?.fromStatus, 'the return came from Out').toBe('OUT_FOR_DELIVERY');
          expect(events.at(-1)?.toStatus, 'Returned').toBe('RETURNED');
          expect(events.at(-1)?.actor, 'by A').toBe(a.user.username);
        });

        await test.step('D1 reloads My deliveries: G1 is gone', async () => {
          expect((await delivery.reload()).items, 'nothing left to deliver').toEqual([]);
          await expect(delivery.card(g1.trackingNumber)).toHaveCount(0);
        });

        await test.step('G reloads: Returned, no information line, no refund action', async () => {
          expect(await reloadGuestTracking(gPage), 'the guest view reloads').toBe(200);
          await expectGuestView(gPage, 'RETURNED', [requestNote, d1.user.username]);
          await expectRequestLine(gPage, false);
          expect(refundWording.test(await gPage.getByRole('main').innerText()), 'no refund wording').toBe(false);
        });

        await test.step('M finds G1 on the staff guest-order list as Returned, with no chip', async () => {
          const guestList = guestOrdersUi(m.page);
          await guestList.load(() => settledGoto(m.page, guestOrderRoutes.page));
          await guestList.filterBy({ trackingNumber: g1.trackingNumber });
          await expect(guestList.statusCell(g1.trackingNumber)).toHaveText(staffOrdersCopy.status.RETURNED);
          await expect(m.page.getByRole('main').getByText(requestCopy.chip, { exact: true }), 'the search has no chip')
            .toHaveCount(0);
        });

        await test.step('database: one Returned row by A, no cash recorded and no refund row', async () => {
          expect(statusEvents(g1.trackingNumber).filter((event) => event.toStatus === 'RETURNED')
            .map((event) => event.actor), 'one Returned row by A').toEqual([a.user.username]);
          expect(collectionRows(g1.trackingNumber), 'no cash recorded').toEqual([]);
          expect(refundRows(g1.trackingNumber), 'no refund request row').toEqual([]);
        });
      } finally {
        await dp.context.close();
        await guest.close();
        await a.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-43-03 store-caused request on a Failed delivery, then Returned', () => {
  test('E2E-43-03 M records a store-caused request on a Failed Order and then the return; the failure note stays in History',
    t5('@cross-41-43'), async ({ browser, actors, api }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Request failed');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const f = await failedOrder(mSession, await plainOrder(api, k, products), d1);
      const requestNote = syntheticRequestNote();
      try {
        const staff = requestUi(m.page);
        let failedAt = '';

        await test.step('M opens the Failed Order: Arrange retry, Record return and Record cancellation request are offered', async () => {
          const detail = await openDetail(m.page, f);
          failedAt = detail.history.find((entry) => entry.status === 'FAILED_DELIVERY')!.at;
          await expect(staff.statusChip('FAILED_DELIVERY')).toBeVisible();
          await expect(staff.recordRequest).toBeVisible();
          await expect(staff.arrangeRetry).toBeVisible();
          await expect(staff.recordReturn).toBeVisible();
        });

        await test.step('M records "The store needs to stop it": the status stays Failed delivery', async () => {
          const answer = await recordRequestInPage(m.page, 'STORE_CAUSED', requestNote);
          const detail = await expectStaffDetailResponse(answer, storedOrderOf(f.trackingNumber), {
            id: f.orderId, version: orderVersion(f.trackingNumber),
            cancellationRequest: { reason: 'STORE_CAUSED', note: requestNote, notes: [] },
          });
          expect(detail.status, 'still Failed delivery').toBe('FAILED_DELIVERY');
          await expect(staff.recorded).toBeVisible();
        });

        await test.step('M reloads: the open card shows the store-caused label and the Failed hint', async () => {
          await openDetail(m.page, f, { reason: 'STORE_CAUSED', note: requestNote, notes: [] });
          await expect(staff.statusChip('FAILED_DELIVERY')).toBeVisible();
          await expect(staff.cardReason('STORE_CAUSED')).toBeVisible();
          await expect(staff.openFailedHint).toBeVisible();
          await expect(staff.recordRequest).toHaveCount(0);
        });

        await test.step('M records the return: Returned, the retry control is gone, the failure note stays in History', async () => {
          const answer = await returnInPage(m.page);
          const detail = await expectStaffDetailResponse(answer, storedOrderOf(f.trackingNumber), {
            id: f.orderId, version: orderVersion(f.trackingNumber),
            cancellationRequest: { reason: 'STORE_CAUSED', note: requestNote, notes: [] },
          });
          expect(detail.status, 'Returned').toBe('RETURNED');
          await expect(staff.returnRecorded).toBeVisible();
          await openDetail(m.page, f, { reason: 'STORE_CAUSED', note: requestNote, notes: [] });
          await expect(staff.statusChip('RETURNED')).toBeVisible();
          await expect(staff.outcomeLine('RETURNED')).toBeVisible();
          await expect(staff.arrangeRetry, 'the retry control is gone').toHaveCount(0);
          await expect(staff.recordReturn).toHaveCount(0);
          await staff.open(staff.history);
          await expect(staff.history).toContainText(outcomeCopy.failedEntry(formatDateTime(failedAt), d1.user.username, f.note));
          expect(statusEvents(f.trackingNumber).map((event) => event.toStatus), 'the path of the Order').toEqual([
            'CONFIRMED', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'FAILED_DELIVERY', 'RETURNED']);
        });
      } finally {
        await m.context.close();
      }
    });
});

test.describe('E2E-43-04 a stale staff page is refused', () => {
  test('E2E-43-04 D1 delivers while M\'s dialog is open; M\'s save is 409, the page reloads Delivered and nothing is written',
    t5('@regression'), async ({ browser, actors, api }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Request stale');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const p = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const other = await outOrder(mSession, await plainOrder(api, k, products), d1);
      try {
        const staff = requestUi(m.page);
        let afterDelivered: Record<string, unknown> = {};

        await test.step('M opens the dialog on P; D1 records Delivered through the API; M saves: 409', async () => {
          await openDetail(m.page, p);
          const answer = await recordRequestInPage(m.page, 'CUSTOMER_REQUEST', syntheticRequestNote(), async () => {
            await expectOutcomeResponse(await outcomeApi(d1.session).delivered(p.orderId, orderVersion(p.trackingNumber)),
              { id: p.orderId, status: 'DELIVERED', version: orderVersion(p.trackingNumber) });
            afterDelivered = r1Fingerprint(p.trackingNumber);
          });
          await expectStaffError(answer, 409, 'STALE_UPDATE');
        });

        await test.step('the page reloads showing Delivered and the stale notice, with no request control', async () => {
          await expect(staff.statusChip('DELIVERED')).toBeVisible();
          await expect(staff.staleNotice).toBeVisible();
          await expect(staff.requestDialog).toBeHidden();
          await expect(staff.recordRequest).toHaveCount(0);
        });

        await test.step('nothing was written by M: no request row, the version and the R1 fingerprint are D1\'s', async () => {
          expect(cancelRequestRows(p.trackingNumber).request, 'no request row').toBeNull();
          expect(r1Fingerprint(p.trackingNumber), 'the R1 fingerprint is unchanged by the refused save').toEqual(afterDelivered);
        });

        await test.step('positive control: after a reload M records the request on another Out Order', async () => {
          await openDetail(m.page, other);
          const note = syntheticRequestNote();
          const answer = await recordRequestInPage(m.page, 'STORE_CAUSED', note);
          await expectStaffDetailResponse(answer, storedOrderOf(other.trackingNumber), {
            id: other.orderId, version: orderVersion(other.trackingNumber),
            cancellationRequest: { reason: 'STORE_CAUSED', note, notes: [] },
          });
          await expect(staff.recorded).toBeVisible();
        });
      } finally {
        await m.context.close();
      }
    });
});

test.describe('E2E-43-05 invalid input is refused and nothing changes', () => {
  test('E2E-43-05 a missing reason, an empty note and 501 characters send nothing; a valid request and an empty coordination note too',
    t5(), async ({ browser, actors, api }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Request invalid');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const p = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const recorded = recordPage(m.page);
      const valid = syntheticRequestNote();
      const startVersion = orderVersion(p.trackingNumber);
      const start = r1Fingerprint(p.trackingNumber);
      try {
        const staff = requestUi(m.page);

        await test.step('(1c) a valid note and no reason: no inline error, Save request disabled', async () => {
          await openDetail(m.page, p);
          await staff.recordRequest.click();
          await expect(staff.requestHeading).toBeVisible();
          await staff.note.fill(valid);
          await staff.note.press('Tab');
          await expect(staff.reason('CUSTOMER_REQUEST')).not.toBeChecked();
          await expect(staff.reason('STORE_CAUSED')).not.toBeChecked();
          for (const problem of ['required', 'tooLong', 'control'] as const) {
            await expect(staff.noteProblem(problem), 'no inline error without a reason').toHaveCount(0);
          }
          await expect(staff.save).toBeDisabled();
        });

        await test.step('(1a) a reason and the note cleared, then Tab: "required" linked to the field, Save disabled', async () => {
          await staff.reason('CUSTOMER_REQUEST').check();
          await expect(staff.save, 'a reason and a valid note enable Save').toBeEnabled();
          await staff.note.fill('');
          await staff.note.press('Tab');
          await expect(staff.noteProblem('required')).toBeVisible();
          await expect(staff.note).toHaveAccessibleDescription(contains(requestCopy.noteProblem('required')));
          await expect(staff.save).toBeDisabled();
        });

        await test.step('(1b) 501 characters then Tab: the counter overflows, "too long" is linked, Save disabled', async () => {
          await staff.note.fill('x'.repeat(501));
          await staff.note.press('Tab');
          await expect(staff.counter(501)).toBeVisible();
          await expect(staff.noteProblem('tooLong')).toBeVisible();
          await expect(staff.note).toHaveAccessibleDescription(contains(requestCopy.noteProblem('tooLong')));
          await expect(staff.save).toBeDisabled();
          await recorded.settled();
          expect(countRequestCalls(recorded), 'no request command was sent').toBe(0);
          await staff.back.click();
          await expect(staff.requestDialog).toBeHidden();
        });

        await test.step('(2) reload: the version, the request rows and the R1 fingerprint are unchanged', async () => {
          await openDetail(m.page, p);
          expect(orderVersion(p.trackingNumber), 'the version is unchanged').toBe(startVersion);
          expect(cancelRequestRows(p.trackingNumber), 'no request row').toEqual({ request: null, notes: [] });
          expect(r1Fingerprint(p.trackingNumber), 'the R1 fingerprint is unchanged').toEqual(start);
        });

        await test.step('(3) positive control: a valid request is accepted', async () => {
          const answer = await recordRequestInPage(m.page, 'CUSTOMER_REQUEST', valid);
          expect(answer.status(), 'the request is accepted').toBe(200);
          await expectStaffDetailResponse(answer, storedOrderOf(p.trackingNumber), {
            id: p.orderId, version: orderVersion(p.trackingNumber),
            cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: valid, notes: [] },
          });
          await expect(staff.recorded).toBeVisible();
        });

        const afterRequest = {
          version: orderVersion(p.trackingNumber), rows: cancelRequestRows(p.trackingNumber), r1: r1Fingerprint(p.trackingNumber),
        };

        await test.step('(4) the note dialog: an empty note then Tab shows "required" linked; Save note disabled; no note request', async () => {
          await staff.addNote.click();
          await expect(staff.noteHeading).toBeVisible();
          await staff.coordinationNote.focus();
          await staff.coordinationNote.press('Tab');
          await expect(staff.coordinationProblem('required')).toBeVisible();
          await expect(staff.coordinationNote).toHaveAccessibleDescription(contains(requestCopy.noteProblem('required')));
          await expect(staff.saveNote).toBeDisabled();
          await recorded.settled();
          expect(countNoteCalls(recorded), 'no note command was sent').toBe(0);
          await staff.noteBack.click();
          await expect(staff.noteDialog).toBeHidden();
        });

        await test.step('(5) reload: the version and the note rows are as after the accepted request', async () => {
          await openDetail(m.page, p, { reason: 'CUSTOMER_REQUEST', note: valid, notes: [] });
          expect(orderVersion(p.trackingNumber), 'the version is unchanged since the request').toBe(afterRequest.version);
          expect(cancelRequestRows(p.trackingNumber), 'the rows are unchanged since the request').toEqual(afterRequest.rows);
          expect(r1Fingerprint(p.trackingNumber), 'the R1 fingerprint is unchanged since the request').toEqual(afterRequest.r1);
          await recorded.settled();
          expect(countRequestCalls(recorded), 'exactly the accepted request was sent').toBe(1);
          expect(countNoteCalls(recorded), 'no note was sent').toBe(0);
        });
      } finally {
        await m.context.close();
      }
    });
});

test.describe('E2E-43-06 wrong actors and wrong statuses see no controls', () => {
  test('E2E-43-06 K, G and D1 see no request control; Out, Ready and Delivered show exactly the right staff controls',
    t5('@security', '@cross-08-43', '@cross-38-43'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Request controls');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const kOut = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const placedG = await guestReviewOrder(playwright, 'plain', products);
      const gOut = await outOrder(mSession, placedG, d1);
      const mOut = await outOrder(mSession, await plainOrder(api, k, products), d1);
      const ready = await readyOrder(mSession, await plainOrder(api, k, products), d1);
      const delivered = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
      const kPage = await userContext(browser, k, null);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      const dp = await userContext(browser, d1.user);
      const kRecorded = recordPage(kPage.page);
      const dRecorded = recordPage(dp.page);
      const commandPath = /\/(cancellation-request|returned)(\/|$)/;
      const commandsOf = (recording: { calls: { method: string; path: string }[] }) =>
        recording.calls.filter((call) => call.method === 'POST' && commandPath.test(call.path));
      try {
        const staff = requestUi(m.page);
        const cancel = staffCancelUi(m.page);
        const gPage = await guest.newPage();
        const gRecorded = recordPage(gPage);

        await test.step('K opens the Out Order: no request, note or return control, and no command request', async () => {
          await openCustomerOrder(kPage.page, kOut, 'SUPPORT');
          const view = requestUi(kPage.page);
          for (const control of [view.recordRequest, view.addNote, view.recordReturn]) await expect(control).toHaveCount(0);
          await kRecorded.settled();
          expect(commandsOf(kRecorded), 'K sent no command request').toEqual([]);
        });

        await test.step('G opens the guest Order on /track: no request, note or return control, and no command request', async () => {
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          const answer = await trackOrder(gPage, gOut.trackingNumber, placedG.password);
          expect(answer.current?.status(), 'the tracked Order is read').toBe(200);
          await expectGuestView(gPage, 'OUT_FOR_DELIVERY');
          const view = requestUi(gPage);
          for (const control of [view.recordRequest, view.addNote, view.recordReturn]) await expect(control).toHaveCount(0);
          await gRecorded.settled();
          expect(commandsOf(gRecorded), 'G sent no command request').toEqual([]);
        });

        await test.step('D1 opens the staff Order URL: the account page replaces it and no command request is sent', async () => {
          await settledGoto(dp.page, staffOrderRoutes.detailPage(kOut.orderId));
          await expect(dp.page, 'a DeliveryPerson is sent to the account page').toHaveURL('/account');
          const view = requestUi(dp.page);
          for (const control of [view.recordRequest, view.addNote, view.recordReturn]) await expect(control).toHaveCount(0);
          await dRecorded.settled();
          expect(commandsOf(dRecorded), 'D1 sent no command request').toEqual([]);
        });

        await test.step('M on an Out Order without a request: Record cancellation request, and no Record return', async () => {
          await openDetail(m.page, mOut);
          await expect(staff.statusChip('OUT_FOR_DELIVERY')).toBeVisible();
          await expect(staff.recordRequest).toBeVisible();
          await expect(staff.recordReturn).toHaveCount(0);
          await expect(staff.addNote).toHaveCount(0);
        });

        await test.step('M on a Ready Order: Ticket 38 Cancel order and no request control', async () => {
          await openDetail(m.page, ready);
          await expect(staff.statusChip('READY_FOR_DELIVERY')).toBeVisible();
          await expect(cancel.cancelAction).toBeVisible();
          await expect(staff.recordRequest).toHaveCount(0);
          await expect(staff.recordReturn).toHaveCount(0);
        });

        await test.step('M on a Delivered Order: neither Cancel order nor a request control', async () => {
          await openDetail(m.page, delivered);
          await expect(staff.statusChip('DELIVERED')).toBeVisible();
          await expect(cancel.cancelAction).toHaveCount(0);
          await expect(staff.recordRequest).toHaveCount(0);
          await expect(staff.recordReturn).toHaveCount(0);
        });

        await test.step('positive control: M records the request on the Out Order and Record return appears', async () => {
          await openDetail(m.page, mOut);
          const note = syntheticRequestNote();
          const answer = await recordRequestInPage(m.page, 'CUSTOMER_REQUEST', note);
          await expectStaffDetailResponse(answer, storedOrderOf(mOut.trackingNumber), {
            id: mOut.orderId, version: orderVersion(mOut.trackingNumber),
            cancellationRequest: { reason: 'CUSTOMER_REQUEST', note, notes: [] },
          });
          await expect(staff.recordReturn).toBeVisible();
          await expect(staff.recordRequest).toHaveCount(0);
        });
      } finally {
        await dp.context.close();
        await guest.close();
        await kPage.context.close();
        await m.context.close();
      }
    });
});
