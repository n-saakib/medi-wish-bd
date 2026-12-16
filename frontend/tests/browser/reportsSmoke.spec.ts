import { ApiSession, expectError } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { collectedOrder } from './codCollectionSupport';
import { deliveryPerson } from './dispatchSupport';
import { plainOrder, seedReviewProducts } from './manualReviewSupport';
import {
  choosePreset, expectedDelta, figuresOf, openReports, reloadReports, reportApi, reportDelta, reportUi,
} from './reportsSupport';
import { dhakaDay } from './refundSupport';
import { storedOrderOf } from './staffOrdersSupport';
import { registerThroughApi } from './support';

/**
 * Ticket 50 T7 smoke (E2E-50-20), part of the post-merge Sanity set with N-50-01 and `npm run probe` (e2e plan section
 * 11): a fresh Customer's plain Order is delivered by a fresh DeliveryPerson and collected at the prefilled total; a
 * Moderator reads it on Reports (Today) and again after a reload; the DeliveryPerson's read is `403`. The figures are
 * deltas of the API baseline because the schema is shared. The duration is attached to the report, not asserted.
 *
 * Written test-first on 2026-12-16. Before the feature it fails at its first positive control: the report route does not
 * exist.
 */
test('E2E-50-20 a Moderator reads a collected Order on Reports, the same after a reload; a DeliveryPerson is refused',
  { tag: ['@t50', '@t50-T7', '@smoke'] }, async ({ browser, actors, api }, testInfo) => {
    test.setTimeout(240_000);
    const started = Date.now();
    const today = dhakaDay();
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Report smoke');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(m.user);
    const reader = reportApi(mSession);
    try {
      const before = await reader.read({ period: 'TODAY' });
      const p = await collectedOrder(mSession, await plainOrder(api, k, products), d1);
      const total = storedOrderOf(p.trackingNumber).originalTotal;
      const after = await reader.read({ period: 'TODAY' });
      expect(reportDelta(figuresOf(before), figuresOf(after)), 'one Order placed, collected at its total')
        .toEqual(expectedDelta({ orders: 1, original: total, collected: total }));

      const ui = reportUi(m.page);
      const range = { from: today.today, to: today.today };
      await test.step('M opens Reports on Today: the tiles show the new figures', async () => {
        await openReports(m.page);
        const shown = await choosePreset(m.page, 'TODAY');
        expect(figuresOf(shown.body)).toEqual(figuresOf(after));
        await ui.expectShows(figuresOf(after), range);
      });

      await test.step('after a reload and Today again the same figures show', async () => {
        await reloadReports(m.page, { period: 'LAST_30_DAYS' });
        await choosePreset(m.page, 'TODAY');
        await ui.expectShows(figuresOf(after), range);
      });

      await test.step('D1\'s read is 403', async () => {
        await expectError(await reportApi(d1.session).raw('period=TODAY'), 403, 'ACCESS_DENIED');
      });
    } finally {
      await testInfo.attach('duration', { body: `${Date.now() - started} ms`, contentType: 'text/plain' });
      await m.context.close();
      await mSession.dispose();
      today.assertSameDay();
    }
  });
