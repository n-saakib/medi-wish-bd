import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { ApiSession, apiStaff, expectError } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import {
  ageOrder, awaitDashboardSettled, closeOutAll, countWorkQueuesReads, dashboardPath, dashboardUi, entryOf, failWorkQueuesReads,
  lastBodyOf, olderThanAll, openClocked, oldestText, pressRefresh, queueDelta, settledAfter, tick, workQueuesApi,
} from './dashboardSupport';
import { failedOrder, outOrder } from './deliveryOutcomeSupport';
import { deliveryPerson, readyOrder, settledGoto, userContext } from './dispatchSupport';
import { approveInPage, flaggedOrder, plainOrder, reviewUi, seedReviewProducts, type FixtureOrder } from './manualReviewSupport';
import { storedProfile } from './profileSupport';
import { choosePreset, hideTab, openReports, showTab } from './reportsSupport';
import { queueUi } from './staffOrdersSupport';
import { registerThroughApi } from './support';

// Only this evidence-producing demo skips; the T5-T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 48 demonstration');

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
 * Ticket 48 T8 demonstration (E2E-48-30) with synthetic users. Writes `steps.txt` per browser project under
 * `MEDI_WISH_DEMO_DIR` with the revision and one PASS line per step in fixed phrases (never a Tracking Number, id, name,
 * mobile, address, username or password), and a screenshot per step that illustrates and does not prove. Every figure is a
 * delta of an API baseline because the schema is shared; every Order the demo makes is closed in `finally`.
 *
 * Written test-first on 2026-12-19. Before the feature it fails at step 1: there is no Dashboard page.
 */
test('E2E-48-30 the dashboard demonstration runs end to end', { tag: ['@t48', '@t48-T8'] },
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

    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Dashboard demo');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const x = await staffContext(browser, 'admin');
    const mSession = await ApiSession.signIn(m.user);
    const contexts = [m.context, x.context];
    const toClose: { order: FixtureOrder; assignee?: typeof d1 }[] = [];
    const ui = dashboardUi(m.page);
    const adminUi = dashboardUi(x.page);
    /** Reloads the dashboard under a paused clock and waits for its first read. */
    const reopen = async (page: Page) => {
      const reads = countWorkQueuesReads(page);
      await settledGoto(page, dashboardPath);
      await page.clock.runFor(100);
      await awaitDashboardSettled(page, reads);
      return lastBodyOf(page);
    };
    try {
      // 1: the Moderator and the Admin open the Dashboard side by side.
      await openClocked(m.page);
      await openClocked(x.page);
      const first = { m: (await pressRefresh(m.page))!, a: (await pressRefresh(x.page))! };
      await ui.expectShows(first.m);
      await adminUi.expectShows(first.a);
      await record(m.page, 1, 'moderator-and-admin-open-the-dashboard');

      // 2: a Customer places a flagged Order; both see it at the next 30 s read.
      const p = await flaggedOrder(api, k, products);
      toClose.push({ order: p, assignee: d1 });
      const seen = { m: (await tick(m.page, 30_000))!, a: (await tick(x.page, 30_000))! };
      for (const body of [seen.m, seen.a]) {
        expect(queueDelta(first.m, body).PLACED.count, 'Placed is up').toBe(1);
        expect(queueDelta(first.m, body).REVIEW.count, 'Review is up').toBe(1);
      }
      await adminUi.expectShows(seen.a);
      await record(x.page, 2, 'both-see-the-flagged-order-at-the-next-read');

      // 3: the review is approved through the drill-down.
      await ui.tile('REVIEW').card.click();
      await expect(m.page).toHaveURL('/staff/orders?tab=REVIEW');
      const queue = queueUi(m.page);
      await queue.showRow(p.trackingNumber, 'REVIEW');
      await queue.rowLink(p.trackingNumber).click();
      await expect(reviewUi(m.page).approve).toBeVisible();
      expect((await approveInPage(m.page)).status(), 'the order is approved').toBe(200);
      const afterApproval = await reopen(m.page);
      expect(queueDelta(first.m, afterApproval).REVIEW.count, 'Review is back down').toBe(0);
      await record(m.page, 3, 'review-approved-through-the-drill-down');

      // 4: the Order is readied, picked up and fails delivery; the tiles, Waiting time and Delivery load follow.
      await readyOrder(mSession, p, d1);
      const ready = (await tick(m.page, 30_000))!;
      expect(queueDelta(afterApproval, ready).READY_FOR_DELIVERY.count, 'Ready for delivery is up').toBe(1);
      await outOrder(mSession, p, d1);
      const out = (await tick(m.page, 30_000))!;
      expect(queueDelta(ready, out).OUT_FOR_DELIVERY.count, 'Out for delivery is up').toBe(1);
      await failedOrder(mSession, p, d1);
      const failed = (await tick(m.page, 30_000))!;
      expect(queueDelta(out, failed).FAILED_DELIVERY.count, 'Failed delivery is up').toBe(1);
      await expect(ui.tile('FAILED_DELIVERY').value).toHaveText(entryOf(failed, 'FAILED_DELIVERY').count.toLocaleString('en-US'));
      await ui.expectWaiting(failed);
      await ui.expectShows(failed);
      await record(m.page, 4, 'order-readied-picked-up-and-failed-and-the-dashboard-followed');

      // 5: an Order 400 days old stays counted while Reports shows the last 30 days.
      const old = await plainOrder(api, k, products);
      toClose.push({ order: old });
      olderThanAll('PLACED', old.trackingNumber);
      ageOrder(old.trackingNumber, 'PLACED', '400 days');
      // Reports opens in its own context: the Dashboard's context has a paused clock, under which Reports' first read never fires.
      const reports = await staffContext(browser, 'moderator');
      try {
        await openReports(reports.page);
        await choosePreset(reports.page, 'LAST_30_DAYS');
      } finally {
        await reports.context.close();
      }
      await m.page.bringToFront();
      const old400 = (await tick(m.page, 30_000))!;
      expect(queueDelta(failed, old400).PLACED.count, 'the old Order is counted').toBe(1);
      expect(oldestText(old400, 'PLACED'), 'its age is in hundreds of days').toMatch(/^\d{3,} d/);
      await ui.expectShows(old400);
      await record(m.page, 5, 'order-over-400-days-old-stays-counted');

      // 6: hide and resume, then a failed refresh keeps "Updated".
      const updated = await ui.updated.innerText();
      await hideTab(m.page);
      await m.page.clock.runFor(5 * 60 * 1000);
      const stop = await failWorkQueuesReads(m.page, 503);
      await settledAfter(m.page, () => showTab(m.page), { paint: true });
      await expect(ui.refreshAlert).toBeVisible();
      await expect(ui.updated, 'Updated keeps the last successful time').toHaveText(updated);
      await record(m.page, 6, 'hidden-tab-resumed-and-failed-refresh-keeps-updated');
      await stop();

      // 7: the Moderator's direct Admin profile URL is denied.
      const kId = storedProfile(k.username).id;
      await m.page.goto(`/admin/users/${kId}`);
      await expect(m.page.getByRole('main').getByRole('alert')).toHaveText('Only Admins can manage users.');
      await record(m.page, 7, 'moderator-admin-profile-url-denied');

      // 8: a DeliveryPerson and a Customer are refused.
      const stranger = await apiStaff(api, 'DELIVERY_PERSON');
      await expectError(await workQueuesApi(stranger.session).raw(''), 403, 'ACCESS_DENIED');
      await expectError(await workQueuesApi(d1.session).raw(''), 403, 'ACCESS_DENIED');
      const customer = await userContext(browser, k);
      contexts.push(customer.context);
      await settledGoto(customer.page, dashboardPath);
      await expect(customer.page).toHaveURL(/\/account(\?|$)/);
      await expect(dashboardUi(customer.page).tiles).toHaveCount(0);
      await record(customer.page, 8, 'delivery-person-and-customer-refused');
      await stranger.session.dispose();
    } finally {
      await closeOutAll(mSession, toClose).catch(() => undefined);
      for (const context of contexts.reverse()) await context.close();
      await mSession.dispose();
    }
  });
