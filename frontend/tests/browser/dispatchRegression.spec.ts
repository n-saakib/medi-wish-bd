import { readFileSync, statSync } from 'node:fs';
import { formatDateTime, holdNext, loseFirstResponse, recordPage, storedText } from './accountRecoverySupport';
import { ApiSession, apiStaff, apiSuperAdmin, changeRole, findUser, readUserRoles } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { syntheticRecipient } from './checkoutSupport';
import {
  assignmentRows, changeDeliveryPersonInPage, countDispatchCommands, deliveryItems, deliveryOrdersResponseWhere,
  deliveryPerson, deliveryUi,
  dispatchApi, dispatchCopy, dispatchedRevision, dispatchUi, expectDeliveryItemResponse, isDeliveryApiRequest,
  isPickupRequest, openDispatchDetail, pickUpInPage, readyOrder, settledGoto, userContext,
} from './dispatchSupport';
import {
  approveInPage, flaggedOrder, guestReviewOrder, historyLine, plainOrder, reviewApi, reviewRows, reviewUi,
  seedReviewProducts, setContentsRevision, syntheticReason,
} from './manualReviewSupport';
import { holdsAny } from './orderHistorySupport';
import { encodedForms } from './profileSupport';
import {
  expectStaffDetailResponse, expectStaleAnswer, orderEventCounts, orderVersion, queueUi, staffDetailResponseWhere,
  staffOrderRoutes, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, injection, watchForInjection } from './storefrontSupport';
import { registerThroughApi, signIn } from './support';
import { apiLogPath } from './testApi';

/**
 * Ticket 40 T6 regression, security and recovery specs (E2E-40-11…15). Each DeliveryPerson is fresh, so its list is
 * asserted exactly; staff queues are global and searched by Tracking Number. No Tracking Number, id, password or
 * recipient is written to a title or message. No bare `page.reload()` or `page.goto()` (e2e plan §4).
 *
 * Written test-first on 2026-12-09. Before the feature each test fails at its first positive control: `readyOrder`'s
 * `ready` command answers 404 (or 403 through CSRF).
 */
const t6 = (...extra: string[]) => ({ tag: ['@t40', '@t40-T6', ...extra] });

test.describe('E2E-40-11 reassigned while the old page is open', () => {
  test('E2E-40-11 a reassigned Order answers the old assignee 404 "no longer assigned" and the new one picks it up',
    t6('@regression'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dispatch reassign');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const d2 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const p = await readyOrder(mSession, await plainOrder(api, k, products), d1);
      const dp = await userContext(browser, d1.user);
      try {
        const delivery = deliveryUi(dp.page);
        await test.step('D1 opens My deliveries with P', async () => {
          await delivery.openFromAccount();
          const listed = await delivery.selectTab('READY_FOR_DELIVERY');
          expect(listed.items.map((item) => item.id), 'exactly P').toEqual([p.orderId]);
        });

        await test.step('M changes the delivery person to D2', async () => {
          await openDispatchDetail(m.page, p);
          const changed = await expectStaffDetailResponse(await changeDeliveryPersonInPage(m.page, d2.user.username),
            storedOrderOf(p.trackingNumber), { id: p.orderId, version: orderVersion(p.trackingNumber) });
          expect(changed.deliveryPerson?.username === d2.user.username, 'assigned to D2').toBe(true);
          expect(changed.status, 'still Ready').toBe('READY_FOR_DELIVERY');
          await expect(dispatchUi(m.page).changedNotice).toBeVisible();
        });

        await test.step('D1 presses Picked up on the stale page: 404, "no longer assigned", the card goes', async () => {
          const answer = await pickUpInPage(dp.page, p.trackingNumber);
          expect(answer.status(), 'not visible to D1').toBe(404);
          await expect(delivery.notAssigned).toBeVisible();
          await expect(delivery.card(p.trackingNumber)).toHaveCount(0);
          await expect(delivery.heading).toBeFocused();
        });

        await test.step('D2 picks P up; History shows the change and one pickup', async () => {
          const item = (await deliveryItems(d2.session, 'READY_FOR_DELIVERY')).find((entry) => entry.id === p.orderId);
          expect(item, 'D2 sees P').toBeDefined();
          await expectDeliveryItemResponse(await dispatchApi(d2.session).pickup(p.orderId, item!.version),
            { id: p.orderId, status: 'OUT_FOR_DELIVERY' });
          const detail = await openDispatchDetail(m.page, p);
          const ui = dispatchUi(m.page);
          await ui.open(ui.history);
          await expect(ui.history).toContainText(dispatchCopy.changedEntry(d2.user.username,
            formatDateTime(detail.assignments[1].at), m.user.username));
          expect(statusEvents(p.trackingNumber).filter((event) => event.toStatus === 'OUT_FOR_DELIVERY')
            .map((event) => event.actor), 'one pickup, by D2').toEqual([d2.user.username]);
          expect(assignmentRows(p.trackingNumber).map((row) => row.deliveryPerson), 'two assignment rows')
            .toEqual([d1.user.username, d2.user.username]);
        });
      } finally {
        await dp.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-40-12 DeliveryPerson demoted with the page open', () => {
  test('E2E-40-12 a demoted assignee is signed out at once; the Order stays Ready with the ineligible warning until reassigned',
    t6('@security', '@cross-08-40', '@cross-03-40'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dispatch demotion');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const d3 = await deliveryPerson(api);
      const owner = await apiSuperAdmin(api);
      const d3Id = (await findUser(owner.session, d3.user.username)).id;
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const p = await readyOrder(mSession, await plainOrder(api, k, products), d3);
      const dp = await userContext(browser, d3.user);
      try {
        const delivery = deliveryUi(dp.page);
        await test.step('D3 opens P; the Super Admin demotes D3 to Customer; D3\'s press goes to sign-in', async () => {
          await delivery.openFromAccount();
          await delivery.selectTab('READY_FOR_DELIVERY');
          await expect(delivery.pickedUp(p.trackingNumber)).toBeVisible();
          await changeRole(owner.session, d3Id, 'CUSTOMER', (await readUserRoles(owner.session, d3Id)).rolesVersion);
          await delivery.pickedUp(p.trackingNumber).click();
          await expect(delivery.dialogHeading).toBeVisible();
          await delivery.dialogPickedUp.click();
          await expect(dp.page, 'the revoked session goes to sign-in').toHaveURL(/\/sign-in(?:\?|$)/);
          expect(statusEvents(p.trackingNumber).map((event) => event.toStatus), 'no pickup')
            .toEqual(['CONFIRMED', 'READY_FOR_DELIVERY']);
        });

        await test.step('signed in again as a Customer, D3 is sent from /delivery to /account', async () => {
          const calls: string[] = [];
          dp.page.on('request', (request) => {
            if (isDeliveryApiRequest(new URL(request.url()), request.method())) calls.push(request.method());
          });
          await signIn(dp.page, d3.user.username, d3.user.password);
          await expect(dp.page).toHaveURL('/account');
          await settledGoto(dp.page, '/delivery');
          await expect(dp.page).toHaveURL('/account');
          expect(calls, 'no delivery request as a Customer').toEqual([]);
        });

        await test.step('M sees P Ready with the ineligible warning, reassigns to D1, and D1 sees P', async () => {
          const detail = await openDispatchDetail(m.page, p);
          expect(detail.status, 'still Ready').toBe('READY_FOR_DELIVERY');
          expect(detail.deliveryPerson, 'D3, no longer eligible').toEqual({ username: d3.user.username, eligible: false });
          const ui = dispatchUi(m.page);
          await expect(ui.statusChip('READY_FOR_DELIVERY')).toBeVisible();
          await expect(ui.ineligible).toBeVisible();
          await expectStaffDetailResponse(await changeDeliveryPersonInPage(m.page, d1.user.username),
            storedOrderOf(p.trackingNumber), { id: p.orderId, version: orderVersion(p.trackingNumber) });
          await expect(ui.ineligible).toHaveCount(0);
          expect((await deliveryItems(d1.session, 'READY_FOR_DELIVERY')).map((item) => item.id), 'D1 sees P')
            .toEqual([p.orderId]);
        });
      } finally {
        await changeRole(owner.session, d3Id, 'DELIVERY_PERSON', (await readUserRoles(owner.session, d3Id)).rolesVersion);
        await dp.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-40-13 double submit, lost answer, competing staff action', () => {
  test('E2E-40-13 one pickup per press, a lost answer resolves state-first, a rejection removes the card, a stale change is 409',
    t6('@recovery', '@cross-37-40'), async ({ browser, actors, api }) => {
      test.setTimeout(480_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dispatch recovery');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const d2 = await deliveryPerson(api);
      const d4 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const other = await apiStaff(api, 'MODERATOR');
      const a = await apiStaff(api, 'ADMIN');
      const p1 = await readyOrder(mSession, await plainOrder(api, k, products), d1);
      const p2 = await readyOrder(mSession, await plainOrder(api, k, products), d1);
      const f2 = await readyOrder(mSession, await flaggedOrder(api, k, products), d1);
      const p3 = await readyOrder(mSession, await plainOrder(api, k, products), d1);
      const dp = await userContext(browser, d1.user);
      const commands = countDispatchCommands(dp.page);
      try {
        const delivery = deliveryUi(dp.page);
        await delivery.openFromAccount();
        await delivery.selectTab('READY_FOR_DELIVERY');

        await test.step('(a) a held pickup disables the control; a double press sends one request', async () => {
          const release = await holdNext(dp.page, isPickupRequest);
          await delivery.pickedUp(p1.trackingNumber).click();
          await expect(delivery.dialogHeading).toBeVisible();
          const sent = dp.page.waitForRequest((request) => isPickupRequest(new URL(request.url()), request.method()));
          const relisted = deliveryOrdersResponseWhere(dp.page);
          await delivery.dialogPickedUp.dblclick();
          await sent;
          await expect(delivery.dialogPickedUp, 'disabled while held').toBeDisabled();
          release();
          await expect(delivery.done).toBeVisible();
          await relisted;
          await expect.poll(() => commands.outcomes('pickup'), 'one pickup request').toBe(1);
          expect(statusEvents(p1.trackingNumber).filter((event) => event.toStatus === 'OUT_FOR_DELIVERY'), 'one status row')
            .toHaveLength(1);
        });

        await test.step('(b) a lost answer: the page reloads and shows Picked up, with no second POST', async () => {
          await delivery.reload();
          await delivery.selectTab('READY_FOR_DELIVERY');
          const answers = await loseFirstResponse(dp.page, isPickupRequest);
          const reloaded = dp.page.waitForResponse((response) => response.status() !== 401
            && new URL(response.url()).pathname === '/api/delivery/orders');
          await delivery.pickedUp(p2.trackingNumber).click();
          await delivery.dialogPickedUp.click();
          await reloaded;
          await expect(delivery.done).toBeVisible();
          expect(answers.map((answer) => answer.status), 'the server answered once').toEqual([200]);
          await expect.poll(() => commands.outcomes('pickup'), 'no second POST').toBe(2);
          const out = await delivery.selectTab('OUT_FOR_DELIVERY');
          expect(out.items.some((item) => item.id === p2.orderId), 'P2 on the way').toBe(true);
          await dp.page.unrouteAll({ behavior: 'ignoreErrors' });
        });

        await test.step('(c) A rejects F2 while D1\'s page is open; after reload F2 is gone and Cancelled', async () => {
          await delivery.reload();
          const ready = await delivery.selectTab('READY_FOR_DELIVERY');
          expect(ready.items.some((item) => item.id === f2.orderId), 'F2 listed before').toBe(true);
          await expectStaffDetailResponse(await reviewApi(a.session).reject(f2.orderId, orderVersion(f2.trackingNumber),
            syntheticReason()), storedOrderOf(f2.trackingNumber),
          { id: f2.orderId, review: 'REJECTED', version: orderVersion(f2.trackingNumber) });
          await delivery.reload();
          const after = await delivery.selectTab('READY_FOR_DELIVERY');
          expect(after.items.some((item) => item.id === f2.orderId), 'F2 gone').toBe(false);
          expect(storedOrderOf(f2.trackingNumber).status, 'F2 Cancelled').toBe('CANCELLED');
        });

        await test.step('(d) M\'s stale page changes the person after another Moderator did: 409, reload, winner shown', async () => {
          await openDispatchDetail(m.page, p3);
          await expectStaffDetailResponse(await dispatchApi(other.session).assignment(p3.orderId, orderVersion(p3.trackingNumber),
            d2.id), storedOrderOf(p3.trackingNumber), { id: p3.orderId, version: orderVersion(p3.trackingNumber) });
          const reread = staffDetailResponseWhere(m.page);
          const answer = await changeDeliveryPersonInPage(m.page, d4.user.username);
          await expectStaleAnswer(answer);
          await reread;
          const ui = dispatchUi(m.page);
          await expect(ui.stale).toBeVisible();
          await expect(ui.assignee(d2.user.username), 'the winner\'s assignee').toBeVisible();
          expect(assignmentRows(p3.trackingNumber).map((row) => row.deliveryPerson), 'M\'s change was not written')
            .toEqual([d1.user.username, d2.user.username]);
        });
      } finally {
        await dp.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-40-14 private data stays private', () => {
  test('E2E-40-14 recipients, contacts, Tracking Numbers and passwords stay out of URLs, titles, storage, console and logs',
    t6('@security'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const logOffset = statSync(apiLogPath).size;
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dispatch privacy');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const [ra, rg] = [syntheticRecipient({ addressLine: `${injection.categoryName} Road 7` }), syntheticRecipient()];
      const a = await readyOrder(mSession, await plainOrder(api, k, products, ra), d1);
      const gPlaced = await guestReviewOrder(playwright, 'plain', products, rg);
      const g = await readyOrder(mSession, gPlaced, d1);
      const dp = await userContext(browser, d1.user);
      const recorded = recordPage(dp.page);
      const staffRecorded = recordPage(m.page);
      const watch = watchForInjection(dp.page);
      const staffWatch = watchForInjection(m.page);
      const titles: string[] = [];
      const stored: string[] = [];
      try {
        let requestId = '';
        await test.step('D1 and M show the markup as text; D1 picks up G', async () => {
          const delivery = deliveryUi(dp.page);
          await delivery.openFromAccount();
          await delivery.selectTab('READY_FOR_DELIVERY');
          await expect(delivery.card(a.trackingNumber)).toContainText(ra.addressLine);
          await expect(delivery.telLink(a.trackingNumber)).toHaveAttribute('href', `tel:${ra.mobile}`);
          const answer = await pickUpInPage(dp.page, g.trackingNumber);
          requestId = answer.headers()['x-request-id'] ?? '';
          await expectDeliveryItemResponse(answer, { id: g.orderId, status: 'OUT_FOR_DELIVERY' });
          titles.push(await dp.page.title());
          stored.push(await storedText(dp.page));
          await openDispatchDetail(m.page, a);
          const ui = dispatchUi(m.page);
          await ui.open(ui.deliveryDetails);
          await expect(ui.deliveryDetails).toContainText(ra.addressLine);
          titles.push(await m.page.title());
          stored.push(await storedText(m.page));
          await watch.assertInert();
          await staffWatch.assertInert();
        });

        const values = [a.trackingNumber, g.trackingNumber, ra.recipientName, ra.mobile, ra.addressLine, rg.recipientName,
          rg.mobile, rg.addressLine, gPlaced.password, k.email].flatMap(encodedForms);
        await test.step('no value in a URL, title, stored text or console line; the mobile only in the tel: link', async () => {
          await recorded.settled();
          await staffRecorded.settled();
          expect(holdsAny([...recorded.urls, ...staffRecorded.urls].join('\n'), values), 'no value in a URL').toBe(false);
          expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
          expect(holdsAny(stored.join('\n'), values), 'no value in storage or cookies').toBe(false);
          expect(holdsAny([...recorded.console, ...staffRecorded.console].join('\n'), values), 'no value in the console')
            .toBe(false);
          const hrefs = await deliveryUi(dp.page).main.locator('a[href]').evaluateAll((links) =>
            links.map((link) => link.getAttribute('href') ?? ''));
          expect(hrefs.filter((href) => href.includes(ra.mobile)), 'the mobile only in its tel: link')
            .toEqual([`tel:${ra.mobile}`]);
        });

        await test.step('every delivery answer is no-store and holds no customer email or account id', async () => {
          const delivery = recorded.calls.filter((call) => call.path.startsWith('/api/delivery/') && call.status === 200);
          expect(delivery.length > 0, 'positive control: delivery answers were recorded').toBe(true);
          expect(holdsAny(delivery.map((call) => call.text).join('\n'), [k.email, k.username]),
            'no customer email or username').toBe(false);
          for (const call of delivery) expect(/"customer/i.test(call.text), 'no customer key').toBe(false);
        });

        await test.step('the API log after the offset holds the pickup status line and none of the values', async () => {
          let slice = '';
          await expect.poll(() => {
            const log = readFileSync(apiLogPath);
            slice = completeLogLines(log.subarray(logOffset).toString('utf8'));
            return hasStatusLog(slice, requestId, 200);
          }, { message: 'the API log has the pickup status line', timeout: 10_000 }).toBe(true);
          expect(holdsAny(slice, values), 'the log holds no Order value or password').toBe(false);
        });
      } finally {
        await dp.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-40-15 an old approval cannot authorize dispatch', () => {
  test('E2E-40-15 after a contents revision the stale pickup is 409; after re-approval the new revision is dispatched',
    t6('@regression', '@cross-37-40'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dispatch revision');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const fa = await readyOrder(mSession, await flaggedOrder(api, k, products), d1, { approve: true });
      const dp = await userContext(browser, d1.user);
      const commands = countDispatchCommands(dp.page);
      try {
        const delivery = deliveryUi(dp.page);
        await test.step('D1 opens My deliveries: FA shows Picked up', async () => {
          await delivery.openFromAccount();
          await delivery.selectTab('READY_FOR_DELIVERY');
          await expect(delivery.pickedUp(fa.trackingNumber)).toBeVisible();
        });

        await test.step('the contents move to revision 2; the stale press gets one 409 and the not-ready card', async () => {
          setContentsRevision(fa.trackingNumber, 2);
          const answer = await pickUpInPage(dp.page, fa.trackingNumber);
          await expectStaleAnswer(answer);
          await expect.poll(() => commands.outcomes('pickup'), 'one pickup request').toBe(1);
          await expect(delivery.changed).toBeVisible();
          await expect(delivery.heading).toBeFocused();
          await expect(delivery.notReady(fa.trackingNumber)).toBeVisible();
          await expect(delivery.pickedUp(fa.trackingNumber)).toHaveCount(0);
          expect(statusEvents(fa.trackingNumber).map((event) => event.toStatus), 'no pickup row')
            .toEqual(['CONFIRMED', 'READY_FOR_DELIVERY']);
          expect(orderEventCounts(fa.trackingNumber).ORDER_OUT_FOR_DELIVERY, 'no pickup notice').toBeUndefined();
          expect(dispatchedRevision(fa.trackingNumber), 'not dispatched').toBeNull();
        });

        await test.step('FA is back in the Review tab with the first Approved kept; M re-approves', async () => {
          const queue = queueUi(m.page);
          await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
          await queue.showRow(fa.trackingNumber, 'REVIEW');
          const detail = await openDispatchDetail(m.page, fa, { review: 'PENDING' });
          const ui = reviewUi(m.page);
          await ui.open(ui.history);
          await expect(ui.history)
            .toContainText(historyLine('APPROVED', formatDateTime(detail.reviews[0].at), m.user.username));
          await expectStaffDetailResponse(await approveInPage(m.page), storedOrderOf(fa.trackingNumber),
            { id: fa.orderId, review: 'APPROVED', version: orderVersion(fa.trackingNumber) });
          expect(reviewRows(fa.trackingNumber).map((row) => row.contentsRevision), 'approvals at revisions 1 and 2')
            .toEqual([1, 2]);
        });

        await test.step('D1 reloads and picks FA up; revision 2 is dispatched', async () => {
          await delivery.reload();
          await delivery.selectTab('READY_FOR_DELIVERY');
          await expectDeliveryItemResponse(await pickUpInPage(dp.page, fa.trackingNumber),
            { id: fa.orderId, status: 'OUT_FOR_DELIVERY' });
          expect(dispatchedRevision(fa.trackingNumber), 'revision 2 dispatched').toBe(2);
          expect(orderEventCounts(fa.trackingNumber).ORDER_OUT_FOR_DELIVERY, 'one pickup notice').toBe(1);
        });
      } finally {
        await dp.context.close();
        await m.context.close();
      }
    });
});
