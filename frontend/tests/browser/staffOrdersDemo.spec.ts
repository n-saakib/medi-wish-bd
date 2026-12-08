import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
import { ApiSession, apiStaff, expectError, listUsers } from './apiSession';
import { createCategory, expect, getProduct, staffContext, token } from './catalogSupport';
import { accountCartApi, loadWithAccountCart, seedCartProduct, signInWithCart, test } from './cartSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placeGuestOrderThroughApi,
  placementResponseWhere, ready, syntheticRecipient,
} from './checkoutSupport';
import { awaitDeliveryState, parseCapturedMessage } from './notificationStatus';
import { expectHistoryResponse, expectSame, historyUi, openOrdersFromAccount, orderHistoryCopy } from './orderHistorySupport';
import { storedProfile } from './profileSupport';
import { word } from './searchSupport';
import {
  acceptedSnapshot, captureNames, confirmInPage, expectStaffDetailResponse, expectStaleAnswer, findInQueue, newCaptures,
  openStaffDetail, orderEventCounts, paymentCellText, queueHit, queueUi, signInFor, staffDetailUi,
  staffOrdersCopy, staffOrdersLink, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { registerThroughApi, signedInModerator } from './support';
import { apiUrl, frontendUrl, testNotificationCaptureVariable } from './testApi';

// Only this evidence-producing demo skips; the T5–T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 34 demonstration');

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
 * Ticket 34 T8 demonstration (E2E-34-30): the plan's demo steps in the browser and API with synthetic values. Writes
 * `steps.txt` per browser project under `MEDI_WISH_DEMO_DIR` with the revision and one PASS line per step in fixed
 * phrases: never a Tracking Number, Order id, password, mobile or address.
 */
test('E2E-34-30 the staff Order review demo runs end to end', { tag: ['@t34', '@t34-T8'] },
  async ({ page, browser, actors, api, playwright }, testInfo) => {
    test.setTimeout(600_000);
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
    const captures = process.env[testNotificationCaptureVariable];
    expect(captures, 'the run capture directory from the test API setup').toBeTruthy();

    const admin = await actors('admin');
    const category = await createCategory(admin, `Demo ${token()}`);
    const flagged = await seedCartProduct(admin, category.id, `${word()} demo flagged`, '64.00', null,
      { requireValidation: true });
    const p = await seedCartProduct(admin, category.id, `${word()} demo`, '38.00');
    const k = await registerThroughApi(api);
    const mod = await apiStaff(api, 'MODERATOR');
    const signInMod = signInFor(mod.user);
    const queue = queueUi(page);
    const detail = staffDetailUi(page);
    const kContext = await browser.newContext({ baseURL: frontendUrl });
    const x = await staffContext(browser, 'admin');
    try {
      // 1: guest G with a flagged line; K (with an email) places A through /checkout.
      const g = (await placeGuestOrderThroughApi(playwright, [{ productId: flagged.id, quantity: 1 }],
        syntheticRecipient())).trackingNumber;
      const kPage = await kContext.newPage();
      const ui = checkoutUi(kPage);
      await accountCartApi(api, k).seed([{ productId: p.id, quantity: 1 }]);
      await signInWithCart(kPage, k);
      await loadWithAccountCart(kPage, () => kPage.goto(checkoutPath));
      await ready(ui, { account: true });
      await fillRecipient(ui, syntheticRecipient());
      const answered = placementResponseWhere(kPage);
      await ui.placeOrder.click();
      const a = (await expectPlacementResponse(await answered, { status: 201, guest: false })).order.trackingNumber;
      await expect(ui.placedHeading).toBeVisible();
      const [gId, aId] = [orderIdOf(g), orderIdOf(a)];
      const accepted = acceptedSnapshot([g, a]);
      await awaitDeliveryState(signInMod, g, 'SMS', 'SENT', 30_000, apiUrl, 'ORDER_PLACED');
      await awaitDeliveryState(signInMod, a, 'SMS', 'SENT', 30_000, apiUrl, 'ORDER_PLACED');
      await awaitDeliveryState(signInMod, a, 'EMAIL', 'SENT', 30_000, apiUrl, 'ORDER_PLACED');
      const baseline = captureNames(captures!);
      record(1, 'guest order with a review line and account order from checkout placed');

      // 2: M follows Orders; the Placed tab (oldest first) shows both rows where the API reports them.
      const m = await signedInModerator(page);
      const mSession = await ApiSession.signIn(m);
      try {
        await queue.load(() => staffOrdersLink(page).click());
        await expect(queue.tab('PLACED')).toHaveAttribute('aria-pressed', 'true');
        for (const [trackingNumber, review] of [[g, staffOrdersCopy.review.PENDING], [a, staffOrdersCopy.review.NOT_REQUIRED]]) {
          const hit = await queueHit(mSession, trackingNumber, 'PLACED');
          const shown = await queue.showRow(trackingNumber, 'PLACED');
          expect(shown.pageIndex, 'the row is on the page the API reports').toBe(hit.pageIndex);
          await expect(queue.reviewCell(trackingNumber)).toHaveText(review);
          await expect(queue.paymentCell(trackingNumber)).toHaveText(paymentCellText);
        }
        record(2, 'placed tab pages oldest first and lists both orders with review and payment');

        // 3: M confirms G; the review stays pending and COD uncollected; one audit row and no event for a guest.
        await openStaffDetail(page, gId, storedOrderOf(g));
        const gConfirmed = await confirmInPage(page);
        const gDetail = await expectStaffDetailResponse(gConfirmed, storedOrderOf(g), { id: gId });
        expect(gDetail.status, 'G is Confirmed').toBe('CONFIRMED');
        await expect(detail.success).toBeVisible();
        await expect(detail.confirm, 'no Confirm control once confirmed').toHaveCount(0);
        await expect(detail.reviewPendingChip, 'the review stays pending').toBeVisible();
        await detail.open(detail.payment);
        await expect(detail.payment).toContainText(staffOrdersCopy.paymentState);
        expect(gDetail.review, 'review pending').toBe('PENDING');
        expect(gDetail.payment, 'COD not collected').toEqual({ method: 'COD', state: 'NOT_COLLECTED' });
        expect(statusEvents(g), 'one audit row for G').toHaveLength(1);
        expect(orderEventCounts(g), 'a guest confirm writes no event').toEqual({ ORDER_PLACED: 1 });
        record(3, 'guest order confirmed with the review pending and cash on delivery uncollected');

        // 4: Placed no longer lists G; Confirmed does.
        expect(await findInQueue(mSession, g, 'PLACED'), 'G left the Placed tab').toBeNull();
        await queue.load(() => detail.ordersLink.click());
        await queue.showRow(g, 'CONFIRMED');
        record(4, 'confirmed order moved from the placed tab to the confirmed tab');

        // 5: M and Admin X hold A at version 0; M confirms; X's confirm is stale and reloads with a neutral alert.
        const seenByM = await openStaffDetail(page, aId, storedOrderOf(a));
        const seenByX = await openStaffDetail(x.page, aId, storedOrderOf(a));
        expect(seenByM.version === 0 && seenByX.version === 0, 'both hold version 0').toBe(true);
        expect((await confirmInPage(page)).status(), 'M confirms A').toBe(200);
        await expectStaleAnswer(await confirmInPage(x.page));
        await expect(staffDetailUi(x.page).stale).toBeVisible();
        await expect(staffDetailUi(x.page).statusChip('CONFIRMED')).toBeVisible();
        const events = statusEvents(a);
        expect(events, 'one audit row for A').toHaveLength(1);
        expect(events[0].actor === m.username, 'the audit row names M').toBe(true);
        expect(orderEventCounts(a), 'A: one placement and one confirmation event')
          .toEqual({ ORDER_PLACED: 1, ORDER_CONFIRMED: 1 });
        record(5, 'second confirm by an admin refused as stale with automatic reload and neutral alert');

        // 6: exactly one confirmation email, to K, for A; nothing for G; no confirmation SMS.
        await awaitDeliveryState(signInMod, a, 'EMAIL', 'SENT', 30_000, apiUrl, 'ORDER_CONFIRMED');
        const added = newCaptures(captures!, baseline).map(parseCapturedMessage);
        const confirmations = added.filter((message) => message.subject === staffOrdersCopy.confirmationSubject(a));
        expect(confirmations, 'one confirmation email for A').toHaveLength(1);
        expect(confirmations[0].channel).toBe('EMAIL');
        expect(confirmations[0].recipient === k.email, 'it goes to K\'s email').toBe(true);
        expect(added.some((message) => message.text.includes(g)), 'nothing new for G').toBe(false);
        expect(added.some((message) => message.channel === 'SMS' && message.text.includes(a)), 'no SMS for A').toBe(false);
        record(6, 'exactly one confirmation email for the account order and nothing for the guest order');

        // 7: K's history shows A as Confirmed.
        const history = historyUi(kPage);
        const listed = await expectHistoryResponse(await openOrdersFromAccount(kPage), { page: 0 });
        expect(listed.items.find((item) => item.trackingNumber === a)?.status, 'A is Confirmed in the API').toBe('CONFIRMED');
        await expect(history.row(a)).toContainText(orderHistoryCopy.statusConfirmed);
        record(7, 'customer history shows the order confirmed');

        // 8: M is refused on Users and roles, a full profile and a price change.
        await page.goto('/staff');
        await expect(staffOrdersLink(page)).toBeVisible();
        await expect(page.getByRole('link', { name: 'Users and roles', exact: true })).toHaveCount(0);
        await page.goto('/admin/users');
        await expect(page.getByRole('alert').filter({ hasText: 'Only Admins can manage users.' })).toBeVisible();
        const kId = storedProfile(k.username).id;
        await expectError(await listUsers(mSession, { username: k.username }), 403, 'ACCESS_DENIED');
        await expectError(await mSession.call('GET', `/api/admin/users/${kId}/profile`), 403, 'ACCESS_DENIED');
        const product = await getProduct(admin, p.id);
        await expectError(await mSession.call('PUT', `/api/staff/products/${p.id}/pricing`,
          { data: { sellingPrice: '1.00', mrp: null, version: product.version } }), 403, 'ACCESS_DENIED');
        expect((await getProduct(admin, p.id)).sellingPrice, 'the price is unchanged').toBe('38.00');
        record(8, 'moderator refused on user administration, full profiles and price changes');

        // 9: the accepted snapshots of both Orders are unchanged.
        expectSame(acceptedSnapshot([g, a]), accepted, 'the accepted values are unchanged');
        record(9, 'accepted order snapshots unchanged by confirmation');
      } finally {
        await mSession.dispose();
      }
    } finally {
      await x.context.close();
      await kContext.close();
      await mod.session.dispose();
    }
  });
