import { ApiSession, expectError } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import {
  awaitDashboardSettled, captureWorkQueues, closeOutAll, countWorkQueuesReads, dashboardLink, dashboardPath, dashboardUi, entryOf,
  lastBodyOf, openDashboard, queueDelta, workQueuesApi,
} from './dashboardSupport';
import { settledGoto } from './dispatchSupport';
import { plainOrder, seedReviewProducts } from './manualReviewSupport';
import { queueUi } from './staffOrdersSupport';
import { registerThroughApi } from './support';

/**
 * Ticket 48 T7 smoke (E2E-48-20), part of the post-merge Sanity set with N-48-01 and `npm run probe` (e2e plan section 11): a
 * fresh Customer places one plain Order; a Moderator opens the Dashboard from the staff home and reads Placed +1 against the
 * API baseline, again after the drill-down and a reload, and finds the Order under the Placed tab; a Customer's read is `403`.
 * The schema is shared, so every figure is a delta of the baseline. The duration is attached to the report, not asserted.
 *
 * Written test-first on 2026-12-19. Before the feature it fails at its first positive control: the Dashboard page and the
 * work-queue route do not exist.
 */
test('E2E-48-20 a Moderator sees a new Order on the Dashboard, opens it from the Placed tile and sees it again after a reload; a Customer is refused',
  { tag: ['@t48', '@t48-T7', '@smoke'] }, async ({ browser, actors, api }, testInfo) => {
    test.setTimeout(240_000);
    const started = Date.now();
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Dashboard smoke');
    const k = await registerThroughApi(api);
    const m = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(m.user);
    const kSession = await ApiSession.signIn(k);
    const page = m.page;
    const ui = dashboardUi(page);
    const placed: Awaited<ReturnType<typeof plainOrder>>[] = [];
    try {
      const baseline = await workQueuesApi(mSession).read();
      placed.push(await plainOrder(api, k, products));
      const order = placed[0];
      const after = await workQueuesApi(mSession).read();
      expect(queueDelta(baseline, after).PLACED.count, 'the API reports one more Placed Order').toBe(1);

      await test.step('M opens the staff home, follows Dashboard and reads the Placed tile', async () => {
        await settledGoto(page, '/staff');
        await expect(dashboardLink(page)).toBeVisible();
        const capture = captureWorkQueues(page);
        await openDashboard(page);
        await capture.settled();
        const body = await lastBodyOf(page);
        expect(entryOf(body, 'PLACED').count - entryOf(baseline, 'PLACED').count, 'Placed is up by the Order').toBe(1);
        await expect(ui.tile('PLACED').value).toHaveText(entryOf(body, 'PLACED').count.toLocaleString('en-US'));
        await expect(ui.updated, 'the page shows an Updated time').toBeVisible();
        await ui.expectShows(body);
      });

      await test.step('the Placed tile opens the Placed tab, which lists the Order', async () => {
        await ui.tile('PLACED').card.click();
        await expect(page).toHaveURL('/staff/orders?tab=PLACED');
        const queue = queueUi(page);
        await expect(queue.tab('PLACED')).toHaveAttribute('aria-pressed', 'true');
        // `showRow` is for a loaded queue; the tab is pressed (and the address set) before its first page arrives, and the pager
        // (hence the range text) mounts only with the loaded page.
        await expect(queue.range, 'the Placed queue has loaded its first page').toBeVisible();
        const { row } = await queue.showRow(order.trackingNumber, 'PLACED');
        await expect(row).toBeVisible();
      });

      await test.step('back and a reload show the same Placed figure', async () => {
        await page.goBack();
        await expect(page).toHaveURL(new RegExp(`${dashboardPath}$`));
        const reads = countWorkQueuesReads(page);
        await page.reload();
        await awaitDashboardSettled(page, reads);
        const body = await lastBodyOf(page);
        expect(entryOf(body, 'PLACED').count - entryOf(baseline, 'PLACED').count, 'Placed is still up by the Order').toBe(1);
        await expect(ui.updated).toBeVisible();
        await ui.expectShows(body);
      });

      await test.step('a Customer\'s read is 403', async () => {
        await expectError(await workQueuesApi(kSession).raw(''), 403, 'ACCESS_DENIED');
      });
    } finally {
      await testInfo.attach('duration', { body: `${Date.now() - started} ms`, contentType: 'text/plain' });
      await closeOutAll(mSession, placed.map((order) => ({ order }))).catch(() => undefined);
      await m.context.close();
      await mSession.dispose();
      await kSession.dispose();
    }
  });
