import { readFileSync, statSync } from 'node:fs';
import type { BrowserContext, Page } from '@playwright/test';
import { holdNext, loseFirstResponse, recordPage, storedText } from './accountRecoverySupport';
import { apiStaff } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { openCustomerOrder } from './cancellationSupport';
import {
  addNoteInPage, cancelRequestRows, countNoteCalls, countRequestCalls, deliveryRequestCopy, expectRequestLine,
  isCancelRequestRequest, isCoordinationNoteRequest, r1Fingerprint, recordRequestInPage, requestCardUi, requestCopy,
  requestedOrder, requestKeysIn, requestUi, syntheticCoordinationNote, syntheticRequestNote, type CancellationReason,
} from './cancellationRequestSupport';
import { syntheticRecipient } from './checkoutSupport';
import { expectOutcomeResponse, outcomeApi, outOrder } from './deliveryOutcomeSupport';
import { deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { expectTrackedOrder, guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts, type FixtureOrder } from './manualReviewSupport';
import { holdsAny } from './orderHistorySupport';
import { encodedForms } from './profileSupport';
import {
  expectStaffDetailResponse, expectStaleAnswer, orderVersion, staffDetailResponseWhere, staffOrderRoutes, staffOrdersApi,
  statusEvents, storedOrderOf, type StaffOrderDetail,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, injection, watchForInjection } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, frontendUrl } from './testApi';

/**
 * Ticket 43 T6 regression, security and recovery specs (E2E-43-12, 13, 14). Each DeliveryPerson is fresh, so its list
 * holds only this test's Orders. No Tracking Number, id, password, recipient, product or note is written to a title or a
 * message. Every refusal is paired with a positive control, and R1 (`r1Fingerprint`) is compared before and after a
 * request or a note.
 *
 * Written test-first on 2026-12-14. Before the feature each test fails at its first positive control: the staff detail
 * has no **Record cancellation request** and the request routes answer 404.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t43', '@t43-T6', ...extra] });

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

type OpenRequest = { reason: CancellationReason; note: string; notes: string[] };

/**
 * Opens (or reloads) the staff detail of `order` once the network is idle, with its answer awaited around the
 * navigation and checked against the database, including the open request when `request` is given.
 */
async function openDetail(page: Page, order: FixtureOrder, request?: OpenRequest): Promise<StaffOrderDetail> {
  await page.waitForLoadState('networkidle');
  const answered = staffDetailResponseWhere(page);
  await page.goto(staffOrderRoutes.detailPage(order.orderId));
  return expectStaffDetailResponse(await answered, storedOrderOf(order.trackingNumber),
    { id: order.orderId, version: orderVersion(order.trackingNumber), ...(request ? { cancellationRequest: request } : {}) });
}

test.describe('E2E-43-12 DeliveryPerson card races with staff', () => {
  test('E2E-43-12 a stale Delivered press is refused and refreshes the card; Delivered then wins; a Returned P2 leaves the list',
    t6('@regression', '@cross-40-43', '@cross-41-43'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Cancel race');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const adm = await apiStaff(api, 'ADMIN');
      const p = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const p2Out = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const p2 = await requestedOrder(mod.session, p2Out);
      const dp = await userContext(browser, d1.user);
      try {
        const delivery = requestCardUi(dp.page);
        const changed = delivery.main.locator('[role="status"], [aria-live="polite"]')
          .filter({ hasText: deliveryRequestCopy.changed });

        await test.step('(a) D1\'s card for Out P is open; M records a request; D1\'s stale Delivered is refused, the card refreshes', async () => {
          const listed = await delivery.open();
          expect(listed.items.map((item) => item.id).sort(), 'positive control: D1 lists P and P2').toEqual([p.orderId, p2.orderId].sort());
          await expect(delivery.outChip(p.trackingNumber), 'P shows the ordinary Out chip before the request').toBeVisible();
          await expect(delivery.requestChip(p.trackingNumber)).toHaveCount(0);
          await delivery.expectDeliveredStyle(p.trackingNumber, false);
          const pRequested = await requestedOrder(mod.session, p);
          const events = statusEvents(p.trackingNumber);
          const stale = await delivery.deliver(p.trackingNumber);
          await expectStaleAnswer(stale.answer);
          await expect(changed, 'the changed notice').toBeVisible();
          expect(statusEvents(p.trackingNumber), 'no Delivered row was written').toEqual(events);
          expect(stale.list.items.map((item) => item.id), 'P stays listed').toContain(p.orderId);
          await expect(delivery.requestChip(p.trackingNumber), 'the refreshed card shows the chip').toBeVisible();
          await expect(delivery.warning(p.trackingNumber), 'and the warning').toBeVisible();
          await expect(delivery.outChip(p.trackingNumber)).toHaveCount(0);
          await delivery.expectDeliveredStyle(p.trackingNumber, true);
          expect(cancelRequestRows(p.trackingNumber).request?.note, 'the request is still open').toBe(pRequested.note);
        });

        await test.step('(a) the second Delivered press is 200: P is Delivered and the request records outcome DELIVERED', async () => {
          const pRows = cancelRequestRows(p.trackingNumber).request!;
          const delivered = await delivery.deliver(p.trackingNumber);
          await expectOutcomeResponse(delivered.answer, { id: p.orderId, status: 'DELIVERED', version: orderVersion(p.trackingNumber) });
          await expect(delivery.markedDelivered).toBeVisible();
          expect(statusEvents(p.trackingNumber).filter((event) => event.toStatus === 'DELIVERED').map((event) => event.actor),
            'one Delivered row by D1').toEqual([d1.user.username]);
          const staff = await expectStaffDetailResponse(await staffOrdersApi(mod.session).detail(p.orderId),
            storedOrderOf(p.trackingNumber), { id: p.orderId, version: orderVersion(p.trackingNumber),
              cancellationRequest: { reason: pRows.reason, note: pRows.note, notes: [] } });
          expect(staff.status, 'P is Delivered').toBe('DELIVERED');
          expect(staff.cancellationRequest?.outcome, 'the request records the real outcome').toBe('DELIVERED');
        });

        await test.step('(b) P2 is Out with a request; A records Returned from Out; D1\'s Delivered says already updated and P2 leaves the list', async () => {
          await expect(delivery.requestChip(p2.trackingNumber), 'positive control: P2 shows the request chip').toBeVisible();
          const returned = await expectStaffDetailResponse(
            await outcomeApi(adm.session).returned(p2.orderId, orderVersion(p2.trackingNumber)),
            storedOrderOf(p2.trackingNumber), { id: p2.orderId, version: orderVersion(p2.trackingNumber),
              cancellationRequest: { reason: p2.reason, note: p2.note, notes: [] } });
          expect(returned.status, 'positive control: P2 is Returned').toBe('RETURNED');
          const events = statusEvents(p2.trackingNumber);
          const stale = await delivery.deliver(p2.trackingNumber);
          await expectStaleAnswer(stale.answer);
          await expect(delivery.alreadyUpdated, 'the already-updated notice').toBeVisible();
          await expect(delivery.card(p2.trackingNumber), 'P2 left the list').toHaveCount(0);
          expect(stale.list.items.map((item) => item.id), 'the list holds neither Order').not.toContain(p2.orderId);
          expect(statusEvents(p2.trackingNumber), 'no Delivered row was written').toEqual(events);
          expect(events.at(-1)?.toStatus, 'P2 stays Returned').toBe('RETURNED');
          expect((await delivery.reload()).items.map((item) => item.id), 'P2 is on no tab after reload')
            .not.toContain(p2.orderId);
        });
      } finally {
        await dp.context.close();
      }
    });
});

test.describe('E2E-43-13 double submit and lost answers', () => {
  test('E2E-43-13 a held save sends once; a lost request or note answer reloads with the went-through notice',
    t6('@recovery'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Cancel recovery');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const p = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const s = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const noteOrder = await requestedOrder(mod.session, await outOrder(mod.session, await plainOrder(api, k, products), d1));
      const m = await staffContext(browser, 'moderator');
      try {
        const ui = requestUi(m.page);
        await test.step('(a) a held save: Save request is disabled, a double press sends one request, one request row', async () => {
          const recorded = recordPage(m.page);
          const before = orderVersion(p.trackingNumber);
          await openDetail(m.page, p);
          await ui.recordRequest.click();
          await expect(ui.requestHeading).toBeVisible();
          await ui.reason('CUSTOMER_REQUEST').check();
          await ui.note.fill(syntheticRequestNote());
          await expect(ui.save).toBeEnabled();
          const release = await holdNext(m.page, isCancelRequestRequest);
          const sent = m.page.waitForRequest((request) => isCancelRequestRequest(new URL(request.url()), request.method()));
          await ui.save.dblclick();
          await sent;
          await expect(ui.save, 'disabled while held').toBeDisabled();
          release();
          await expect(ui.recorded).toBeVisible();
          await recorded.settled();
          expect(countRequestCalls(recorded), 'one request command').toBe(1);
          const rows = cancelRequestRows(p.trackingNumber);
          expect(rows.request !== null, 'positive control: the request row exists').toBe(true);
          expect(rows.notes, 'no note row').toEqual([]);
          expect(orderVersion(p.trackingNumber), 'the version moved once').toBe(before + 1);
        });

        await test.step('(b) a lost request answer: the page reloads showing the request and the went-through notice; one POST', async () => {
          const recorded = recordPage(m.page);
          const note = syntheticRequestNote();
          const before = orderVersion(s.trackingNumber);
          const fingerprint = r1Fingerprint(s.trackingNumber);
          await openDetail(m.page, s);
          const answers = await loseFirstResponse(m.page, isCancelRequestRequest);
          const reread = staffDetailResponseWhere(m.page);
          await ui.recordRequest.click();
          await expect(ui.requestHeading).toBeVisible();
          await ui.reason('STORE_CAUSED').check();
          await ui.note.fill(note);
          await ui.save.click();
          const detail = await expectStaffDetailResponse(await reread, storedOrderOf(s.trackingNumber), { id: s.orderId,
            version: before + 1, cancellationRequest: { reason: 'STORE_CAUSED', note, notes: [] } });
          expect(detail.cancellationRequest?.outcome, 'the reload shows the request open').toBeNull();
          await expect(ui.requestWentThrough).toBeVisible();
          await expect(ui.cardHeading, 'the reloaded page shows the card').toBeVisible();
          expect(answers.map((answer) => answer.status), 'the server answered once').toEqual([200]);
          await recorded.settled();
          expect(countRequestCalls(recorded), 'no second POST').toBe(1);
          expect(cancelRequestRows(s.trackingNumber).request?.note, 'one request row with the note').toBe(note);
          expect(r1Fingerprint(s.trackingNumber), 'the request changed nothing else').toEqual(fingerprint);
          await m.page.unrouteAll({ behavior: 'ignoreErrors' });
        });

        await test.step('(c) a lost note answer: the page reloads showing the note and the note went-through notice; one POST', async () => {
          const recorded = recordPage(m.page);
          const note = syntheticCoordinationNote();
          const before = orderVersion(noteOrder.trackingNumber);
          const fingerprint = r1Fingerprint(noteOrder.trackingNumber);
          const open: OpenRequest = { reason: noteOrder.reason, note: noteOrder.note, notes: [] };
          await openDetail(m.page, noteOrder, open);
          const answers = await loseFirstResponse(m.page, isCoordinationNoteRequest);
          const reread = staffDetailResponseWhere(m.page);
          await ui.addNote.click();
          await expect(ui.noteHeading).toBeVisible();
          await ui.coordinationNote.fill(note);
          await ui.saveNote.click();
          await expectStaffDetailResponse(await reread, storedOrderOf(noteOrder.trackingNumber), { id: noteOrder.orderId,
            version: before + 1, cancellationRequest: { ...open, notes: [note] } });
          await expect(ui.noteWentThrough).toBeVisible();
          await expect(ui.notes, 'the reloaded card lists the note').toHaveCount(1);
          expect(answers.map((answer) => answer.status), 'the server answered once').toEqual([200]);
          await recorded.settled();
          expect(countNoteCalls(recorded), 'no second POST').toBe(1);
          expect(cancelRequestRows(noteOrder.trackingNumber).notes.map((row) => row.note), 'one note row').toEqual([note]);
          expect(r1Fingerprint(noteOrder.trackingNumber), 'the note changed nothing else').toEqual(fingerprint);
          await m.page.unrouteAll({ behavior: 'ignoreErrors' });
        });
      } finally {
        await m.context.close();
      }
    });
});

test.describe('E2E-43-14 the notes and private data stay private', () => {
  test('E2E-43-14 a markup note shows as text to staff only; no value in URLs, titles, storage, console or the log',
    t6('@security'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const logOffset = statSync(apiLogPath).size;
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Cancel privacy');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const [rk, rg] = [syntheticRecipient(), syntheticRecipient()];
      const requestNote = `${injection.categoryName} ${syntheticRequestNote()}`;
      const coordinationNote = `${injection.categoryName} ${syntheticCoordinationNote()}`;
      const p = await outOrder(mod.session, await plainOrder(api, k, products, rk), d1);
      const gPlaced = await guestReviewOrder(playwright, 'plain', products, rg);
      const g = { ...gPlaced, ...(await outOrder(mod.session, gPlaced, d1)) };
      const m = await staffContext(browser, 'moderator');
      const customer = await userContext(browser, k, null);
      const dp = await userContext(browser, d1.user, null);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      const staffRecorded = recordPage(m.page);
      const customerRecorded = recordPage(customer.page);
      const deliveryRecorded = recordPage(dp.page);
      const watch = watchForInjection(m.page);
      const caching = recordOrderCaching([m.context, customer.context, dp.context, guest]);
      const titles: string[] = [];
      const stored: string[] = [];
      try {
        const ui = requestUi(m.page);
        let requestId = '';
        const gPage = await guest.newPage();
        const guestRecorded = recordPage(gPage);
        await test.step('M records a request and a coordination note on K\'s and G\'s Orders; the notes show as literal text', async () => {
          for (const order of [p, g]) {
            const fingerprint = r1Fingerprint(order.trackingNumber);
            await openDetail(m.page, order);
            const answer = await recordRequestInPage(m.page, 'CUSTOMER_REQUEST', requestNote);
            requestId = answer.headers()['x-request-id'] ?? requestId;
            expect(answer.headers()['cache-control'], 'the request answer is no-store').toBe('no-store');
            await expectStaffDetailResponse(answer, storedOrderOf(order.trackingNumber), { id: order.orderId,
              version: orderVersion(order.trackingNumber),
              cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [] } });
            await expect(ui.recorded).toBeVisible();
            const noted = await addNoteInPage(m.page, coordinationNote);
            expect(noted.headers()['cache-control'], 'the note answer is no-store').toBe('no-store');
            await expectStaffDetailResponse(noted, storedOrderOf(order.trackingNumber), { id: order.orderId,
              version: orderVersion(order.trackingNumber),
              cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordinationNote] } });
            await expect(ui.noteAdded).toBeVisible();
            expect(r1Fingerprint(order.trackingNumber), 'the request and the note changed nothing else').toEqual(fingerprint);
            await openDetail(m.page, order,
              { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordinationNote] });
            await expect(ui.card).toContainText(requestNote);
            await expect(ui.card).toContainText(coordinationNote);
            await expect(ui.card.locator('svg, img, script'), 'the markup is text, not elements').toHaveCount(0);
            titles.push(await m.page.title());
            stored.push(await storedText(m.page));
          }
          await watch.assertInert();
        });

        await test.step('K, G and D1 see the request through no note, reason or actor', async () => {
          const hidden = [requestNote, coordinationNote, requestCopy.reason('CUSTOMER_REQUEST'), m.user.username];
          await openCustomerOrder(customer.page, p, 'REQUESTED');
          await expectRequestLine(customer.page, true);
          expect(holdsAny(await customer.page.getByRole('main').innerText(), hidden), 'no note, reason or actor for K').toBe(false);
          titles.push(await customer.page.title());
          stored.push(await storedText(customer.page));
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          const tracked = await trackOrder(gPage, g.trackingNumber, g.password);
          expectTrackedOrder(await tracked.current!.json(), storedOrderOf(g.trackingNumber),
            { placedAt: g.placedAt, cancellation: 'REQUESTED' });
          await expectRequestLine(gPage, true);
          expect(holdsAny(await gPage.getByRole('main').innerText(), hidden), 'no note, reason or actor for the guest').toBe(false);
          titles.push(await gPage.title());
          stored.push(await storedText(gPage));
          const delivery = requestCardUi(dp.page);
          const listed = await delivery.open();
          expect(listed.items.map((item) => item.id).sort(), 'positive control: D1 lists both Orders')
            .toEqual([p.orderId, g.orderId].sort());
          for (const order of [p, g]) {
            await expect(delivery.requestChip(order.trackingNumber)).toBeVisible();
            await expect(delivery.warning(order.trackingNumber)).toBeVisible();
            expect(holdsAny(await delivery.card(order.trackingNumber).innerText(), hidden), 'no note, reason or actor for D1')
              .toBe(false);
          }
          titles.push(await dp.page.title());
          stored.push(await storedText(dp.page));
          await customerRecorded.settled();
          await guestRecorded.settled();
          await deliveryRecorded.settled();
          for (const recorded of [customerRecorded, guestRecorded, deliveryRecorded]) {
            const text = recorded.calls.map((call) => call.text).join('\n');
            expect(holdsAny(text, [...encodedForms(requestNote), ...encodedForms(coordinationNote), m.user.username]),
              'no customer, guest or delivery answer holds a note or the actor').toBe(false);
            for (const call of recorded.calls) {
              expect(requestKeysIn(call.text), 'no request key in a customer, guest or delivery answer').toEqual([]);
            }
          }
        });

        const values = [p.trackingNumber, g.trackingNumber, rk.recipientName, rk.mobile, rk.addressLine, rg.recipientName,
          rg.mobile, rg.addressLine, g.password, requestNote, coordinationNote, requestCopy.reason('CUSTOMER_REQUEST'),
          products.plain.name].flatMap(encodedForms);
        await test.step('no value in a URL, title, stored text or console line; every Order answer no-store', async () => {
          await staffRecorded.settled();
          const all = [staffRecorded, customerRecorded, guestRecorded, deliveryRecorded];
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
        await guest.close();
        await dp.context.close();
        await customer.context.close();
        await m.context.close();
      }
    });
});
