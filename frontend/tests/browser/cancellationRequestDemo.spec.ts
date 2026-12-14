import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { apiStaff } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { expectCancelState } from './cancellationSupport';
import {
  addNoteInPage, cancelRequestRows, cancellationRequestApi, r1Fingerprint, recordRequestInPage,
  requestCardUi, requestedOrder, requestUi, expectRequestLine, syntheticCoordinationNote, syntheticRequestNote,
} from './cancellationRequestSupport';
import {
  collectedExpectation, collectionApi, deliveredAt, minuteFloor, recordBody,
} from './codCollectionSupport';
import {
  catalogFingerprint, expectGuestView, expectOutcomeResponse, failedOrder, outOrder, reloadGuestTracking, returnInPage,
} from './deliveryOutcomeSupport';
import { dispatchApi, deliveryPerson, readyOrder, settledGoto, userContext } from './dispatchSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { guestReviewOrder, moneyFingerprint, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { expectSame, holdsAny } from './orderHistorySupport';
import {
  expectStaffDetailResponse, expectStaffError, orderVersion, staffDetailResponseWhere, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, frontendUrl } from './testApi';

// Only this evidence-producing demo skips; the T5-T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 43 demonstration');

/** The checked-out revision, with a marker when the working tree has changes; `unknown` when git is unavailable. */
function revision(): string {
  try {
    const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim() !== '';
    return dirty ? `${head}+working-changes` : head;
  } catch {
    return 'unknown';
  }
}

/**
 * Opens an Order's staff detail the settled way (network idle, the answer awaited around the navigation) and checks the
 * answer against the database with the Cancellation Request the Order holds. `openDispatchDetail` cannot be used: it
 * expects no request.
 */
async function openWithRequest(page: Page, order: { orderId: string; trackingNumber: string },
  request: { reason: 'CUSTOMER_REQUEST' | 'STORE_CAUSED'; note: string; notes?: string[] }): Promise<void> {
  await page.waitForLoadState('networkidle');
  const answered = page.waitForResponse((response) => response.status() !== 401 && response.request().method() === 'GET'
    && new URL(response.url()).pathname === `/api/staff/orders/${order.orderId}`, { timeout: 30_000 });
  await page.goto(`/staff/orders/${order.orderId}`);
  await expectStaffDetailResponse(await answered, storedOrderOf(order.trackingNumber),
    { id: order.orderId, version: orderVersion(order.trackingNumber), cancellationRequest: request });
}

/**
 * Ticket 43 T8 demonstration (E2E-43-30): a Cancellation Request and a coordination note on an Out Order, the
 * DeliveryPerson card, Delivered despite the request and the collection of the cash (Ticket 42); a request and Returned
 * from Out on a guest Order with the guest information line before and Returned after; a Failed Order with a request and
 * Returned; a stale page refused; a request on a Ready Order refused; the R1 fingerprints. Writes `steps.txt` per browser
 * project under `MEDI_WISH_DEMO_DIR` with the revision and one PASS line per step in fixed phrases: never a Tracking
 * Number, id, password, mobile, address, name, product or note.
 *
 * Written test-first on 2026-12-14. Before the feature it fails at step 1: the staff detail has no **Record cancellation
 * request**.
 */
test('E2E-43-30 the cancellation request demo runs end to end', { tag: ['@t43', '@t43-T8'] },
  async ({ browser, actors, api, playwright }, testInfo) => {
    test.setTimeout(900_000);
    const root = process.env.MEDI_WISH_DEMO_DIR!;
    expect(path.isAbsolute(root), 'MEDI_WISH_DEMO_DIR must be an absolute path').toBe(true);
    const fromRepository = path.relative(path.resolve(import.meta.dirname, '../../..'), root);
    expect(fromRepository.startsWith('..') || path.isAbsolute(fromRepository),
      'MEDI_WISH_DEMO_DIR must be outside the repository').toBe(true);
    const project = path.join(root, testInfo.project.name);
    mkdirSync(project, { recursive: true });
    const directory = mkdtempSync(path.join(project, 'run-'));
    const rev = revision();
    const record = (step: number, observed: string) => appendFileSync(path.join(directory, 'steps.txt'),
      `${new Date().toISOString()} revision=${rev} step=${step} result=PASS observed=${observed}\n`, 'utf8');
    const logOffset = statSync(apiLogPath).size;

    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Request demo');
    const k = await registerThroughApi(api);
    const mod = await apiStaff(api, 'MODERATOR');
    const m2 = await apiStaff(api, 'MODERATOR');
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const dp = await userContext(browser, d1.user);
    const guest = await browser.newContext({ baseURL: frontendUrl });
    const contexts = [m.context, dp.context, guest];
    const texts: string[] = [];
    const ui = requestUi(m.page);
    try {
      // 1: a request on an Out Order in the browser; nothing but the version and the request row changes (R1).
      const a = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      const money = moneyFingerprint(a.trackingNumber);
      const catalog = catalogFingerprint(a.trackingNumber);
      const beforeRequest = r1Fingerprint(a.trackingNumber);
      await settledGoto(m.page, `/staff/orders/${a.orderId}`);
      const requestNote = syntheticRequestNote();
      texts.push(requestNote);
      await expectStaffDetailResponse(await recordRequestInPage(m.page, 'CUSTOMER_REQUEST', requestNote),
        storedOrderOf(a.trackingNumber), { id: a.orderId, version: orderVersion(a.trackingNumber),
          cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [] } });
      await expect(ui.recorded).toBeVisible();
      await expect(ui.cardHeading).toBeVisible();
      expect(storedOrderOf(a.trackingNumber).status, 'the Order is still out for delivery').toBe('OUT_FOR_DELIVERY');
      expectSame(r1Fingerprint(a.trackingNumber), beforeRequest, 'the request changed nothing else');
      record(1, 'request-recorded-on-an-out-order');

      // 2: a coordination note in the browser; the note changes nothing else either.
      const beforeNote = r1Fingerprint(a.trackingNumber);
      const coordination = syntheticCoordinationNote();
      texts.push(coordination);
      await expectStaffDetailResponse(await addNoteInPage(m.page, coordination), storedOrderOf(a.trackingNumber),
        { id: a.orderId, version: orderVersion(a.trackingNumber),
          cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordination] } });
      await expect(ui.noteAdded).toBeVisible();
      expectSame(r1Fingerprint(a.trackingNumber), beforeNote, 'the note changed nothing else');
      record(2, 'coordination-note-added');

      // 3: the DeliveryPerson card shows the request: its chip, the warning and a secondary Delivered.
      const card = requestCardUi(dp.page);
      const listed = await card.openFromAccount();
      expect(listed.items.map((item) => item.id), 'D1 sees the Order').toEqual([a.orderId]);
      await expect(card.requestChip(a.trackingNumber)).toBeVisible();
      await expect(card.outChip(a.trackingNumber)).toHaveCount(0);
      await expect(card.warning(a.trackingNumber)).toBeVisible();
      await card.expectDeliveredStyle(a.trackingNumber, true);
      record(3, 'delivery-card-shows-the-request');

      // 4: Delivered despite the request, then the cash collected (Ticket 42); the card names the outcome.
      const outcome = await card.deliver(a.trackingNumber);
      await expectOutcomeResponse(outcome.answer, { id: a.orderId, status: 'DELIVERED', version: orderVersion(a.trackingNumber) });
      await openWithRequest(m.page, a, { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordination] });
      await expect(ui.outcomeLine('DELIVERED')).toBeVisible();
      const payable = storedOrderOf(a.trackingNumber).originalTotal;
      const collected = await collectionApi(mod.session).record(a.orderId, recordBody({ version: orderVersion(a.trackingNumber),
        amount: payable, collectedAt: minuteFloor(deliveredAt(a.trackingNumber)) }));
      await expectStaffDetailResponse(collected, storedOrderOf(a.trackingNumber), { id: a.orderId,
        version: orderVersion(a.trackingNumber), payment: collectedExpectation(payable, payable),
        cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: requestNote, notes: [coordination] } });
      record(4, 'delivered-despite-the-request-and-cash-collected');

      // 5: a guest Order: the information line before and after the request, then Returned from Out.
      const gPlaced = await guestReviewOrder(playwright, 'plain', products);
      const g = { ...gPlaced, ...await outOrder(mod.session, gPlaced, d1) };
      const gPage = await guest.newPage();
      await settledGoto(gPage, guestTrackingRoutes.formPage);
      await trackOrder(gPage, g.trackingNumber, g.password);
      await expectGuestView(gPage, 'OUT_FOR_DELIVERY');
      await expectCancelState(gPage, 'SUPPORT');
      const guestNote = syntheticRequestNote();
      texts.push(guestNote);
      await requestedOrder(mod.session, g, 'CUSTOMER_REQUEST', guestNote);
      expect(await reloadGuestTracking(gPage), 'the guest read after the request').toBe(200);
      await expectGuestView(gPage, 'OUT_FOR_DELIVERY', [guestNote]);
      await expectRequestLine(gPage, true);
      await openWithRequest(m.page, g, { reason: 'CUSTOMER_REQUEST', note: guestNote, notes: [] });
      await expectStaffDetailResponse(await returnInPage(m.page), storedOrderOf(g.trackingNumber), { id: g.orderId,
        version: orderVersion(g.trackingNumber), cancellationRequest: { reason: 'CUSTOMER_REQUEST', note: guestNote, notes: [] } });
      await expect(ui.outcomeLine('RETURNED')).toBeVisible();
      expect(storedOrderOf(g.trackingNumber).status, 'the Order is returned').toBe('RETURNED');
      expect(await reloadGuestTracking(gPage), 'the guest read after the return').toBe(200);
      await expectGuestView(gPage, 'RETURNED', [guestNote]);
      await expectRequestLine(gPage, false);
      record(5, 'guest-line-before-and-returned-after');

      // 6: a Failed Order gets a request in the browser and is then Returned.
      const f = await failedOrder(mod.session, await plainOrder(api, k, products), d1);
      await settledGoto(m.page, `/staff/orders/${f.orderId}`);
      const failedNote = syntheticRequestNote();
      texts.push(failedNote);
      await expectStaffDetailResponse(await recordRequestInPage(m.page, 'STORE_CAUSED', failedNote),
        storedOrderOf(f.trackingNumber), { id: f.orderId, version: orderVersion(f.trackingNumber),
          cancellationRequest: { reason: 'STORE_CAUSED', note: failedNote, notes: [] } });
      await expectStaffDetailResponse(await returnInPage(m.page), storedOrderOf(f.trackingNumber), { id: f.orderId,
        version: orderVersion(f.trackingNumber), cancellationRequest: { reason: 'STORE_CAUSED', note: failedNote, notes: [] } });
      await expect(ui.outcomeLine('RETURNED')).toBeVisible();
      expect(storedOrderOf(f.trackingNumber).status, 'the failed Order is returned').toBe('RETURNED');
      record(6, 'failed-order-requested-and-returned');

      // 7: a stale page is refused: another Moderator records the request while the dialog is open.
      const s = await outOrder(mod.session, await plainOrder(api, k, products), d1);
      await settledGoto(m.page, `/staff/orders/${s.orderId}`);
      const reread = staffDetailResponseWhere(m.page);
      const winner = syntheticRequestNote();
      texts.push(winner);
      const refused = await recordRequestInPage(m.page, 'CUSTOMER_REQUEST', syntheticRequestNote(), async () => {
        await requestedOrder(m2.session, s, 'STORE_CAUSED', winner);
      });
      await expectStaffError(refused, 409, 'STALE_UPDATE');
      await reread;
      await expect(ui.staleNotice).toBeVisible();
      const winning = cancelRequestRows(s.trackingNumber);
      expect(winning.request?.reason, 'only the first request was recorded').toBe('STORE_CAUSED');
      expect(winning.notes, 'no note was written').toEqual([]);
      record(7, 'stale-page-refused');

      // 8: a request on a Ready Order is refused; once picked up the same request is accepted (positive control).
      const ready = await readyOrder(mod.session, await plainOrder(api, k, products), d1);
      const readyNote = syntheticRequestNote();
      texts.push(readyNote);
      await expectStaffError(await cancellationRequestApi(mod.session).request(ready, orderVersion(ready.trackingNumber),
        'CUSTOMER_REQUEST', readyNote), 409, 'STALE_UPDATE');
      expect(cancelRequestRows(ready.trackingNumber).request, 'the refusal wrote no request').toBeNull();
      const picked = await dispatchApi(d1.session).pickup(ready.orderId, orderVersion(ready.trackingNumber));
      expect(picked.status(), 'the pickup').toBe(200);
      await requestedOrder(mod.session, ready, 'CUSTOMER_REQUEST', readyNote);
      record(8, 'request-on-a-ready-order-refused');

      // 9: R1: the accepted money and the catalog of the first Order are unchanged. The accepted part only: the global
      // money-table counts grew with the step 4 collection.
      expectSame(moneyFingerprint(a.trackingNumber).accepted, money.accepted, 'the accepted money is unchanged');
      expectSame(catalogFingerprint(a.trackingNumber), catalog, 'the catalog is unchanged');
      record(9, 'accepted-snapshot-money-and-catalog-unchanged');

      // 10: the API log holds no note, password or Tracking Number.
      const slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
      expect(holdsAny(slice, [...texts, g.password, a.trackingNumber, g.trackingNumber, f.trackingNumber]),
        'the API log is clean').toBe(false);
      record(10, 'log-clean');
    } finally {
      for (const context of contexts.reverse()) await context.close();
    }
  });
