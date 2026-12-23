import { readFileSync, statSync } from 'node:fs';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { formatDateTime, recordPage, storedText } from './accountRecoverySupport';
import { ApiSession, apiStaff } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, signInWithCart, test } from './cartSupport';
import { expectCancelState, openCustomerOrder, refundWording } from './cancellationSupport';
import {
  addNoteInPage, byLine, cancelRequestResponseWhere, cancelRequestRows, coordinationNoteResponseWhere, countNoteCalls,
  countRequestCalls, deliveryRequestCopy, expectRequestLine, notedOrder, openRequestDetail, queueRequestChip, r1Fingerprint,
  recordRequestInPage, requestCardUi, requestCopy, requestedOrder, requestKeysIn, requestUi, syntheticCoordinationNote,
  syntheticRequestNote,
} from './cancellationRequestSupport';
import { syntheticRecipient } from './checkoutSupport';
import { collectedExpectation, collectionApi, collectionRows, deliveredAt, minuteFloor, recordBody } from './codCollectionSupport';
import {
  expectCustomerOrder, expectGuestView, expectOutcomeResponse, isReturnedRequest, outcomeApi, outcomeCopy, outOrder,
  reloadGuestTracking, returnedResponseWhere,
} from './deliveryOutcomeSupport';
import { deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { guestOrderRoutes, guestOrdersUi } from './guestOrdersSupport';
import { expectTrackedOrder, guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { holdsAny, orderHistoryCopy } from './orderHistorySupport';
import { accentColour, encodedForms } from './profileSupport';
import { refundRows } from './refundSupport';
import {
  expectStaffDetailResponse, expectStaffError, expectStaleAnswer, orderVersion, queueHit, queueUi, staffOrderRoutes,
  staffOrdersApi, staffOrdersCopy, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, injection, watchForInjection } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, apiUrl, frontendUrl } from './testApi';

/**
 * Coordinating a cancellation after dispatch: the request, the coordination notes and the real outcome, against the real
 * jar, PostgreSQL and the built Next server. Staff queues are global, so each case names its Orders by Tracking Number;
 * each DeliveryPerson is fresh, so its list is asserted exactly. No Tracking Number, Order id, password, recipient or
 * note is written to a title or message. No bare `page.reload()` or `page.goto()`: `openRequestDetail`, `settledGoto` and
 * the delivery and guest tracking page objects wait for the network first.
 */

/** `encodedForms` plus the JSON-escaped form, so markup is still found in an answer body or a log line. */
const scanForms = (value: string): string[] => [...encodedForms(value), JSON.stringify(value).slice(1, -1)];

/** The Order answers (staff, customer, guest and delivery) whose every answer is `no-store`. */
const orderAnswer = /^\/api\/(staff\/orders|user\/me\/orders|guest-orders|delivery\/orders)(\/|$)/;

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

/**
 * Loads the staff queue, shows the All-tab row of `order` on the page the API reports and checks its chip: the queue
 * item flag, the "Cancel requested" chip and the status cell (Out has no queue tab of its own).
 */
async function expectQueueRow(page: Page, session: ApiSession, order: { trackingNumber: string }, flagged: boolean,
  status: keyof typeof staffOrdersCopy.status): Promise<void> {
  const hit = await queueHit(session, order.trackingNumber, 'ALL');
  expect(hit.item.cancellationRequested, 'the queue item flag').toBe(flagged);
  const queue = queueUi(page);
  await queue.load(() => settledGoto(page, staffOrderRoutes.queuePage));
  const shown = await queue.showRow(order.trackingNumber, 'ALL');
  expect(shown.pageIndex, 'on the page the API reports').toBe(hit.pageIndex);
  // The chip sits in the status cell after the status chip, so the cell text carries it when flagged.
  await expect(queue.statusCell(order.trackingNumber))
    .toHaveText(flagged ? `${staffOrdersCopy.status[status]} ${requestCopy.chip}` : staffOrdersCopy.status[status]);
  await expect(queueRequestChip(page, order.trackingNumber), flagged ? 'the Cancel requested chip' : 'no chip')
    .toHaveCount(flagged ? 1 : 0);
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

/** Replaces the value of the focused input with `value` by keyboard. */
async function typeInto(page: Page, control: Locator, value: string): Promise<void> {
  await control.focus();
  await page.keyboard.press('Control+A');
  await page.keyboard.type(value);
}

function escaped(text: string): RegExp {
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
}

/** The pressable area of a radio: its label when it has one, else the radio itself. */
function radioTarget(radio: Locator): Locator {
  return radio.locator('xpath=(ancestor::label[1] | self::*)[1]');
}

test('E2E-43-01 M records a request and a note; K and D1 see it; D1 delivers anyway; the note stays with staff',
  {
    tag: ['@t43', '@t43-T5', '@t43-T6', '@regression', '@security', '@cross-33-43', '@cross-35-43', '@cross-40-43',
      '@cross-41-43', '@cross-42-43'],
  }, async ({ browser, actors, api }) => {
    test.setTimeout(360_000);
    const logOffset = statSync(apiLogPath).size;
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Request journey');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(m.user);
    const rk = syntheticRecipient();
    const p = await outOrder(mSession, await plainOrder(api, k, products, rk), d1);
    const other = await outOrder(mSession, await plainOrder(api, k, products), d1);
    const requestNote = `${injection.categoryName} ${syntheticRequestNote()}`;
    const coordination = `${injection.categoryName} ${syntheticCoordinationNote()}`;
    const before = r1Fingerprint(p.trackingNumber);
    const kPage = await userContext(browser, k, null);
    const dp = await userContext(browser, d1.user);
    const staffRecorded = recordPage(m.page);
    const kRecorded = recordPage(kPage.page);
    const deliveryRecorded = recordPage(dp.page);
    const watch = watchForInjection(m.page);
    const caching = recordOrderCaching([m.context, kPage.context, dp.context]);
    const titles: string[] = [];
    const stored: string[] = [];
    const keep = async (page: Page): Promise<void> => {
      titles.push(await page.title());
      stored.push(await storedText(page));
    };
    try {
      const staff = requestUi(m.page);
      const card = requestCardUi(dp.page);
      const changed = card.main.locator('[role="status"], [aria-live="polite"]')
        .filter({ hasText: deliveryRequestCopy.changed });
      const hidden = [requestNote, coordination, requestCopy.reason('CUSTOMER_REQUEST'), m.user.username];
      let requestId = '';

      await test.step('K opens the Out Order: the support line, no Cancel button', async () => {
        await openCustomerOrder(kPage.page, p, 'SUPPORT');
        await expectCancelState(kPage.page, 'SUPPORT');
      });

      await test.step('D1 opens My deliveries before the request: both cards are plain', async () => {
        const listed = await card.openFromAccount();
        expect(listed.items.map((item) => item.id).sort(), 'positive control: D1 lists both Orders')
          .toEqual([p.orderId, other.orderId].sort());
        await expect(card.outChip(p.trackingNumber), 'P shows the ordinary Out chip before the request').toBeVisible();
        await expect(card.requestChip(p.trackingNumber)).toHaveCount(0);
        await card.expectDeliveredStyle(p.trackingNumber, false);
      });

      await test.step('M presses Record cancellation request, picks the customer reason, saves: "Cancellation request recorded."', async () => {
        await openRequestDetail(m.page, p);
        await expect(staff.statusChip('OUT_FOR_DELIVERY')).toBeVisible();
        await expect(staff.cardHeading, 'no card before a request').toHaveCount(0);
        const answer = await recordRequestInPage(m.page, 'CUSTOMER_REQUEST', requestNote);
        requestId = answer.headers()['x-request-id'] ?? '';
        expect(answer.headers()['cache-control'], 'the request answer is no-store').toBe('no-store');
        const detail = await expectStaffDetailResponse(answer, storedOrderOf(p.trackingNumber), {
          id: p.orderId, version: orderVersion(p.trackingNumber),
          cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [] },
        });
        expect(detail.status, 'the request does not move the status').toBe('OUT_FOR_DELIVERY');
        await expect(staff.recorded).toBeVisible();
      });

      await test.step('M reloads: the open card shows the reason, the note, the time and actor; no History entry for it', async () => {
        const detail = await openRequestDetail(m.page, p, { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [] });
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
        expect(answer.headers()['cache-control'], 'the note answer is no-store').toBe('no-store');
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

      await test.step('M reloads: both markup notes are literal text, never elements, and nothing runs', async () => {
        await openRequestDetail(m.page, p, { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordination] });
        await expect(staff.card).toContainText(requestNote);
        await expect(staff.card).toContainText(coordination);
        await expect(staff.cardText(requestNote).locator('svg, img, script'), 'the request note is text, not elements')
          .toHaveCount(0);
        await expect(staff.notes.locator('svg, img, script'), 'the coordination notes are text, not elements').toHaveCount(0);
        await watch.assertInert();
        await keep(m.page);
      });

      await test.step('the All-tab queue row of P shows the chip "Cancel requested"; a plain Out row does not', async () => {
        await expectQueueRow(m.page, mSession, p, true, 'OUT_FOR_DELIVERY');
        await expectQueueRow(m.page, mSession, other, false, 'OUT_FOR_DELIVERY');
      });

      await test.step('K reloads: Out for delivery and the information line; no note, reason, actor, refund or Cancel', async () => {
        await openCustomerOrder(kPage.page, p, 'REQUESTED');
        await expectRequestLine(kPage.page, true);
        const text = await kPage.page.getByRole('main').innerText();
        expect(holdsAny(text, [...hidden, d1.user.username]), 'no note, reason or actor on the page').toBe(false);
        expect(refundWording.test(text), 'no refund wording while the request is open').toBe(false);
        expect(holdsAny(text, [orderHistoryCopy.statusCancelled, orderHistoryCopy.statusReturned]),
          'no Cancelled or Returned wording before the outcome').toBe(false);
        await keep(kPage.page);
      });

      await test.step('D1\'s stale Delivered is refused; the refreshed card shows the chip and the warning', async () => {
        const events = statusEvents(p.trackingNumber);
        const stale = await card.deliver(p.trackingNumber);
        await expectStaleAnswer(stale.answer);
        await expect(changed, 'the changed notice').toBeVisible();
        expect(statusEvents(p.trackingNumber), 'no Delivered row was written').toEqual(events);
        expect(stale.list.items.find((item) => item.id === p.orderId)?.cancellationRequested, 'P stays listed, flagged')
          .toBe(true);
        expect(stale.list.items.find((item) => item.id === other.orderId)?.cancellationRequested, 'the other card is not')
          .toBe(false);
        await expect(card.requestChip(p.trackingNumber), 'the refreshed card shows the chip').toBeVisible();
        await expect(card.outChip(p.trackingNumber), 'the Out chip is replaced').toHaveCount(0);
        await expect(card.warning(p.trackingNumber), 'and the warning').toBeVisible();
        await card.expectDeliveredStyle(p.trackingNumber, true);
        await expect(card.outChip(other.trackingNumber), 'positive control: the plain card keeps the Out chip').toBeVisible();
        await expect(card.requestChip(other.trackingNumber)).toHaveCount(0);
        await expect(card.warning(other.trackingNumber)).toHaveCount(0);
        await card.expectDeliveredStyle(other.trackingNumber, false);
        expect(holdsAny(await card.card(p.trackingNumber).innerText(), hidden), 'no note, reason or actor for D1').toBe(false);
        expect(cancelRequestRows(p.trackingNumber).request?.note, 'the request is still open').toBe(requestNote);
        await keep(dp.page);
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
        const detail = await openRequestDetail(m.page, p,
          { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordination] });
        total = detail.summary.total;
        expect(detail.cancellationRequest?.outcome, 'the outcome is Delivered').toBe('DELIVERED');
        await expect(staff.statusChip('DELIVERED')).toBeVisible();
        await expect(staff.outcomeLine('DELIVERED')).toBeVisible();
        await expect(staff.openHint).toHaveCount(0);
        await expect(staff.addNote).toHaveCount(0);
        await expect(staff.recordRequest).toHaveCount(0);
        await keep(m.page);
        await expectQueueRow(m.page, mSession, p, false, 'DELIVERED');
      });

      await test.step('M records the COD collection of the payable: 200 and still Delivered', async () => {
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
        await keep(kPage.page);
      });

      await test.step('database: one request row, one note row, one Delivered row by D1 and no refund row', async () => {
        const rows = cancelRequestRows(p.trackingNumber);
        expect(rows.request?.reason, 'one request row').toBe('CUSTOMER_REQUEST');
        expect(rows.notes.map((row) => row.note), 'one note row').toEqual([coordination]);
        expect(statusEvents(p.trackingNumber).filter((event) => event.toStatus === 'DELIVERED').map((event) => event.actor),
          'one Delivered row by D1').toEqual([d1.user.username]);
        expect(refundRows(p.trackingNumber), 'no refund request row').toEqual([]);
      });

      const values = [p.trackingNumber, rk.recipientName, rk.mobile, rk.addressLine, requestNote, coordination,
        requestCopy.reason('CUSTOMER_REQUEST'), products.plain.name].flatMap(scanForms);
      await test.step('no request data in K\'s or D1\'s answers; no value in a URL, title, storage or console', async () => {
        await staffRecorded.settled();
        await kRecorded.settled();
        await deliveryRecorded.settled();
        for (const recorded of [kRecorded, deliveryRecorded]) {
          expect(recorded.calls.some((call) => call.text !== ''), 'positive control: JSON answers were read').toBe(true);
          expect(holdsAny(recorded.calls.map((call) => call.text).join('\n'),
            [...scanForms(requestNote), ...scanForms(coordination), m.user.username]),
          'no customer or delivery answer holds a note or the actor').toBe(false);
          expect(recorded.calls.flatMap((call) => requestKeysIn(call.text)),
            'no request key in a customer or delivery answer').toEqual([]);
        }
        const all = [staffRecorded, kRecorded, deliveryRecorded];
        expect(holdsAny(all.flatMap((recorded) => recorded.urls).join('\n'), values), 'no value in a URL').toBe(false);
        expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
        expect(holdsAny(stored.join('\n'), values), 'no value in storage or cookies').toBe(false);
        expect(holdsAny(all.flatMap((recorded) => recorded.console).join('\n'), values), 'no value in the console').toBe(false);
        expect(caching.length > 0, 'positive control: Order answers were recorded').toBe(true);
        for (const answer of caching) expect(answer.cacheControl, 'every Order answer is no-store').toBe('no-store');
      });

      await test.step('the API log holds the request status line and none of the values', async () => {
        let slice = '';
        await expect.poll(() => {
          slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
          return hasStatusLog(slice, requestId, 200);
        }, { message: 'the API log has the request status line', timeout: 10_000 }).toBe(true);
        expect(holdsAny(slice, values), 'the log holds no Order value or note').toBe(false);
      });
    } finally {
      await dp.context.close();
      await kPage.context.close();
      await m.context.close();
    }
  });

test('E2E-43-02 an Admin records a request and the return of a guest Order; the guest and D1 see the result after a reload',
  { tag: ['@t43', '@t43-T5', '@t43-T7', '@smoke', '@security', '@cross-30-43', '@cross-41-43', '@cross-44-43'] },
  async ({ browser, actors, api, playwright }) => {
    test.setTimeout(360_000);
    const logOffset = statSync(apiLogPath).size;
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Request guest return');
    const d1 = await deliveryPerson(api);
    const mod = await apiStaff(api, 'MODERATOR');
    const rg = syntheticRecipient();
    const placed = await guestReviewOrder(playwright, 'plain', products, rg);
    const g1 = await outOrder(mod.session, placed, d1);
    const requestNote = `${injection.categoryName} ${syntheticRequestNote()}`;
    const coordination = `${injection.categoryName} ${syntheticCoordinationNote()}`;
    const m = await staffContext(browser, 'moderator');
    const a = await staffContext(browser, 'admin');
    const guest = await browser.newContext({ baseURL: frontendUrl });
    const dp = await userContext(browser, d1.user);
    const staffRecorded = recordPage(a.page);
    const deliveryRecorded = recordPage(dp.page);
    const watch = watchForInjection(a.page);
    const caching = recordOrderCaching([a.context, guest, dp.context]);
    const titles: string[] = [];
    const stored: string[] = [];
    const keep = async (page: Page): Promise<void> => {
      titles.push(await page.title());
      stored.push(await storedText(page));
    };
    try {
      const staff = requestUi(a.page);
      const delivery = requestCardUi(dp.page);
      const gPage = await guest.newPage();
      const guestRecorded = recordPage(gPage);
      const hidden = [requestNote, coordination, requestCopy.reason('CUSTOMER_REQUEST'), a.user.username, d1.user.username];
      let requestId = '';

      await test.step('A opens the Out guest Order, records a request: the open card, still Out for delivery', async () => {
        await openRequestDetail(a.page, g1);
        await expect(staff.statusChip('OUT_FOR_DELIVERY'), 'positive control: the Order is Out for delivery').toBeVisible();
        await expect(staff.cardHeading, 'no card before a request').toHaveCount(0);
        const answer = await recordRequestInPage(a.page, 'CUSTOMER_REQUEST', requestNote);
        requestId = answer.headers()['x-request-id'] ?? '';
        expect(answer.headers()['cache-control'], 'the request answer is no-store').toBe('no-store');
        await expectStaffDetailResponse(answer, storedOrderOf(g1.trackingNumber), { id: g1.orderId,
          version: orderVersion(g1.trackingNumber),
          cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [] } });
        await expect(staff.recorded).toBeVisible();
        await openRequestDetail(a.page, g1, { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [] });
        await expect(staff.cardHeading, 'the open card').toBeVisible();
        await expect(staff.openHint).toBeVisible();
        await expect(staff.statusChip('OUT_FOR_DELIVERY'), 'still Out for delivery').toBeVisible();
        await expect(staff.recordReturn, 'Record return is offered').toBeVisible();
        await expect(staff.recordRequest, 'the request already exists').toHaveCount(0);
        const rows = cancelRequestRows(g1.trackingNumber);
        expect(rows.request?.note, 'one request row with the note').toBe(requestNote);
        expect(rows.notes, 'no note row').toEqual([]);
      });

      await test.step('A adds a coordination note: both markup notes are literal text after a reload and nothing runs', async () => {
        const before = r1Fingerprint(g1.trackingNumber);
        const noted = await addNoteInPage(a.page, coordination);
        expect(noted.headers()['cache-control'], 'the note answer is no-store').toBe('no-store');
        await expectStaffDetailResponse(noted, storedOrderOf(g1.trackingNumber), { id: g1.orderId,
          version: orderVersion(g1.trackingNumber),
          cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordination] } });
        await expect(staff.noteAdded).toBeVisible();
        expect(r1Fingerprint(g1.trackingNumber), 'the note changed nothing else').toEqual(before);
        await openRequestDetail(a.page, g1, { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordination] });
        await expect(staff.card).toContainText(requestNote);
        await expect(staff.card).toContainText(coordination);
        await expect(staff.cardText(requestNote).locator('svg, img, script'), 'the request note is text, not elements')
          .toHaveCount(0);
        await expect(staff.notes.locator('svg, img, script'), 'the coordination notes are text, not elements').toHaveCount(0);
        await watch.assertInert();
        await keep(a.page);
      });

      await test.step('before: G signs in at /track and sees Out for delivery with the line and no note', async () => {
        await settledGoto(gPage, guestTrackingRoutes.formPage);
        const tracked = await trackOrder(gPage, g1.trackingNumber, placed.password);
        expect(tracked.current?.status(), 'the tracked Order is read').toBe(200);
        expectTrackedOrder(await tracked.current!.json(), storedOrderOf(g1.trackingNumber),
          { placedAt: g1.placedAt, cancellation: 'REQUESTED' });
        await expectGuestView(gPage, 'OUT_FOR_DELIVERY', hidden);
        await expectRequestLine(gPage, true);
        await keep(gPage);
      });

      await test.step('before: D1 holds G1 with the request chip and warning and no note', async () => {
        const listed = await delivery.openFromAccount();
        expect(listed.items.map((item) => item.id), 'G1 is to deliver').toEqual([g1.orderId]);
        await expect(delivery.requestChip(g1.trackingNumber)).toBeVisible();
        await expect(delivery.warning(g1.trackingNumber)).toBeVisible();
        expect(holdsAny(await delivery.card(g1.trackingNumber).innerText(), hidden), 'no note, reason or actor for D1')
          .toBe(false);
        await keep(dp.page);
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
          cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordination] },
        });
        expect(detail.status, 'Returned').toBe('RETURNED');
        await expect(staff.returnRecorded).toBeVisible();
      });

      await test.step('D1\'s late Delivered says already updated, G1 leaves the list and nothing is written', async () => {
        await expect(delivery.requestChip(g1.trackingNumber), 'positive control: the card is still open').toBeVisible();
        const events = statusEvents(g1.trackingNumber);
        const stale = await delivery.deliver(g1.trackingNumber);
        await expectStaleAnswer(stale.answer);
        await expect(delivery.alreadyUpdated, 'the already-updated notice').toBeVisible();
        await expect(delivery.card(g1.trackingNumber), 'G1 left the list').toHaveCount(0);
        expect(stale.list.items.map((item) => item.id), 'the list no longer holds G1').not.toContain(g1.orderId);
        expect(statusEvents(g1.trackingNumber), 'no Delivered row was written').toEqual(events);
        expect(events.at(-1)?.toStatus, 'G1 stays Returned').toBe('RETURNED');
        expect((await delivery.reload()).items, 'nothing left to deliver').toEqual([]);
        await expect(delivery.card(g1.trackingNumber)).toHaveCount(0);
        await keep(dp.page);
      });

      await test.step('A reloads: Returned, "Parcel returned to the store.", History Out to Returned by A, no more controls', async () => {
        const detail = await openRequestDetail(a.page, g1,
          { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordination] });
        await expect(staff.statusChip('RETURNED')).toBeVisible();
        await expect(staff.outcomeLine('RETURNED')).toBeVisible();
        await staff.open(staff.history);
        const at = detail.history.find((entry) => entry.status === 'RETURNED')!.at;
        await expect(staff.history).toContainText(outcomeCopy.returnedEntry(formatDateTime(at), a.user.username));
        await expect(staff.outcomeControls).toHaveCount(0);
        await expect(staff.recordReturn, 'no control is left on a Returned Order').toHaveCount(0);
        await expect(staff.addNote).toHaveCount(0);
        const events = statusEvents(g1.trackingNumber);
        expect(events.at(-1)?.fromStatus, 'the return came from Out').toBe('OUT_FOR_DELIVERY');
        expect(events.at(-1)?.toStatus, 'Returned').toBe('RETURNED');
        expect(events.at(-1)?.actor, 'by A').toBe(a.user.username);
        await keep(a.page);
      });

      await test.step('G reloads: Returned, no information line, no refund action', async () => {
        expect(await reloadGuestTracking(gPage), 'the guest view reloads').toBe(200);
        await expectGuestView(gPage, 'RETURNED', hidden);
        await expectRequestLine(gPage, false);
        expect(refundWording.test(await gPage.getByRole('main').innerText()), 'no refund wording').toBe(false);
        await keep(gPage);
      });

      await test.step('M finds G1 on the staff guest-order list as Returned, with no chip', async () => {
        const guestList = guestOrdersUi(m.page);
        await guestList.load(() => settledGoto(m.page, guestOrderRoutes.page));
        await guestList.filterBy({ trackingNumber: g1.trackingNumber });
        await expect(guestList.statusCell(g1.trackingNumber)).toHaveText(staffOrdersCopy.status.RETURNED);
        await expect(m.page.getByRole('main').getByText(requestCopy.chip, { exact: true }), 'the search has no chip')
          .toHaveCount(0);
      });

      await test.step('database: one Returned row by A, one request and note, no cash recorded and no refund row', async () => {
        expect(statusEvents(g1.trackingNumber).filter((event) => event.toStatus === 'RETURNED')
          .map((event) => event.actor), 'one Returned row by A').toEqual([a.user.username]);
        const rows = cancelRequestRows(g1.trackingNumber);
        expect(rows.request?.note, 'one request row with the note').toBe(requestNote);
        expect(rows.notes.map((row) => row.note), 'one note row').toEqual([coordination]);
        expect(collectionRows(g1.trackingNumber), 'no cash recorded').toEqual([]);
        expect(refundRows(g1.trackingNumber), 'no refund request row').toEqual([]);
      });

      const values = [g1.trackingNumber, rg.recipientName, rg.mobile, rg.addressLine, placed.password, requestNote,
        coordination, requestCopy.reason('CUSTOMER_REQUEST'), products.plain.name].flatMap(scanForms);
      await test.step('no request data in G\'s or D1\'s answers; no value in a URL, title, storage or console', async () => {
        await staffRecorded.settled();
        await guestRecorded.settled();
        await deliveryRecorded.settled();
        for (const recorded of [guestRecorded, deliveryRecorded]) {
          expect(recorded.calls.some((call) => call.text !== ''), 'positive control: JSON answers were read').toBe(true);
          expect(holdsAny(recorded.calls.map((call) => call.text).join('\n'),
            [...scanForms(requestNote), ...scanForms(coordination), a.user.username]),
          'no guest or delivery answer holds a note or the actor').toBe(false);
          expect(recorded.calls.flatMap((call) => requestKeysIn(call.text)),
            'no request key in a guest or delivery answer').toEqual([]);
        }
        const all = [staffRecorded, guestRecorded, deliveryRecorded];
        expect(holdsAny(all.flatMap((recorded) => recorded.urls).join('\n'), values), 'no value in a URL').toBe(false);
        expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
        expect(holdsAny(stored.join('\n'), values), 'no value in storage or cookies').toBe(false);
        expect(holdsAny(all.flatMap((recorded) => recorded.console).join('\n'), values), 'no value in the console').toBe(false);
        expect(caching.length > 0, 'positive control: Order answers were recorded').toBe(true);
        for (const answer of caching) expect(answer.cacheControl, 'every Order answer is no-store').toBe('no-store');
      });

      await test.step('the API log holds the request status line and none of the values', async () => {
        let slice = '';
        await expect.poll(() => {
          slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
          return hasStatusLog(slice, requestId, 200);
        }, { message: 'the API log has the request status line', timeout: 10_000 }).toBe(true);
        expect(holdsAny(slice, values), 'the log holds no Order value, password or note').toBe(false);
      });
    } finally {
      await dp.context.close();
      await guest.close();
      await a.context.close();
      await m.context.close();
    }
  });

test('E2E-43-04 D1 delivers while the request dialog of M is open; the save is refused and the page reloads Delivered',
  { tag: ['@chrome-only', '@t43', '@t43-T5', '@regression'] }, async ({ browser, actors, api }) => {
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
        await openRequestDetail(m.page, p);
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
        await openRequestDetail(m.page, other);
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

test('E2E-43-21 the request, the note and the return work by keyboard, with labels, announcements, 44 px targets and no overflow',
  { tag: ['@t43', '@t43-T7', '@a11y', '@compat'] }, async ({ page, browser, actors, api, playwright }) => {
    test.setTimeout(360_000);
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Cancel access');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const mod = await apiStaff(api, 'MODERATOR');
    const dialogOrder = await outOrder(mod.session, await plainOrder(api, k, products), d1);
    const p = await outOrder(mod.session, await plainOrder(api, k, products), d1);
    const cardOrder = await notedOrder(mod.session,
      await requestedOrder(mod.session, await outOrder(mod.session, await plainOrder(api, k, products), d1)));
    const gOut = await guestReviewOrder(playwright, 'plain', products);
    const g = { ...gOut, ...(await requestedOrder(mod.session, await outOrder(mod.session, gOut, d1))) };
    await page.setViewportSize({ width: 375, height: 812 });
    let accent = '';
    const guest = await browser.newContext({ baseURL: frontendUrl, viewport: { width: 375, height: 812 } });
    const m = await staffContext(browser, 'moderator');
    const dp = await userContext(browser, d1.user);
    try {
      const ui = requestUi(m.page);
      const calls = recordPage(m.page);
      const returnCalls = () => calls.calls.filter((call) => isReturnedRequest(new URL(`${call.path}${call.query}`, apiUrl),
        call.method)).length;
      const requestNote = syntheticRequestNote();
      const coordinationNote = syntheticCoordinationNote();

      await test.step('375 px: the request dialog has no overflow, a labelled radio group and note, and 44 px targets', async () => {
        await m.page.setViewportSize({ width: 375, height: 812 });
        accent = await accentColour(m.page);
        expect(accent, 'the accent colour is read from the site').not.toBe('rgb(0, 0, 0)');
        await openRequestDetail(m.page, dialogOrder);
        await ui.recordRequest.click();
        await expect(ui.requestHeading).toBeVisible();
        await expect(ui.reasonGroup, 'the radio group is named by its legend').toBeVisible();
        await expect(ui.reasons, 'two reasons, no default').toHaveCount(2);
        await expect(ui.reason('CUSTOMER_REQUEST')).not.toBeChecked();
        await expect(ui.reason('STORE_CAUSED')).not.toBeChecked();
        await expect(ui.note, 'the note is labelled').toHaveAccessibleName(/\S/);
        await expectTargets([radioTarget(ui.reason('CUSTOMER_REQUEST')), radioTarget(ui.reason('STORE_CAUSED')), ui.note, ui.save,
          ui.back]);
        await expectNoOverflow(m.page, 'the request dialog at 375 px');
        await ui.back.click();
        await expect(ui.requestDialog).toBeHidden();
        expect(countRequestCalls(calls), 'Back sends nothing').toBe(0);
      });

      await test.step('375 px: the staff detail with the card and a note has no overflow; the status and the open hint are text', async () => {
        await openRequestDetail(m.page, cardOrder, { reason: cardOrder.reason, note: cardOrder.note, notes: cardOrder.notes });
        await expect(ui.cardHeading).toBeVisible();
        await expect(ui.statusChip('OUT_FOR_DELIVERY'), 'the status is text').toBeVisible();
        await expect(ui.openHint, 'the open state is text').toBeVisible();
        await expect(ui.notes, 'the note is listed').toHaveCount(1);
        await expectTargets([ui.addNote, ui.recordReturn]);
        await expectNoOverflow(m.page, 'the staff detail with the card and notes at 375 px');
      });

      await test.step('1280 px keyboard: Record cancellation request opens a labelled, trapped dialog; Escape and Back return focus and send nothing', async () => {
        await m.page.setViewportSize({ width: 1280, height: 900 });
        await openRequestDetail(m.page, p);
        await expectNoOverflow(m.page, 'the staff detail');
        await tabTo(m.page, ui.recordRequest);
        expect(await outlineColour(ui.recordRequest), 'amber focus ring on Record cancellation request').toBe(accent);
        await expectTargets([ui.recordRequest]);
        await m.page.keyboard.press('Enter');
        await expect(ui.requestHeading).toBeVisible();
        await expect(ui.requestDialog, 'the dialog is labelled by its title').toHaveAccessibleName(/\S/);
        await expect(ui.reasonGroup, 'the legend names the group').toHaveAccessibleName(escaped(requestCopy.reasonLegend));
        await expect(ui.note, 'the note is labelled').toHaveAccessibleName(/\S/);
        await expectTargets([ui.save, ui.back, ui.note]);
        await expectFocusTrapped(m.page, ui.requestDialog);
        await tabTo(m.page, ui.reason('CUSTOMER_REQUEST'), 12);
        await m.page.keyboard.press('Space');
        await expect(ui.reason('CUSTOMER_REQUEST'), 'Space picks the focused reason').toBeChecked();
        await m.page.keyboard.press('ArrowDown');
        await expect(ui.reason('STORE_CAUSED'), 'the arrow key moves the choice').toBeChecked();
        await m.page.keyboard.press('ArrowUp');
        await expect(ui.reason('CUSTOMER_REQUEST')).toBeChecked();
        await m.page.keyboard.press('Escape');
        await expect(ui.requestDialog).toBeHidden();
        await expect(ui.recordRequest, 'Escape returns focus to Record cancellation request').toBeFocused();
        expect(countRequestCalls(calls), 'Escape sends nothing').toBe(0);
        await m.page.keyboard.press('Enter');
        await expect(ui.requestHeading).toBeVisible();
        await expect(ui.reason('CUSTOMER_REQUEST'), 'a reopened dialog starts empty').not.toBeChecked();
        await tabTo(m.page, ui.back, 12);
        await m.page.keyboard.press('Enter');
        await expect(ui.requestDialog).toBeHidden();
        await expect(ui.recordRequest, 'Back returns focus to Record cancellation request').toBeFocused();
        expect(countRequestCalls(calls), 'Back sends nothing').toBe(0);
      });

      await test.step('keyboard: the note error shows after Tab leaves the note and is linked; a valid request saves by Enter and is announced', async () => {
        await m.page.keyboard.press('Enter');
        await expect(ui.requestHeading).toBeVisible();
        await tabTo(m.page, ui.reason('CUSTOMER_REQUEST'), 12);
        await m.page.keyboard.press('Space');
        await ui.note.focus();
        await expect(ui.noteProblem('required'), 'no error before the note is left').toHaveCount(0);
        await m.page.keyboard.press('Tab');
        await expect(ui.noteProblem('required'), 'the error shows after Tab leaves the note').toBeVisible();
        await expect(ui.note).toHaveAttribute('aria-invalid', 'true');
        await expect(ui.note, 'the error is linked').toHaveAccessibleDescription(escaped(requestCopy.noteProblem('required')));
        await expect(ui.save, 'Save request is disabled').toBeDisabled();
        expect(countRequestCalls(calls), 'a refused form sends nothing').toBe(0);
        await typeInto(m.page, ui.note, requestNote);
        await expect(ui.noteProblem('required'), 'the error clears once the note is valid').toHaveCount(0);
        await expect(ui.counter(requestNote.length), 'the counter is text').toBeVisible();
        await tabTo(m.page, ui.save, 12);
        await expectTargets([ui.save]);
        const answered = cancelRequestResponseWhere(m.page);
        await m.page.keyboard.press('Enter');
        await expectStaffDetailResponse(await answered, storedOrderOf(p.trackingNumber), { id: p.orderId,
          version: orderVersion(p.trackingNumber), cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [] } });
        await expect(ui.recorded, 'announced in a polite status region').toBeVisible();
        await expect(ui.cardHeading).toBeVisible();
        await expect(ui.statusChip('OUT_FOR_DELIVERY'), 'the status stays Out for delivery, as text').toBeVisible();
        expect(countRequestCalls(calls), 'one request command').toBe(1);
      });

      await test.step('keyboard: Add coordination note traps focus; Escape and Back send nothing; the error is linked; Save by Enter is announced', async () => {
        await tabTo(m.page, ui.addNote);
        expect(await outlineColour(ui.addNote), 'amber focus ring on Add coordination note').toBe(accent);
        await expectTargets([ui.addNote]);
        await m.page.keyboard.press('Enter');
        await expect(ui.noteHeading).toBeVisible();
        await expect(ui.noteDialog, 'the dialog is labelled by its title').toHaveAccessibleName(/\S/);
        await expect(ui.coordinationNote, 'the note is labelled').toHaveAccessibleName(/\S/);
        await expectFocusTrapped(m.page, ui.noteDialog);
        await m.page.keyboard.press('Escape');
        await expect(ui.noteDialog).toBeHidden();
        await expect(ui.addNote, 'Escape returns focus to Add coordination note').toBeFocused();
        expect(countNoteCalls(calls), 'Escape sends nothing').toBe(0);
        await m.page.keyboard.press('Enter');
        await expect(ui.noteHeading).toBeVisible();
        await tabTo(m.page, ui.noteBack, 12);
        await m.page.keyboard.press('Enter');
        await expect(ui.noteDialog).toBeHidden();
        await expect(ui.addNote, 'Back returns focus to Add coordination note').toBeFocused();
        expect(countNoteCalls(calls), 'Back sends nothing').toBe(0);
        await m.page.keyboard.press('Enter');
        await expect(ui.noteHeading).toBeVisible();
        await ui.coordinationNote.focus();
        await expect(ui.coordinationProblem('required'), 'no error before the note is left').toHaveCount(0);
        await m.page.keyboard.press('Tab');
        await expect(ui.coordinationProblem('required'), 'the error shows after Tab leaves the note').toBeVisible();
        await expect(ui.coordinationNote, 'the error is linked')
          .toHaveAccessibleDescription(escaped(requestCopy.noteProblem('required')));
        await expect(ui.saveNote, 'Save note is disabled').toBeDisabled();
        await typeInto(m.page, ui.coordinationNote, coordinationNote);
        await tabTo(m.page, ui.saveNote, 12);
        await expectTargets([ui.saveNote]);
        const answered = coordinationNoteResponseWhere(m.page);
        await m.page.keyboard.press('Enter');
        await expectStaffDetailResponse(await answered, storedOrderOf(p.trackingNumber), { id: p.orderId,
          version: orderVersion(p.trackingNumber),
          cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordinationNote] } });
        await expect(ui.noteAdded, 'announced in a polite status region').toBeVisible();
        await expect(ui.notes, 'the note is listed').toHaveCount(1);
        expect(countNoteCalls(calls), 'one note command').toBe(1);
      });

      await test.step('keyboard: Record return traps focus; Escape and Back send nothing; Enter records it and the outcome is announced', async () => {
        await tabTo(m.page, ui.recordReturn);
        expect(await outlineColour(ui.recordReturn), 'amber focus ring on Record return').toBe(accent);
        await expectTargets([ui.recordReturn]);
        await m.page.keyboard.press('Enter');
        await expect(ui.returnHeading).toBeVisible();
        await expect(ui.returnDialog, 'the dialog is labelled by its title').toHaveAccessibleName(/\S/);
        await expectFocusTrapped(m.page, ui.returnDialog);
        await m.page.keyboard.press('Escape');
        await expect(ui.returnDialog).toBeHidden();
        await expect(ui.recordReturn, 'Escape returns focus to Record return').toBeFocused();
        expect(returnCalls(), 'Escape sends nothing').toBe(0);
        await m.page.keyboard.press('Enter');
        await expect(ui.returnHeading).toBeVisible();
        await tabTo(m.page, ui.returnBack, 12);
        await m.page.keyboard.press('Enter');
        await expect(ui.returnDialog).toBeHidden();
        await expect(ui.recordReturn, 'Back returns focus to Record return').toBeFocused();
        expect(returnCalls(), 'Back sends nothing').toBe(0);
        await m.page.keyboard.press('Enter');
        await expect(ui.returnHeading).toBeVisible();
        await tabTo(m.page, ui.confirmReturn, 12);
        await expectTargets([ui.confirmReturn]);
        const answered = returnedResponseWhere(m.page);
        await m.page.keyboard.press('Enter');
        await expectStaffDetailResponse(await answered, storedOrderOf(p.trackingNumber), { id: p.orderId,
          version: orderVersion(p.trackingNumber),
          cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordinationNote] } });
        await expect(ui.returnRecorded, 'announced in a polite status region').toBeVisible();
        await expect(ui.statusChip('RETURNED'), 'Returned, as text').toBeVisible();
        await expect(ui.outcomeLine('RETURNED'), 'the outcome line, as text').toBeVisible();
        expect(returnCalls(), 'one return command').toBe(1);
      });

      await test.step('1280 px: the staff detail with the card and a note has no overflow', async () => {
        await openRequestDetail(m.page, cardOrder, { reason: cardOrder.reason, note: cardOrder.note, notes: cardOrder.notes });
        await expect(ui.cardHeading).toBeVisible();
        await expect(ui.notes).toHaveCount(1);
        await ui.open(ui.history);
        await expectNoOverflow(m.page, 'the staff detail with the card, notes and History');
      });

      await test.step('375 px: the DeliveryPerson card shows the chip and the warning as text, 44 px targets and no overflow', async () => {
        await dp.page.setViewportSize({ width: 375, height: 812 });
        const delivery = requestCardUi(dp.page);
        await delivery.open();
        await expect(delivery.requestChip(cardOrder.trackingNumber), 'the chip is text').toBeVisible();
        await expect(delivery.warning(cardOrder.trackingNumber), 'the warning is text').toBeVisible();
        await expect(delivery.outChip(cardOrder.trackingNumber)).toHaveCount(0);
        await delivery.expectDeliveredStyle(cardOrder.trackingNumber, true);
        await expectTargets([delivery.deliveredButton(cardOrder.trackingNumber), delivery.failedButton(cardOrder.trackingNumber)]);
        await tabTo(dp.page, delivery.deliveredButton(cardOrder.trackingNumber));
        expect(await outlineColour(delivery.deliveredButton(cardOrder.trackingNumber)), 'amber focus ring on Delivered').toBe(accent);
        await expectNoOverflow(dp.page, 'the DeliveryPerson card with the chip and warning');
      });

      await test.step('375 px: the customer Order and the guest view show the information line as text and have no overflow', async () => {
        await signInWithCart(page, k);
        await openCustomerOrder(page, cardOrder, 'REQUESTED');
        await expectRequestLine(page, true);
        await expectNoOverflow(page, 'the customer Order with the information line');
        const gPage = await guest.newPage();
        await settledGoto(gPage, guestTrackingRoutes.formPage);
        await trackOrder(gPage, g.trackingNumber, g.password);
        await expectRequestLine(gPage, true);
        await expectNoOverflow(gPage, 'the guest view with the information line');
      });
    } finally {
      await dp.context.close();
      await m.context.close();
      await guest.close();
    }
  });
