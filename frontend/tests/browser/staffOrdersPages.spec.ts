import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { formatDateTime, recordPage } from './accountRecoverySupport';
import { apiStaff, ApiSession } from './apiSession';
import { createCategory, expect, getProduct, staffContext, token, updateProduct } from './catalogSupport';
import {
  accountCartApi, loadWithAccountCart, repriceProduct, seedCartProduct, signInWithCart, test,
} from './cartSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placeAccountOrderThroughApi,
  placeGuestOrderThroughApi, placementResponseWhere, ready, secretForms, syntheticRecipient, tablesContaining,
  type Recipient, type StoredOrder,
} from './checkoutSupport';
import {
  awaitDeliveryState, captureDirectoryFiles, notificationRowCounts, notificationStatus, notificationStatusBody,
  parseCapturedMessage,
} from './notificationStatus';
import {
  detailResponseWhere, detailUi, expectDetailResponse, expectHistoryResponse, expectSame, historyUi,
  openOrdersFromAccount, orderHistoryCopy,
} from './orderHistorySupport';
import { word } from './searchSupport';
import {
  acceptedSnapshot, captureNames, confirmInPage, expectQueueQuery, expectQueueResponse, expectStaffDetailResponse,
  expectStaleAnswer, findInQueue, newCaptures, openStaffDetail, orderEventCounts, orderVersion, paymentCellText,
  queueHit, queueQuery, queueUi, signInFor, staffDetailResponseWhere, staffDetailUi, staffOrderRoutes, staffOrdersApi,
  staffOrdersCopy, staffOrdersLink, staffQueuePageSize, statusEvents, storedOrderOf, type QueueFilter,
  type StaffOrderDetail,
} from './staffOrdersSupport';
import { taka } from './storefrontSupport';
import { registerThroughApi, signedInModerator } from './support';
import { apiLogPath, apiUrl, illustrativeDeliveryFee, testNotificationCaptureVariable } from './testApi';

/**
 * Ticket 34 T5 page specs (E2E-34-01, 02, 03, 05): staff Order review and confirmation in the browser against the real
 * jar, PostgreSQL and the built Next server. The staff queue is global (every earlier test's Orders), so each test names
 * its own Orders by Tracking Number, finds them through the API (`findInQueue`) and compares the UI with that page.
 * No Tracking Number, Order id, password or recipient is written to a title or log; assertion messages name the step.
 *
 * Written test-first on 2026-12-08. Before the feature each test fails at its first positive control: `/staff` has no
 * **Orders** link and `/api/staff/orders` answers 404.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t34', '@t34-T5', ...extra] });

/** The four delivery fields of a stored Order, for a boolean comparison with a typed recipient. */
function deliveryOf(stored: StoredOrder): Recipient {
  return { recipientName: stored.recipientName, mobile: stored.mobile, addressLine: stored.addressLine, city: stored.city };
}

/** The audit rows of an Order without their times and request ids, for an exact comparison. */
function transitions(trackingNumber: string) {
  return statusEvents(trackingNumber).map(({ fromStatus, toStatus, orderVersion: version, hasRequestId }) =>
    ({ fromStatus, toStatus, orderVersion: version, hasRequestId }));
}

/** The single audit row's actor is `username` (a boolean check, so the username is never printed). */
function expectAuditActor(trackingNumber: string, username: string, what: string): void {
  const events = statusEvents(trackingNumber);
  expect(events, `${what}: one audit row`).toHaveLength(1);
  expect(events[0].actor === username, `${what}: the audit row names the expected actor`).toBe(true);
}

/** Shows the row of `trackingNumber` under `filter` and checks it is on the page the API reports. */
async function expectRowWhereApiSays(page: Page, session: ApiSession, trackingNumber: string, filter: QueueFilter,
  what: string): Promise<void> {
  const hit = await queueHit(session, trackingNumber, filter);
  const shown = await queueUi(page).showRow(trackingNumber, filter);
  expect(shown.pageIndex, `${what}: the row is on the page findInQueue reports`).toBe(hit.pageIndex);
}

/** The detail's visible state after a confirmation: Confirmed, no Confirm control, the transition in History. */
async function expectConfirmedDetail(page: Page, detail: StaffOrderDetail, actor: string): Promise<void> {
  const ui = staffDetailUi(page);
  await expect(ui.statusChip('CONFIRMED'), 'status Confirmed').toBeVisible();
  await expect(ui.statusChip('PLACED'), 'no Placed chip').toHaveCount(0);
  await expect(ui.confirm, 'no Confirm control once confirmed').toHaveCount(0);
  await ui.open(ui.history);
  await expect(ui.history).toContainText(staffOrdersCopy.placedEntry(formatDateTime(detail.placedAt)));
  await expect(ui.history).toContainText(staffOrdersCopy.confirmedEntry(formatDateTime(detail.history[1].at), actor));
}

test.describe('E2E-34-01 a Moderator confirms a checkout Order', () => {
  test('E2E-34-01 a Moderator confirms a checkout Order; it persists and the Customer sees it Confirmed',
    t5('@cross-25-34', '@cross-33-34'), async ({ page, browser, actors, api }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Review ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} review`, '21.00');
      const k = await registerThroughApi(api);
      await accountCartApi(api, k).seed([{ productId: p.id, quantity: 2 }]);
      const recipient = syntheticRecipient();
      const ui = checkoutUi(page);
      const kRecorded = recordPage(page);
      const kTexts: string[] = [];

      let trackingNumber = '';
      await test.step('step 1: K checks out P × 2 with a typed recipient', async () => {
        await signInWithCart(page, k);
        await loadWithAccountCart(page, () => page.goto(checkoutPath));
        await ready(ui, { account: true, items: '42.00' });
        await fillRecipient(ui, recipient);
        const answered = placementResponseWhere(page);
        await ui.placeOrder.click();
        trackingNumber = (await expectPlacementResponse(await answered, { status: 201, guest: false })).order.trackingNumber;
        await expect(ui.placedHeading).toBeVisible();
      });
      const orderId = orderIdOf(trackingNumber);
      const placed = storedOrderOf(trackingNumber);
      expectSame(deliveryOf(placed), recipient, 'the typed recipient was stored');
      const accepted = acceptedSnapshot([trackingNumber]);

      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      try {
        const queue = queueUi(m.page);
        const detail = staffDetailUi(m.page);
        let opened!: StaffOrderDetail;

        await test.step('step 2: M follows Orders from /staff (Placed), shows A\'s row and opens it', async () => {
          await queue.load(() => staffOrdersLink(m.page).click());
          await expect(m.page).toHaveURL(staffOrderRoutes.queuePage);
          await expect(queue.heading).toBeVisible();
          await expect(queue.tab('PLACED'), 'Placed is the default tab').toHaveAttribute('aria-pressed', 'true');
          await expectRowWhereApiSays(m.page, mSession, trackingNumber, 'PLACED', 'A under Placed');
          await expect(queue.row(trackingNumber), 'the placement time in Asia/Dhaka')
            .toContainText(formatDateTime((await queueHit(mSession, trackingNumber, 'PLACED')).item.placedAt));
          await expect(queue.typeCell(trackingNumber)).toHaveText(staffOrdersCopy.type.ACCOUNT);
          await expect(queue.statusCell(trackingNumber)).toHaveText(staffOrdersCopy.status.PLACED);
          await expect(queue.reviewCell(trackingNumber)).toHaveText(staffOrdersCopy.review.NOT_REQUIRED);
          await expect(queue.paymentCell(trackingNumber)).toHaveText(paymentCellText);
          await expect(queue.totalCell(trackingNumber)).toContainText(taka(placed.originalTotal));

          const answered = staffDetailResponseWhere(m.page);
          await queue.rowLink(trackingNumber).click();
          await expect(m.page).toHaveURL(staffOrderRoutes.detailPage(orderId));
          opened = await expectStaffDetailResponse(await answered, placed, { id: orderId });
          expect(opened.status, 'the API detail is Placed').toBe('PLACED');
          expect(opened.version, 'version 0 before any transition').toBe(0);
          await expect(detail.trackingHeading(trackingNumber)).toBeVisible();
          await expect(detail.statusChip('PLACED')).toBeVisible();
          for (const line of placed.lines) {
            const row = detail.line(line.name);
            await expect(row, 'the stored line').toBeVisible();
            for (const value of [line.saleUnit, String(line.quantity), taka(line.unitPrice), taka(line.lineTotal)]) {
              await expect(row).toContainText(value);
            }
          }
          await expect(detail.main, 'Delivery is the illustrative fee').toContainText(taka(illustrativeDeliveryFee));
          await expect(detail.main, 'the stored Total').toContainText(taka(placed.originalTotal));
          await detail.open(detail.deliveryDetails);
          for (const value of Object.values(recipient)) await expect(detail.deliveryDetails).toContainText(value);
          await detail.open(detail.history);
          await expect(detail.history).toContainText(staffOrdersCopy.placedEntry(formatDateTime(opened.placedAt)));
          await expect(detail.confirm, 'a Placed Order offers Confirm order').toBeVisible();
        });

        let confirmed!: StaffOrderDetail;
        await test.step('step 3: M confirms in the dialog; the page shows Confirmed without a reload', async () => {
          const answer = await confirmInPage(m.page);
          confirmed = await expectStaffDetailResponse(answer, storedOrderOf(trackingNumber),
            { id: orderId, placedAt: opened.placedAt });
          expect(confirmed.status, 'the confirm answers the Confirmed detail').toBe('CONFIRMED');
          expect(confirmed.version, 'one transition').toBe(1);
          expect(confirmed.history[1].actor === m.user.username, 'the transition names M').toBe(true);
          await expect(detail.dialog, 'the dialog closes').toBeHidden();
          await expect(detail.success, '"Order confirmed." is announced').toBeVisible();
          await expectConfirmedDetail(m.page, confirmed, m.user.username);
        });

        await test.step('step 4: the reload, the queue tabs and the API show A Confirmed', async () => {
          const reread = staffDetailResponseWhere(m.page);
          await m.page.reload();
          const reloaded = await expectStaffDetailResponse(await reread, storedOrderOf(trackingNumber), { id: orderId });
          expectSame(reloaded, confirmed, 'the reloaded detail equals the confirm answer');
          await expectConfirmedDetail(m.page, reloaded, m.user.username);
          const apiView = await expectStaffDetailResponse(await staffOrdersApi(mSession).detail(orderId),
            storedOrderOf(trackingNumber), { id: orderId });
          expect(apiView.status, 'the API detail is Confirmed').toBe('CONFIRMED');

          await queue.load(() => detail.ordersLink.click());
          await expect(m.page).toHaveURL(staffOrderRoutes.queuePage);
          expect(await findInQueue(mSession, trackingNumber, 'PLACED'), 'A has left Placed').toBeNull();
          await expectRowWhereApiSays(m.page, mSession, trackingNumber, 'CONFIRMED', 'A under Confirmed');
          await expect(queue.statusCell(trackingNumber)).toHaveText(staffOrdersCopy.status.CONFIRMED);
          await queue.selectTab('PLACED');
          await queue.selectTab('CONFIRMED');
        });

        await test.step('database: one PLACED → CONFIRMED row by M, one confirmation intent, accepted values kept', async () => {
          expect(storedOrderOf(trackingNumber).status, 'stored status').toBe('CONFIRMED');
          expect(transitions(trackingNumber), 'one audit row').toEqual([
            { fromStatus: 'PLACED', toStatus: 'CONFIRMED', orderVersion: 1, hasRequestId: true },
          ]);
          expectAuditActor(trackingNumber, m.user.username, 'A');
          expect(orderVersion(trackingNumber), 'the version advanced once').toBe(1);
          expect(orderEventCounts(trackingNumber), 'K has an email: placement and confirmation')
            .toEqual({ ORDER_PLACED: 1, ORDER_CONFIRMED: 1 });
          expectSame(acceptedSnapshot([trackingNumber]), accepted, 'the accepted Order, payment included, is unchanged');
        });
      } finally {
        await mSession.dispose();
        await m.context.close();
      }

      await test.step('step 5: K sees A Confirmed in My orders and its details, with no staff identity', async () => {
        const history = historyUi(page);
        const details = detailUi(page);
        const listed = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
        const item = listed.items.find((entry) => entry.trackingNumber === trackingNumber);
        expect(item?.status, 'the history lists A Confirmed').toBe('CONFIRMED');
        await expect(history.row(trackingNumber)).toContainText(orderHistoryCopy.statusConfirmed);
        kTexts.push(await page.locator('body').innerText());
        const opened = detailResponseWhere(page);
        await history.rowLink(trackingNumber).click();
        await expectDetailResponse(await opened, storedOrderOf(trackingNumber), { id: orderId, placedAt: item!.placedAt });
        await expect(details.chip.filter({ hasText: orderHistoryCopy.statusConfirmed })).toBeVisible();
        kTexts.push(await page.locator('body').innerText());
        await kRecorded.settled();
        const recorded = [...kRecorded.calls.map((call) => call.text), ...kRecorded.urls, ...kRecorded.console, ...kTexts];
        expect(recorded.some((text) => text.includes(m.user.username)), 'K\'s page never holds M\'s username').toBe(false);
      });
    });
});

test.describe('E2E-34-02 two staff confirm the same Order', () => {
  test('E2E-34-02 I1: two staff confirm the same Order; one transition, one audit row, one notification',
    t5('@cross-08-34', '@cross-26-34'), async ({ page, browser, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Race ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} race`, '27.00');
      const lines = [{ productId: p.id, quantity: 1 }];
      const guest = await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient());
      const g = guest.trackingNumber;
      const k = await registerThroughApi(api);
      const h = (await placeAccountOrderThroughApi(api, k, lines, syntheticRecipient())).order.trackingNumber;
      const [gId, hId] = [orderIdOf(g), orderIdOf(h)];
      const accepted = { g: acceptedSnapshot([g]), h: acceptedSnapshot([h]) };
      const mod = await apiStaff(api, 'MODERATOR');
      const adm = await apiStaff(api, 'ADMIN');
      const signInMod = signInFor(mod.user);
      const directory = process.env[testNotificationCaptureVariable];
      expect(directory, 'the run capture directory from the test API setup').toBeTruthy();

      await test.step('given: every ORDER_PLACED delivery of G and H is SENT; then the capture baseline', async () => {
        await awaitDeliveryState(signInMod, g, 'SMS', 'SENT', 30_000, apiUrl, 'ORDER_PLACED');
        await awaitDeliveryState(signInMod, h, 'SMS', 'SENT', 30_000, apiUrl, 'ORDER_PLACED');
        await awaitDeliveryState(signInMod, h, 'EMAIL', 'SENT', 30_000, apiUrl, 'ORDER_PLACED');
      });
      const baseline = captureNames(directory!);

      await signedInModerator(page);
      const x = await staffContext(browser, 'admin');
      try {
        await test.step('step 1: the Admin confirms G in the page; the Moderator\'s stale confirm is refused and reloads', async () => {
          const placed = storedOrderOf(g);
          const seenByM = await openStaffDetail(page, gId, placed);
          const seenByX = await openStaffDetail(x.page, gId, placed);
          expect(seenByM.version === 0 && seenByX.version === 0, 'both pages hold version 0').toBe(true);
          await expect(staffDetailUi(page).confirm).toBeVisible();

          const won = await expectStaffDetailResponse(await confirmInPage(x.page), storedOrderOf(g), { id: gId });
          expect(won.status, 'the Admin confirmed G').toBe('CONFIRMED');
          await expect(staffDetailUi(x.page).success).toBeVisible();
          await expectConfirmedDetail(x.page, won, x.user.username);

          const ui = staffDetailUi(page);
          const reloaded = staffDetailResponseWhere(page);
          await expectStaleAnswer(await confirmInPage(page));
          const shown = await expectStaffDetailResponse(await reloaded, storedOrderOf(g), { id: gId });
          expect(shown.history[1].actor === x.user.username, 'the reload shows the Admin\'s confirmation').toBe(true);
          await expect(ui.dialog, 'the dialog closes').toBeHidden();
          await expect(ui.stale, 'the neutral stale alert').toBeVisible();
          await expect(ui.success, 'no success message').toHaveCount(0);
          await expectConfirmedDetail(page, shown, x.user.username);
        });

        let winner = '';
        await test.step('step 2: an Admin and a Moderator session confirm H with the same version at once', async () => {
          const [byAdmin, byModerator] = await Promise.all([
            staffOrdersApi(adm.session).detail(hId), staffOrdersApi(mod.session).detail(hId),
          ]);
          const placed = storedOrderOf(h);
          const versions = [(await expectStaffDetailResponse(byAdmin, placed, { id: hId })).version,
            (await expectStaffDetailResponse(byModerator, placed, { id: hId })).version];
          expect(versions, 'both read version 0').toEqual([0, 0]);
          const answers = await Promise.all([
            staffOrdersApi(adm.session).confirm(hId, 0), staffOrdersApi(mod.session).confirm(hId, 0),
          ]);
          expect(answers.map((answer) => answer.status()).sort(), 'one 200 and one 409').toEqual([200, 409]);
          const index = answers.findIndex((answer) => answer.status() === 200);
          winner = index === 0 ? adm.user.username : mod.user.username;
          const body = await expectStaffDetailResponse(answers[index], storedOrderOf(h), { id: hId });
          expect(body.history[1].actor === winner, 'the 200 names its own caller').toBe(true);
          await expectStaleAnswer(answers[1 - index]);
        });

        await test.step('G and H: one transition, one audit row each; accepted values kept', async () => {
          for (const [trackingNumber, actor, what] of [[g, x.user.username, 'G'], [h, winner, 'H']] as const) {
            expect(storedOrderOf(trackingNumber).status, `${what} is Confirmed`).toBe('CONFIRMED');
            expect(orderVersion(trackingNumber), `${what} advanced once`).toBe(1);
            expect(transitions(trackingNumber), `${what} has one audit row`).toEqual([
              { fromStatus: 'PLACED', toStatus: 'CONFIRMED', orderVersion: 1, hasRequestId: true },
            ]);
            expectAuditActor(trackingNumber, actor, what);
          }
          expectSame(acceptedSnapshot([g]), accepted.g, 'G\'s accepted values are unchanged');
          expectSame(acceptedSnapshot([h]), accepted.h, 'H\'s accepted values are unchanged');
          expect(orderEventCounts(g), 'a guest confirm writes no event').toEqual({ ORDER_PLACED: 1 });
          expect(orderEventCounts(h), 'H: one placement and one confirmation event')
            .toEqual({ ORDER_PLACED: 1, ORDER_CONFIRMED: 1 });
        });

        await test.step('step 3: H\'s confirmation email is sent once; G gets nothing; no password anywhere', async () => {
          const email = await awaitDeliveryState(signInMod, h, 'EMAIL', 'SENT', 30_000, apiUrl, 'ORDER_CONFIRMED');
          expect(email, 'one attempt').toMatchObject({ state: 'SENT', attempts: 1 });
          const hStatus = notificationStatusBody((await notificationStatus(await signInMod(), h)).body);
          const confirmation = hStatus.events.filter((event) => event.type === 'ORDER_CONFIRMED');
          expect(confirmation, 'one ORDER_CONFIRMED event').toHaveLength(1);
          expect(confirmation[0].deliveries.map((delivery) => delivery.channel), 'email only, no SMS').toEqual(['EMAIL']);
          expect(notificationRowCounts(h), 'H: two events, three deliveries').toEqual({ outbox: 2, deliveries: 3 });
          const gStatus = notificationStatusBody((await notificationStatus(await signInMod(), g)).body);
          expect(gStatus.events.map((event) => event.type), 'G lists its placement only').toEqual(['ORDER_PLACED']);

          const added = newCaptures(directory!, baseline);
          const subject = staffOrdersCopy.confirmationSubject(h);
          const confirmations = added.map(parseCapturedMessage).filter((message) => message.subject === subject);
          expect(confirmations, 'exactly one new capture is H\'s confirmation').toHaveLength(1);
          expect(confirmations[0].channel).toBe('EMAIL');
          expect(confirmations[0].recipient === k.email, 'it goes to K\'s email').toBe(true);
          expect(added.some((file) => file.text.includes(g)), 'no new capture holds G\'s Tracking Number').toBe(false);

          const forms = secretForms(guest.password);
          for (const [index, file] of captureDirectoryFiles(directory!).entries()) {
            expect(forms.some((form) => file.text.includes(form)), `capture file ${index} holds no password form`).toBe(false);
          }
          expect(tablesContaining(forms), 'tables holding a password form').toEqual([]);
          expect(tablesContaining([g]), 'positive control').toContain('orders');
          const log = readFileSync(apiLogPath, 'utf8');
          expect(forms.some((form) => log.includes(form)), 'the API log holds no password form').toBe(false);
        });
      } finally {
        await x.context.close();
        await mod.session.dispose();
        await adm.session.dispose();
      }
    });
});

test.describe('E2E-34-03 queue pages and status filters', () => {
  test('E2E-34-03 the queue pages Placed oldest first and filters Confirmed and All; tab and page are component state',
    t5('@cross-25-34'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Queue ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} queue`, '19.00');
      const lines = [{ productId: p.id, quantity: 1 }];
      const mod = await apiStaff(api, 'MODERATOR');
      const mApi = staffOrdersApi(mod.session);
      try {
        const first = await expectQueueResponse(await mApi.queue(queueQuery('PLACED', 0)), { page: 0, status: 'PLACED' });
        // o2 (still placed) and the top-ups make Placed hold more than one page; o1 is confirmed and leaves it.
        const topUps = Math.max(0, staffQueuePageSize - first.totalItems);
        for (let index = 0; index < topUps; index += 1) await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient());
        test.info().annotations.push({ type: 'top-up', description: `${topUps} guest Orders added to Placed` });
        const o1 = (await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient())).trackingNumber;
        const o2 = (await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient())).trackingNumber;
        await expectStaffDetailResponse(await mApi.confirm(orderIdOf(o1), 0), storedOrderOf(o1), { id: orderIdOf(o1) });

        const queries: string[] = [];
        page.on('request', (request) => {
          const url = new URL(request.url());
          if (request.method() === 'GET' && url.origin === apiUrl && url.pathname === staffOrderRoutes.queue) {
            queries.push(url.search);
          }
        });
        const pageUrls: string[] = [];
        page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) pageUrls.push(frame.url()); });
        const queue = queueUi(page);
        const focused = (control: typeof queue.next) => control.evaluate((element) => element === document.activeElement);
        const pagerFocused = async () => await focused(queue.previous) || await focused(queue.next);

        await signedInModerator(page);
        let total = 0;
        let pageOne: string[] = [];
        await test.step('Placed page 1, Next and Previous match the API pages with no overlap', async () => {
          const shown = await queue.load(() => staffOrdersLink(page).click());
          expect(shown.page, 'page 0').toBe(0);
          total = shown.totalItems;
          expect(total, 'Placed holds more than one page').toBeGreaterThan(staffQueuePageSize);
          pageOne = shown.items.map((item) => item.trackingNumber);
          await expect(queue.range).toHaveText(staffOrdersCopy.showing(1, staffQueuePageSize, total));
          await expect(queue.previous, 'Previous is disabled on page 1').toBeDisabled();
          await expect(queue.next).toBeEnabled();
          await expect(queue.rows.locator(':scope > :nth-child(3)'), 'every Placed row reads Placed')
            .toHaveText(pageOne.map(() => staffOrdersCopy.status.PLACED));

          const second = await queue.nextPage();
          expect(second.page, 'page 1').toBe(1);
          const pageTwo = second.items.map((item) => item.trackingNumber);
          expect(pageTwo.filter((value) => pageOne.includes(value)), 'no overlap between pages').toEqual([]);
          await expect(queue.range).toHaveText(staffOrdersCopy.showing(staffQueuePageSize + 1,
            Math.min(2 * staffQueuePageSize, total), total));
          await expect.poll(pagerFocused, 'focus stays on the pager').toBe(true);
          await expect(queue.rows.locator(':scope > :nth-child(3)'))
            .toHaveText(pageTwo.map(() => staffOrdersCopy.status.PLACED));

          const back = await queue.previousPage();
          expect(back.items.map((item) => item.trackingNumber), 'Previous shows page 1 again').toEqual(pageOne);
          await expect.poll(pagerFocused, 'focus stays on the pager').toBe(true);
        });

        await test.step('the still-placed o2 is on the last Placed page; o1 is not under Placed', async () => {
          expect(await findInQueue(mod.session, o1, 'PLACED'), 'the confirmed o1 has left Placed').toBeNull();
          const hit = await queueHit(mod.session, o2, 'PLACED');
          const shown = await queue.showRow(o2, 'PLACED');
          expect(shown.pageIndex, 'o2 is on the page findInQueue reports').toBe(hit.pageIndex);
          expect(shown.pageIndex, 'oldest first: o2 is on the last page')
            .toBe(Math.ceil(hit.page.totalItems / staffQueuePageSize) - 1);
          await expect(queue.next, 'Next is disabled on the last page').toBeDisabled();
          await expect(queue.statusCell(o2)).toHaveText(staffOrdersCopy.status.PLACED);
        });

        await test.step('Confirmed and All list o1 (and All o2) where the API says', async () => {
          await queue.selectTab('CONFIRMED');
          await expect(queue.range).toBeVisible();
          await expectRowWhereApiSays(page, mod.session, o1, 'CONFIRMED', 'o1 under Confirmed');
          await expect(queue.statusCell(o1)).toHaveText(staffOrdersCopy.status.CONFIRMED);
          await queue.selectTab('ALL');
          await expectRowWhereApiSays(page, mod.session, o1, 'ALL', 'o1 under All');
          await expectRowWhereApiSays(page, mod.session, o2, 'ALL', 'o2 under All');
          await expect(queue.statusCell(o2)).toHaveText(staffOrdersCopy.status.PLACED);
        });

        await test.step('a reload is back on Placed page 1; queries and page URLs stay bounded', async () => {
          const reloaded = await queue.reload();
          expect(reloaded.page, 'page 0 after the reload').toBe(0);
          expect(reloaded.items.every((item) => item.status === 'PLACED'), 'Placed after the reload').toBe(true);
          await expect(queue.tab('PLACED')).toHaveAttribute('aria-pressed', 'true');
          expect(expectQueueQuery(queries.at(-1) ?? ''), 'the reload asked for Placed page 0')
            .toEqual({ status: 'PLACED', page: 0 });
          const asked = queries.map((search) => expectQueueQuery(search));
          expect(asked.some((query) => query.status === 'CONFIRMED'), 'a Confirmed request').toBe(true);
          expect(asked.some((query) => query.status === 'ALL'), 'an All request (no status key)').toBe(true);
          expect(pageUrls.length, 'page URLs recorded').toBeGreaterThan(0);
          for (const [index, url] of pageUrls.entries()) {
            expect(new URL(url).search, `page URL ${index} holds no query`).toBe('');
          }
        });
      } finally {
        await mod.session.dispose();
      }
    });
});

test.describe('E2E-34-05 status, review and payment stay separate', () => {
  test('E2E-34-05 status, review and payment stay separate; confirmed snapshots keep accepted catalog values',
    t5('@cross-14-34', '@cross-25-34'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Separate ${token()}`);
      const f = await seedCartProduct(admin, category.id, `${word()} flagged`, '30.00', null, { requireValidation: true });
      const p = await seedCartProduct(admin, category.id, `${word()} plain`, '12.00');
      const k = await registerThroughApi(api);
      const a1 = (await placeAccountOrderThroughApi(api, k, [{ productId: f.id, quantity: 1 }, { productId: p.id, quantity: 1 }],
        syntheticRecipient())).order.trackingNumber;
      const g1 = (await placeGuestOrderThroughApi(playwright, [{ productId: p.id, quantity: 1 }], syntheticRecipient()))
        .trackingNumber;
      const [a1Id, g1Id] = [orderIdOf(a1), orderIdOf(g1)];
      const accepted = acceptedSnapshot([a1, g1]);
      const m = await signedInModerator(page);
      const mSession = await ApiSession.signIn(m);
      const queue = queueUi(page);
      const detail = staffDetailUi(page);
      // Ticket 37 added Approve and Reject order to a pending review (E2E-37-01 owns them); Ticket 40 added Mark ready for
      // delivery on a Confirmed Order and Change delivery person on a Ready one (E2E-40-01/04 own them); later tickets'
      // controls stay absent.
      const laterControls = detail.main
        .getByRole('button', { name: /dispatch|ready|deliver|assign|cancel|revis|collect/i })
        // Delivered since: Ticket 40's dispatch controls and Ticket 38's support Cancel order.
        .filter({ hasNotText: /^\s*(Mark ready for delivery|Change delivery person|Cancel order)\s*$/ })
        .or(detail.main.getByRole('link', { name: /dispatch|ready|deliver|assign|cancel|revis|approve|collect/i }));
      try {
        await test.step('queue rows: A1 reads Review pending beside Placed; G1 reads Not needed', async () => {
          await queue.open();
          await expectRowWhereApiSays(page, mSession, a1, 'PLACED', 'A1 under Placed');
          await expect(queue.statusCell(a1)).toHaveText(staffOrdersCopy.status.PLACED);
          await expect(queue.reviewCell(a1)).toHaveText(staffOrdersCopy.review.PENDING);
          await expect(queue.typeCell(a1)).toHaveText(staffOrdersCopy.type.ACCOUNT);
          await expectRowWhereApiSays(page, mSession, g1, 'PLACED', 'G1 under Placed');
          await expect(queue.reviewCell(g1)).toHaveText(staffOrdersCopy.review.NOT_REQUIRED);
          await expect(queue.typeCell(g1)).toHaveText(staffOrdersCopy.type.GUEST);
          expect((await queueHit(mSession, a1, 'PLACED')).item.review, 'the API: A1 PENDING').toBe('PENDING');
          expect((await queueHit(mSession, g1, 'PLACED')).item.review, 'the API: G1 NOT_REQUIRED').toBe('NOT_REQUIRED');
        });

        await test.step('details: review chip and flag on F only; COD not collected; no later-ticket control', async () => {
          const a1Detail = await openStaffDetail(page, a1Id, storedOrderOf(a1));
          expect([a1Detail.status, a1Detail.review], 'A1: Placed, review pending').toEqual(['PLACED', 'PENDING']);
          expect(a1Detail.payment, 'A1: COD not collected').toEqual({ method: 'COD', state: 'NOT_COLLECTED' });
          await expect(detail.reviewPendingChip).toBeVisible();
          await expect(detail.line(f.name)).toContainText(staffOrdersCopy.requiresReview);
          await expect(detail.line(p.name)).not.toContainText(staffOrdersCopy.requiresReview);
          await detail.open(detail.payment);
          await expect(detail.payment).toContainText(staffOrdersCopy.paymentState);
          await expect(laterControls, 'no dispatch, assignment, cancellation or revision control').toHaveCount(0);

          const g1Detail = await openStaffDetail(page, g1Id, storedOrderOf(g1));
          expect([g1Detail.status, g1Detail.review], 'G1: Placed, no review').toEqual(['PLACED', 'NOT_REQUIRED']);
          await expect(detail.trackingHeading(g1)).toBeVisible();
          await expect(detail.reviewPendingChip).toHaveCount(0);
          await expect(detail.guestChip).toBeVisible();
          await expect(detail.requiresReview).toHaveCount(0);
          await detail.open(detail.payment);
          await expect(detail.payment).toContainText(staffOrdersCopy.paymentState);
        });

        await test.step('M confirms both; review stays pending on A1 and payment stays uncollected', async () => {
          for (const [orderId, trackingNumber] of [[a1Id, a1], [g1Id, g1]]) {
            await openStaffDetail(page, orderId, storedOrderOf(trackingNumber));
            const body = await expectStaffDetailResponse(await confirmInPage(page), storedOrderOf(trackingNumber),
              { id: orderId });
            expect(body.status, 'Confirmed').toBe('CONFIRMED');
            expect(body.payment, 'still COD not collected').toEqual({ method: 'COD', state: 'NOT_COLLECTED' });
            await expect(detail.success).toBeVisible();
            await expect(detail.statusChip('CONFIRMED')).toBeVisible();
            await detail.open(detail.payment);
            await expect(detail.payment).toContainText(staffOrdersCopy.paymentState);
            await expect(laterControls).toHaveCount(0);
          }
          const a1Api = await expectStaffDetailResponse(await staffOrdersApi(mSession).detail(a1Id), storedOrderOf(a1),
            { id: a1Id });
          expect([a1Api.status, a1Api.review], 'A1: Confirmed and still review pending').toEqual(['CONFIRMED', 'PENDING']);
        });

        await test.step('after a catalog rename and reprice, A1 keeps F\'s accepted name and price', async () => {
          const renamed = `Renamed ${word()} ${token()}`;
          await updateProduct(admin, await getProduct(admin, f.id), { name: renamed });
          await repriceProduct(admin, f.id, '99.00');
          const stored = storedOrderOf(a1);
          const reopened = await openStaffDetail(page, a1Id, stored);
          const line = reopened.lines.find((entry) => entry.requiresReview);
          expect(line?.unitPrice, 'F\'s accepted unit price').toBe('30.00');
          await expect(detail.line(f.name)).toContainText(taka('30.00'));
          await expect(detail.main).not.toContainText(renamed);
          await expect(detail.statusChip('CONFIRMED')).toBeVisible();
          await expect(detail.reviewPendingChip).toBeVisible();
          await queue.load(() => detail.ordersLink.click());
          await expectRowWhereApiSays(page, mSession, a1, 'CONFIRMED', 'A1 under Confirmed');
          await expect(queue.statusCell(a1)).toHaveText(staffOrdersCopy.status.CONFIRMED);
          await expect(queue.reviewCell(a1)).toHaveText(staffOrdersCopy.review.PENDING);
          expectSame(acceptedSnapshot([a1, g1]), accepted, 'A1 and G1 keep their accepted values');
        });
      } finally {
        await mSession.dispose();
      }
    });
});
