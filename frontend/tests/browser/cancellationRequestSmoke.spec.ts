import { apiStaff } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import {
  cancelRequestRows, recordRequestInPage, requestUi, syntheticRequestNote,
} from './cancellationRequestSupport';
import { outOrder, returnInPage } from './deliveryOutcomeSupport';
import { deliveryPerson } from './dispatchSupport';
import { plainOrder, seedReviewProducts, type FixtureOrder } from './manualReviewSupport';
import { refundRows } from './refundSupport';
import {
  expectStaffDetailResponse, orderVersion, staffDetailResponseWhere, staffOrderRoutes, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi } from './support';
import type { Page } from '@playwright/test';

/**
 * Ticket 43 T7 smoke (E2E-43-20), part of the post-merge Sanity set with N-43-01 and `npm run probe` (e2e plan section
 * 11): a fresh Moderator records a Cancellation Request on a Customer's Out Order in the browser and reloads (the open
 * card, still Out for delivery), then presses **Record return** and reloads: Returned with the card's outcome line, one
 * request row and no refund request. The `403` failure path belongs to N-43-01. The duration is attached, not asserted.
 *
 * Written test-first on 2026-12-14. Before the feature it fails at its first positive control: the staff detail has no
 * **Record cancellation request**.
 */
async function openDetail(page: Page, order: FixtureOrder, request?: { reason: 'CUSTOMER_REQUEST'; note: string; notes: string[] }):
  Promise<void> {
  await page.waitForLoadState('networkidle');
  const answered = staffDetailResponseWhere(page);
  await page.goto(staffOrderRoutes.detailPage(order.orderId));
  await expectStaffDetailResponse(await answered, storedOrderOf(order.trackingNumber),
    { id: order.orderId, version: orderVersion(order.trackingNumber), ...(request ? { cancellationRequest: request } : {}) });
}

test('E2E-43-20 a Moderator records a request on an Out Order, then the return, and both survive a reload',
  { tag: ['@t43', '@t43-T7', '@smoke'] }, async ({ browser, actors, api }, testInfo) => {
    test.setTimeout(240_000);
    const started = Date.now();
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Cancel smoke');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const mod = await apiStaff(api, 'MODERATOR');
    const p = await outOrder(mod.session, await plainOrder(api, k, products), d1);
    const m = await staffContext(browser, 'moderator');
    try {
      const ui = requestUi(m.page);
      const note = syntheticRequestNote();
      await test.step('M opens the Out Order, records a request and reloads: the open card, still Out for delivery', async () => {
        await openDetail(m.page, p);
        await expect(ui.statusChip('OUT_FOR_DELIVERY'), 'positive control: the Order is Out for delivery').toBeVisible();
        const answer = await recordRequestInPage(m.page, 'CUSTOMER_REQUEST', note);
        await expectStaffDetailResponse(answer, storedOrderOf(p.trackingNumber), { id: p.orderId,
          version: orderVersion(p.trackingNumber), cancellationRequest: { reason: 'CUSTOMER_REQUEST', note, notes: [] } });
        await expect(ui.recorded).toBeVisible();
        await openDetail(m.page, p, { reason: 'CUSTOMER_REQUEST', note, notes: [] });
        await expect(ui.cardHeading, 'the open card').toBeVisible();
        await expect(ui.openHint).toBeVisible();
        await expect(ui.statusChip('OUT_FOR_DELIVERY'), 'still Out for delivery').toBeVisible();
        await expect(ui.recordReturn, 'Record return is offered').toBeVisible();
      });

      await test.step('M presses Record return and reloads: Returned with the outcome line', async () => {
        const answer = await returnInPage(m.page);
        await expectStaffDetailResponse(answer, storedOrderOf(p.trackingNumber), { id: p.orderId,
          version: orderVersion(p.trackingNumber), cancellationRequest: { reason: 'CUSTOMER_REQUEST', note, notes: [] } });
        await expect(ui.returnRecorded).toBeVisible();
        await openDetail(m.page, p, { reason: 'CUSTOMER_REQUEST', note, notes: [] });
        await expect(ui.statusChip('RETURNED'), 'Returned after the reload').toBeVisible();
        await expect(ui.outcomeLine('RETURNED'), 'the card shows the outcome').toBeVisible();
        await expect(ui.recordReturn, 'no control is left on a Returned Order').toHaveCount(0);
      });

      await test.step('SQL: Returned from Out by M; one request row; no refund request', async () => {
        const rows = cancelRequestRows(p.trackingNumber);
        expect(rows.request?.note, 'one request row with the note').toBe(note);
        expect(rows.notes, 'no note row').toEqual([]);
        const events = statusEvents(p.trackingNumber);
        expect(events.at(-1)?.toStatus, 'the Order is Returned').toBe('RETURNED');
        expect(events.at(-1)?.fromStatus, 'from Out for delivery').toBe('OUT_FOR_DELIVERY');
        expect(events.at(-1)?.actor, 'by M').toBe(m.user.username);
        expect(refundRows(p.trackingNumber), 'no refund request').toEqual([]);
      });
    } finally {
      await m.context.close();
      await testInfo.attach('duration', { body: `${Date.now() - started} ms`, contentType: 'text/plain' });
    }
  });
