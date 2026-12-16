import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { ApiSession, apiStaff, expectError } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { collectionApi, moneyTimes, recordBody, voidBody } from './codCollectionSupport';
import { deliveredOrder } from './deliveryOutcomeSupport';
import { deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { plainOrder } from './manualReviewSupport';
import {
  accountSender, approvedRefund, dhakaDay, recordOrderTotal, recordedRefund, seedRecordProducts, syntheticRefundReference,
} from './refundSupport';
import {
  awaitReportSettled, captureReports, choosePreset, collectedOn, dhakaInstant, emptyReportDays, expectedDelta, failReads,
  figuresOf, hideTab, openReports, presetDates, reportApi, reportCopy, reportRoutes, reportUi, shiftOrderTo, showRange,
  showTab, textOf, type ReportFigures,
} from './reportsSupport';
import { orderVersion } from './staffOrdersSupport';
import { registerThroughApi } from './support';

// Only this evidence-producing demo skips; the T5-T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 50 demonstration');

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

const P = recordOrderTotal;

/**
 * Ticket 50 T8 demonstration (E2E-50-30) with synthetic users on two weeks of empty days, so the figures shown are the
 * demonstration's own. Writes `steps.txt` per browser project under `MEDI_WISH_DEMO_DIR` with the revision and one PASS
 * line per step in fixed phrases (never a Tracking Number, id, amount, name, mobile, address or password), and a screenshot
 * per step that illustrates and does not prove.
 *
 * Written test-first on 2026-12-16. Before the feature it fails at step 1: there is no Reports page.
 */
test('E2E-50-30 the reports demonstration runs end to end', { tag: ['@t50', '@t50-T8'] },
  async ({ browser, actors, api }, testInfo) => {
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
    const record = async (page: Page, step: number, observed: string) => {
      appendFileSync(path.join(directory, 'steps.txt'),
        `${new Date().toISOString()} revision=${rev} step=${step} result=PASS observed=${observed}\n`, 'utf8');
      await page.screenshot({ path: path.join(directory, `step-${step}.png`), fullPage: true });
    };
    const today = dhakaDay();

    const admin = await actors('admin');
    const products = await seedRecordProducts(admin, 'Report demo');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const x = await staffContext(browser, 'admin');
    const mSession = await ApiSession.signIn(m.user);
    const kSession = await ApiSession.signIn(k);
    const contexts = [m.context, x.context];
    const reader = reportApi(mSession);
    const ui = reportUi(m.page);
    try {
      // 1: the Moderator opens Reports and reads Today, Last 7 days and Last 30 days.
      await openReports(m.page);
      for (const name of ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS'] as const) {
        const shown = await choosePreset(m.page, name);
        expect(figuresOf(shown.body)).toEqual(figuresOf(await reader.read({ period: name })));
        await ui.expectShows(figuresOf(shown.body), presetDates(name, today.today));
      }
      await record(m.page, 1, 'three-presets-shown-and-equal-the-api');

      const week = await emptyReportDays(mSession, 7);
      let second = await emptyReportDays(mSession, 7);
      for (let attempt = 0; attempt < 5 && second.some((date) => week.includes(date)); attempt += 1) {
        second = await emptyReportDays(mSession, 7);
      }
      expect(second.some((date) => week.includes(date)), 'the two weeks do not overlap').toBe(false);
      const [placedOn, collectedDay, , , refundedDay] = week;

      /** Shows one day or range and checks the page equals the API and the expected absolute figures. */
      const expectRange = async (from: string, to: string, expected: ReportFigures) => {
        const shown = await showRange(m.page, from, to);
        expect(figuresOf(shown.body)).toEqual(expected);
        expect(figuresOf(await reader.read({ from, to }))).toEqual(expected);
        await ui.expectShows(expected, { from, to });
      };

      // 2: an Order placed on the first day, collected on the second and refunded on the fifth, day by day.
      const p = await plainOrder(api, k, products);
      const collected = await collectedOn(mSession, p, d1, {
        placed: dhakaInstant(placedOn, '10:00'), delivered: dhakaInstant(collectedDay, '13:00'),
        collected: dhakaInstant(collectedDay, '14:00'),
      }, { actor: m.user.username });
      const approval = await approvedRefund(mSession, m.user.username, accountSender(kSession), p, collected, { amount: P });
      await recordedRefund(mSession, m.user.username, collected, approval,
        { amount: P, refundedOn: refundedDay, reference: syntheticRefundReference() });
      await expectRange(placedOn, placedOn, expectedDelta({ orders: 1, original: P }));
      await expectRange(collectedDay, collectedDay, expectedDelta({ collected: P }));
      await record(m.page, 2, 'placed-and-collected-days-show-their-own-figures');

      // 3: the refund-only day shows a negative net with the minus and the not-a-loss line.
      await expectRange(refundedDay, refundedDay, expectedDelta({ refunded: P }));
      await expect(ui.tiles.net.hint).toHaveText(reportCopy.negativeHint);
      expect(await textOf(ui.tiles.net.value)).toMatch(/^−/);
      await record(m.page, 3, 'refund-only-day-negative-net-explained');

      // 4: a mistaken collection is voided and recorded again; the money moves to the right day.
      const [start, collectionDay, , mistakeDay] = second;
      const q = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
      shiftOrderTo(q.trackingNumber, dhakaInstant(start, '10:00'));
      const mistaken = await collectionApi(mSession).record(q.orderId, recordBody({
        version: orderVersion(q.trackingNumber), amount: moneyTimes(P, 10), collectedAt: dhakaInstant(mistakeDay, '09:00'),
        note: 'Synthetic: typed ten times the amount',
      }));
      expect(mistaken.status()).toBe(200);
      await expectRange(mistakeDay, mistakeDay, expectedDelta({ collected: moneyTimes(P, 10) }));
      const voided = await collectionApi(mSession).void(q.orderId,
        voidBody({ version: orderVersion(q.trackingNumber), reason: 'Synthetic: typed ten times the amount' }));
      expect(voided.status()).toBe(200);
      const corrected = await collectionApi(mSession).record(q.orderId, recordBody({
        version: orderVersion(q.trackingNumber), amount: P, collectedAt: dhakaInstant(collectionDay, '14:00'),
      }));
      expect(corrected.status()).toBe(200);
      await expectRange(collectionDay, collectionDay, expectedDelta({ collected: P }));
      await expectRange(mistakeDay, mistakeDay, expectedDelta({}));
      await record(m.page, 4, 'corrected-collection-moved-to-the-right-day');

      // 5: an approval that is not recorded adds nothing to Completed refunds.
      const r = await plainOrder(api, k, products);
      const rCollected = await collectedOn(mSession, r, d1,
        { placed: dhakaInstant(start, '11:00'), collected: dhakaInstant(collectionDay, '15:00') }, { actor: m.user.username });
      await approvedRefund(mSession, m.user.username, accountSender(kSession), r, rCollected, { amount: P });
      const range = { from: start, to: mistakeDay };
      await expectRange(range.from, range.to, expectedDelta({ orders: 2, original: moneyTimes(P, 2), collected: moneyTimes(P, 2) }));
      await record(m.page, 5, 'approved-not-recorded-refund-adds-nothing');

      // 6: a hidden tab sends nothing; on return a failed refresh keeps the figures and the last successful time.
      await m.page.clock.install();
      const capture = captureReports(m.page);
      await openReports(m.page);
      await awaitReportSettled(m.page, capture);
      await m.page.clock.pauseAt(new Date(Date.now() + 1000));
      const shownAsOf = await textOf(ui.dataAsOf);
      await hideTab(m.page);
      await m.page.clock.runFor(5 * 60 * 1000);
      const stop = await failReads(m.page, 503);
      const seen = capture.answered().length;
      await showTab(m.page);
      await awaitReportSettled(m.page, capture, seen);
      await m.page.clock.runFor(100);
      await expect(ui.refreshAlert).toBeVisible();
      expect(await textOf(ui.dataAsOf)).toBe(shownAsOf);
      await record(m.page, 6, 'hidden-tab-resumed-and-failed-refresh-keeps-data');
      await stop();
      await m.page.clock.resume();

      // 7: an Admin reads the same figures.
      await openReports(x.page);
      const adminShown = await showRange(x.page, range.from, range.to);
      expect(figuresOf(adminShown.body)).toEqual(figuresOf(await reader.read(range)));
      await record(x.page, 7, 'admin-reads-the-same-figures');

      // 8: a DeliveryPerson and a Customer are refused.
      const stranger = await apiStaff(api, 'DELIVERY_PERSON');
      await expectError(await reportApi(stranger.session).raw('period=TODAY'), 403, 'ACCESS_DENIED');
      await expectError(await reportApi(kSession).raw('period=TODAY'), 403, 'ACCESS_DENIED');
      const customer = await userContext(browser, k);
      contexts.push(customer.context);
      await settledGoto(customer.page, reportRoutes.page);
      await expect(customer.page).toHaveURL(/\/account(\?|$)/);
      await expect(reportUi(customer.page).totals).toHaveCount(0);
      await record(customer.page, 8, 'delivery-person-and-customer-refused');
      await stranger.session.dispose();
    } finally {
      for (const context of contexts.reverse()) await context.close();
      await mSession.dispose();
      await kSession.dispose();
      today.assertSameDay();
    }
  });
