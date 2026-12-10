import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { formatDateTime } from './accountRecoverySupport';
import { ApiSession, apiCustomer, apiSuperAdmin, changeRole, findUser, readUserRoles } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { signInWithCart, test } from './cartSupport';
import {
  changeDeliveryPersonInPage, confirmOrder, deliveryItems, deliveryPerson, deliveryUi, dispatchApi,
  dispatchCopy, dispatchedRevision, dispatchRoutes, dispatchUi, expectDeliveryItemResponse, markReadyInPage,
  openDispatchDetail, pickUpInPage, readyOrder, settledGoto, userContext,
} from './dispatchSupport';
import { guestTrackingRoutes, trackingUi, trackOrder } from './guestTrackingSupport';
import { flaggedOrder, guestReviewOrder, plainOrder, reviewApi, seedReviewProducts } from './manualReviewSupport';
import { detailUi, holdsAny, orderHistoryCopy, orderHistoryRoutes } from './orderHistorySupport';
import {
  expectStaffDetailResponse, expectStaffError, orderEventCounts, orderVersion, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, frontendUrl } from './testApi';

// Only this evidence-producing demo skips; the T5–T7 specs run without an evidence folder.
test.skip(!process.env.MEDI_WISH_DEMO_DIR, 'Set MEDI_WISH_DEMO_DIR to record the Ticket 40 demonstration');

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
 * Ticket 40 T8 demonstration (E2E-40-30): implementation plan §2 Demo steps 1–11 with synthetic users. Browser
 * adaptations (one schema is shared by Chrome and Edge): usernames are random per run, the picker is checked by
 * inclusion/exclusion, and the `curl.exe` steps are API requests. Writes `steps.txt` per browser project under
 * `MEDI_WISH_DEMO_DIR` with the revision and one PASS line per step in fixed phrases: never a Tracking Number, id,
 * password, mobile, address or name.
 *
 * Written test-first on 2026-12-09. Before the feature it fails at step 2: the staff detail has no **Mark ready for
 * delivery**.
 */
test('E2E-40-30 the dispatch demo runs end to end', { tag: ['@t40', '@t40-T8'] },
  async ({ page, browser, actors, api, playwright }, testInfo) => {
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
    const products = await seedReviewProducts(admin, 'Dispatch demo');
    const k = await registerThroughApi(api);
    const rafiq = await deliveryPerson(api);
    const sumon = await deliveryPerson(api);
    const owner = await apiSuperAdmin(api);
    const a = await flaggedOrder(api, k, products);
    const g = await guestReviewOrder(playwright, 'plain', products);
    const m = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(m.user);
    const staff = dispatchUi(m.page);
    const guest = await browser.newContext({ baseURL: frontendUrl });
    const contexts = [m.context, guest];
    try {
      // 1: M confirms A (flagged) and G (guest, plain).
      for (const order of [a, g]) await confirmOrder(mSession, order);
      record(1, 'account-and-guest-orders-confirmed');

      // 2: Mark ready on G; the picker includes both DeliveryPeople and no staff; choose rafiq.
      await openDispatchDetail(m.page, g);
      await staff.markReady.click();
      await expect(staff.readyHeading).toBeVisible();
      await expect.poll(() => staff.optionLabels(staff.readyPicker), 'both DeliveryPeople offered')
        .toEqual(expect.arrayContaining([rafiq.user.username, sumon.user.username]));
      const labels = await staff.optionLabels(staff.readyPicker);
      expect([m.user.username, admin.user.username, k.username].some((name) => labels.includes(name)),
        'no staff or Customer offered').toBe(false);
      await staff.readyBack.click();
      const gReady = await expectStaffDetailResponse(await markReadyInPage(m.page, rafiq.user.username),
        storedOrderOf(g.trackingNumber), { id: g.orderId, version: orderVersion(g.trackingNumber) });
      expect(gReady.status, 'G is Ready').toBe('READY_FOR_DELIVERY');
      await expect(staff.readyNotice).toBeVisible();
      await expect(staff.assignee(rafiq.user.username)).toBeVisible();
      await staff.open(staff.history);
      const readyAt = gReady.history.find((entry) => entry.status === 'READY_FOR_DELIVERY')!.at;
      await expect(staff.history)
        .toContainText(dispatchCopy.readyEntry(formatDateTime(readyAt), m.user.username, rafiq.user.username));
      record(2, 'guest-order-ready-picker-lists-delivery-people-only');

      // 3: A (review pending) is marked ready for rafiq: review is not required for Ready.
      await openDispatchDetail(m.page, a, { review: 'PENDING' });
      await expectStaffDetailResponse(await markReadyInPage(m.page, rafiq.user.username), storedOrderOf(a.trackingNumber),
        { id: a.orderId, review: 'PENDING', version: orderVersion(a.trackingNumber) });
      record(3, 'pending-review-order-ready');

      // 4: sumon has nothing; sumon's pickup of G is 404; M's /delivery is empty.
      const sumonPage = await userContext(browser, sumon.user);
      contexts.push(sumonPage.context);
      expect((await deliveryUi(sumonPage.page).openFromAccount()).items, 'sumon has nothing').toEqual([]);
      await expectStaffError(await dispatchApi(sumon.session).pickup(g.orderId, orderVersion(g.trackingNumber)), 404,
        'NOT_FOUND');
      expect((await deliveryUi(m.page).open()).items, 'the Moderator has nothing').toEqual([]);
      record(4, 'other-delivery-person-and-moderator-see-nothing');

      // 5: rafiq sees G and A; A is not ready; G is picked up and is under To deliver after reload; one notice for G.
      const rafiqPage = await userContext(browser, rafiq.user);
      contexts.push(rafiqPage.context);
      const delivery = deliveryUi(rafiqPage.page);
      await delivery.openFromAccount();
      const listed = await delivery.selectTab('READY_FOR_DELIVERY');
      expect(listed.items.map((item) => item.id).sort(), 'G and A').toEqual([g.orderId, a.orderId].sort());
      await expect(delivery.notReady(a.trackingNumber)).toBeVisible();
      await expect(delivery.pickedUp(a.trackingNumber)).toHaveCount(0);
      await expectDeliveryItemResponse(await pickUpInPage(rafiqPage.page, g.trackingNumber),
        { id: g.orderId, status: 'OUT_FOR_DELIVERY' });
      expect((await delivery.reload()).items.map((item) => item.id), 'G to deliver').toEqual([g.orderId]);
      expect(orderEventCounts(g.trackingNumber).ORDER_OUT_FOR_DELIVERY, 'one pickup notice for G').toBe(1);
      expect(orderEventCounts(a.trackingNumber).ORDER_OUT_FOR_DELIVERY, 'none for Ready').toBeUndefined();
      record(5, 'assignee-picks-up-guest-order-not-ready-card-shown');

      // 6: rafiq's API pickup of A at its current version is 409 STALE_UPDATE; nothing written.
      const aVersion = orderVersion(a.trackingNumber);
      const aItem = (await deliveryItems(rafiq.session, 'READY_FOR_DELIVERY')).find((item) => item.id === a.orderId);
      expect(aItem?.pickupAllowed, 'A not allowed yet').toBe(false);
      await expectStaffError(await dispatchApi(rafiq.session).pickup(a.orderId, aVersion), 409, 'STALE_UPDATE');
      expect(orderVersion(a.trackingNumber), 'nothing written').toBe(aVersion);
      record(6, 'unreviewed-pickup-refused');

      // 7: M approves A; rafiq picks it up; revision 1 dispatched; one status row by rafiq.
      await reviewApi(mSession).approve(a.orderId, orderVersion(a.trackingNumber));
      await delivery.reload();
      await delivery.selectTab('READY_FOR_DELIVERY');
      await expectDeliveryItemResponse(await pickUpInPage(rafiqPage.page, a.trackingNumber),
        { id: a.orderId, status: 'OUT_FOR_DELIVERY' });
      expect(dispatchedRevision(a.trackingNumber), 'revision 1 dispatched').toBe(1);
      expect(statusEvents(a.trackingNumber).filter((event) => event.toStatus === 'OUT_FOR_DELIVERY')
        .map((event) => event.actor), 'one pickup by rafiq').toEqual([rafiq.user.username]);
      record(7, 'approved-order-picked-up');

      // 8: B is ready for rafiq; M changes it to sumon; rafiq's open page gets "no longer assigned".
      const b = await readyOrder(mSession, await plainOrder(api, k, products), rafiq);
      await delivery.reload();
      await delivery.selectTab('READY_FOR_DELIVERY');
      await openDispatchDetail(m.page, b);
      await changeDeliveryPersonInPage(m.page, sumon.user.username);
      await expect(staff.changedNotice).toBeVisible();
      expect((await pickUpInPage(rafiqPage.page, b.trackingNumber)).status(), 'no longer visible').toBe(404);
      await expect(delivery.notAssigned).toBeVisible();
      await expect(delivery.card(b.trackingNumber)).toHaveCount(0);
      record(8, 'reassigned-order-refused-to-old-assignee');

      // 9: C is ready for sumon; the Super Admin demotes sumon; sumon's next request is 401; M reassigns C.
      const c = await readyOrder(mSession, await plainOrder(api, k, products), sumon);
      const sumonId = (await findUser(owner.session, sumon.user.username)).id;
      await changeRole(owner.session, sumonId, 'CUSTOMER', (await readUserRoles(owner.session, sumonId)).rolesVersion);
      try {
        expect((await dispatchApi(sumon.session).raw('GET', dispatchRoutes.deliveryList('READY_FOR_DELIVERY', 0),
          undefined, {}, sumon.session.accessToken)).status(), 'the revoked session').toBe(401);
        await openDispatchDetail(m.page, c);
        await expect(staff.ineligible).toBeVisible();
        await changeDeliveryPersonInPage(m.page, rafiq.user.username);
        await expect(staff.ineligible).toHaveCount(0);
      } finally {
        await changeRole(owner.session, sumonId, 'DELIVERY_PERSON',
          (await readUserRoles(owner.session, sumonId)).rolesVersion);
      }
      record(9, 'demoted-assignee-revoked-order-reassigned');

      // 10: K's Order page and G's tracking show the status text and no delivery person.
      await signInWithCart(page, k);
      await settledGoto(page, orderHistoryRoutes.detailPage(a.orderId));
      await expect(detailUi(page).chip).toHaveText(orderHistoryCopy.statusOut);
      expect(holdsAny(await detailUi(page).main.innerText(), [rafiq.user.username]), 'no delivery person').toBe(false);
      const gPage = await guest.newPage();
      await settledGoto(gPage, guestTrackingRoutes.formPage);
      await trackOrder(gPage, g.trackingNumber, g.password);
      await expect(trackingUi(gPage).chip).toHaveText(orderHistoryCopy.statusOut);
      expect(holdsAny(await trackingUi(gPage).main.innerText(), [rafiq.user.username]), 'no delivery person').toBe(false);
      record(10, 'customer-and-guest-see-status-text-only');

      // 11: Customer 403 on the delivery list; DeliveryPerson 403 on ready; anonymous 401; the log holds no value.
      const customer = await apiCustomer(api);
      await expectStaffError(await dispatchApi(customer.session).deliveryOrders('READY_FOR_DELIVERY'), 403, 'ACCESS_DENIED');
      await expectStaffError(await dispatchApi(rafiq.session).ready(c.orderId, orderVersion(c.trackingNumber),
        rafiq.id), 403, 'ACCESS_DENIED');
      expect((await dispatchApi(customer.session).raw('GET', dispatchRoutes.deliveryList('READY_FOR_DELIVERY', 0),
        undefined, {}, null)).status(), 'anonymous').toBe(401);
      const stored = [a, b, c].map((order) => storedOrderOf(order.trackingNumber));
      const slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
      expect(holdsAny(slice, stored.flatMap((order) => [order.recipientName, order.mobile, order.addressLine])),
        'the API log holds no recipient, mobile or address').toBe(false);
      record(11, 'wrong-roles-refused-log-clean');
    } finally {
      for (const context of contexts.reverse()) await context.close();
    }
  });
