import { readFileSync, statSync } from 'node:fs';
import type { Browser, Locator, Page, Request } from '@playwright/test';
import { formatDateTime, holdNext, loseFirstResponse, recordPage, storedText } from './accountRecoverySupport';
import { AddressApi, syntheticAddress } from './addressSupport';
import { profileDetailFields } from './adminProfileSupport';
import { apiStaff, apiSuperAdmin, ApiSession, changeRole, findUser, readUserRoles } from './apiSession';
import { createCategory, expect, staffContext, tabTo, token } from './catalogSupport';
import {
  accountCartApi, expectTargets, horizontalOverflow, loadWithAccountCart, seedCartProduct, signInWithCart, test,
} from './cartSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placeAccountOrderThroughApi,
  placeGuestOrderThroughApi, placementResponseWhere, ready, recipientOf, secretForms, syntheticRecipient,
  tablesContaining, type Recipient, type StoredOrder,
} from './checkoutSupport';
import {
  awaitDeliveryState, captureDirectoryFiles, notificationRowCounts, notificationStatus, notificationStatusBody,
  parseCapturedMessage,
} from './notificationStatus';
import { customerMessagesPath } from './notificationFailuresSupport';
import {
  detailResponseWhere, detailUi, expectDetailResponse, expectHistoryResponse, expectSame, historyUi, holdsAny,
  openOrdersFromAccount, orderHistoryCopy,
} from './orderHistorySupport';
import {
  accentColour, encodedForms, ProfileApi, storedProfile, syntheticFullName, urlScanText,
} from './profileSupport';
import { word } from './searchSupport';
import {
  acceptedSnapshot, captureNames, confirmInPage, confirmResponseWhere, expectQueueResponse,
  expectStaffDetailResponse, expectStaffError, expectStaleAnswer, findInQueue, isConfirmRequest, isQueueRequest,
  isStaffDetailRequest, newCaptures, openStaffDetail, orderEventCounts, orderVersion, paymentCellText, queueHit,
  queueQuery, queueResponseWhere, queueUi, signInFor, staffDetailResponseWhere, staffDetailUi, staffOrderRoutes,
  staffOrdersApi, staffOrdersCopy, staffOrdersLink, staffQueuePageSize, statusEvents, storedOrderOf,
  type QueueFilter, type StaffOrderDetail,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, taka } from './storefrontSupport';
import { registerThroughApi, signIn, signInStaff, signedInModerator } from './support';
import {
  apiLogPath, apiUrl, frontendUrl, grantRole, illustrativeDeliveryFee, testNotificationCaptureVariable,
} from './testApi';

/**
 * Staff Order review and confirmation (`/staff/orders`) against the real API. The queue is global (every earlier spec's
 * Orders), so each case finds its own Orders by Tracking Number and never asserts a total or a first row. No Tracking
 * Number, Order id, password or recipient is written to a title, log or assertion message.
 */
const expiredStatus = 'Your session has expired. Please sign in again.';
const adminDenied = 'Only Admins can manage users.';
const discountsDenied = 'You don’t have permission to do that.';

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

/** Shows the row of `trackingNumber` under `filter`, checks it is on the page the API reports and returns that page. */
async function expectRowWhereApiSays(page: Page, session: ApiSession, trackingNumber: string, filter: QueueFilter,
  what: string): Promise<number> {
  const hit = await queueHit(session, trackingNumber, filter);
  const shown = await queueUi(page).showRow(trackingNumber, filter);
  expect(shown.pageIndex, `${what}: the row is on the page findInQueue reports`).toBe(hit.pageIndex);
  return shown.pageIndex;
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

function isConfirm(request: Request): boolean {
  return isConfirmRequest(new URL(request.url()), request.method());
}

/**
 * Counts the page's confirm requests: every request sent (`sent`), and the outcomes that are not a `401` the session
 * client resends after a refresh (`outcomes`: a non-`401` answer or a network failure), by Order path.
 */
function countConfirms(page: Page) {
  const sent: string[] = [];
  const outcomes: string[] = [];
  page.on('request', (request) => { if (isConfirm(request)) sent.push(new URL(request.url()).pathname); });
  page.on('requestfailed', (request) => { if (isConfirm(request)) outcomes.push(new URL(request.url()).pathname); });
  page.on('requestfinished', (request) => {
    if (!isConfirm(request)) return;
    void request.response().then((response) => {
      if (response?.status() !== 401) outcomes.push(new URL(request.url()).pathname);
    });
  });
  return {
    sent: (orderId: string) => sent.filter((path) => path === staffOrderRoutes.confirm(orderId)).length,
    outcomes: (orderId: string) => outcomes.filter((path) => path === staffOrderRoutes.confirm(orderId)).length,
  };
}

/** A Customer or DeliveryPerson in a fresh context: signed in, then sent away from both staff Order pages. */
async function expectTurnedAway(browser: Browser, user: { username: string; password: string }, orderId: string,
  what: string): Promise<void> {
  const context = await browser.newContext({ baseURL: frontendUrl });
  try {
    const page = await context.newPage();
    const staffCalls: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith(staffOrderRoutes.queue)) staffCalls.push(request.method());
    });
    await signIn(page, user.username, user.password);
    await expect(page, `${what}: signed in`).not.toHaveURL(/\/sign-in(?:\?|$)/);
    for (const path of [staffOrderRoutes.queuePage, staffOrderRoutes.detailPage(orderId)]) {
      await page.goto(path);
      await expect(page, `${what}: sent to the account page`).toHaveURL('/account');
    }
    await expect(staffOrdersLink(page), `${what}: no Orders link`).toHaveCount(0);
    expect(staffCalls, `${what}: no staff Order request`).toEqual([]);
  } finally {
    await context.close();
  }
}

test('E2E-34-01 a Customer checks out and a Moderator finds, opens and confirms the Order once', {
  tag: ['@t34', '@t34-T5', '@t34-T7', '@smoke', '@cross-25-34', '@cross-33-34'],
}, async ({ page, browser, actors, api }) => {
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
    let shownOn = 0;

    await test.step('step 2: M follows Orders from /staff (Placed), shows A\'s row and opens it', async () => {
      await queue.load(() => staffOrdersLink(m.page).click());
      await expect(m.page).toHaveURL(staffOrderRoutes.queuePage);
      await expect(queue.heading).toBeVisible();
      await expect(queue.tab('PLACED'), 'Placed is the default tab').toHaveAttribute('aria-pressed', 'true');
      shownOn = await expectRowWhereApiSays(m.page, mSession, trackingNumber, 'PLACED', 'A under Placed');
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
      // The list opened again is read anew: A is gone from the Placed page it was opened from.
      for (let index = 0; index < shownOn && await queue.next.isVisible() && await queue.next.isEnabled(); index += 1) {
        await queue.nextPage();
      }
      await expect(queue.rowLink(trackingNumber), 'A is gone from the page it was shown on').toHaveCount(0);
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

test('E2E-34-02 a second staff page confirms an Order that was already confirmed', {
  tag: ['@chrome-only', '@t34', '@t34-T5', '@cross-08-34', '@cross-26-34'],
}, async ({ page, browser, actors, api, playwright }) => {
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

test('E2E-34-13 the server confirms, the answer is lost, and the page reloads once and says it went through', {
  tag: ['@chrome-only', '@t34', '@t34-T6', '@recovery', '@cross-26-34'],
}, async ({ page, actors, playwright }) => {
  test.setTimeout(240_000);
  const admin = await actors('admin');
  const category = await createCategory(admin, `Twice ${token()}`);
  const p = await seedCartProduct(admin, category.id, `${word()} twice`, '14.00');
  const c = (await placeGuestOrderThroughApi(playwright, [{ productId: p.id, quantity: 1 }], syntheticRecipient()))
    .trackingNumber;
  const cId = orderIdOf(c);
  const m = await signedInModerator(page);
  const confirms = countConfirms(page);
  // Detail reads that reached an answer: a 401 the session client refreshes and resends is not counted.
  const detailReads: string[] = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (response.status() !== 401 && isStaffDetailRequest(url, response.request().method())) {
      detailReads.push(url.pathname);
    }
  });
  const detail = staffDetailUi(page);

  await test.step('C\'s answer is lost; one detail reload shows Confirmed and the went-through alert', async () => {
    await openStaffDetail(page, cId, storedOrderOf(c));
    const answers = await loseFirstResponse(page, isConfirmRequest);
    const readsBefore = detailReads.length;
    const reloaded = staffDetailResponseWhere(page);
    await detail.confirm.click();
    await expect(detail.dialog).toBeVisible();
    await detail.dialogConfirm.click();
    const shown = await expectStaffDetailResponse(await reloaded, storedOrderOf(c), { id: cId });
    expect(answers.map((answer) => answer.status), 'the server confirmed once').toEqual([200]);
    expect(shown.history[1]?.actor === m.username, 'the reload shows M\'s confirmation').toBe(true);
    await expect(detail.dialog).toBeHidden();
    await expect(detail.wentThrough, 'Your confirmation went through.').toBeVisible();
    await expect(detail.statusChip('CONFIRMED')).toBeVisible();
    await expect(detail.tryAgain, 'no Try again after a confirmation that went through').toHaveCount(0);
    await expect(detail.confirm).toHaveCount(0);
    expect(detailReads.length - readsBefore, 'one detail GET reloaded the page').toBe(1);
    await expect.poll(() => confirms.outcomes(cId), 'the one lost confirm, and no second one').toBe(1);
    await page.unrouteAll({ behavior: 'wait' });
  });

  await test.step('C: one audit row and, as a guest Order, no confirmation event', async () => {
    expectAuditActor(c, m.username, 'C');
    expect(orderEventCounts(c), 'C: no ORDER_CONFIRMED').toEqual({ ORDER_PLACED: 1 });
  });
});

test('E2E-34-11 signed-out, Customer, DeliveryPerson and demoted visitors are kept out of the staff pages', {
  tag: ['@chrome-only', '@t34', '@t34-T6', '@security', '@cross-03-34', '@cross-08-34'],
}, async ({ page, browser, actors, api }) => {
  test.setTimeout(300_000);
  const admin = await actors('admin');
  const category = await createCategory(admin, `Actors ${token()}`);
  const p = await seedCartProduct(admin, category.id, `${word()} actors`, '18.00');
  const c = await registerThroughApi(api);
  const a = (await placeAccountOrderThroughApi(api, c, [{ productId: p.id, quantity: 1 }], syntheticRecipient()))
    .order.trackingNumber;
  const aId = orderIdOf(a);
  const d = await registerThroughApi(api);
  grantRole(d.username, 'DELIVERY_PERSON');
  const json = { 'Content-Type': 'application/json' };

  await test.step('step 1: signed out, the pages go to sign-in and the API answers 401', async () => {
    const staffCalls: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith(staffOrderRoutes.queue)) staffCalls.push(request.method());
    });
    for (const path of [staffOrderRoutes.queuePage, staffOrderRoutes.detailPage(aId)]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
    }
    expect(staffCalls, 'no staff Order request while signed out').toEqual([]);
    const callers: Record<string, string>[] = [{}, { Authorization: 'Bearer not-a-token' }];
    for (const headers of callers) {
      await expectStaffError(await api.get(staffOrderRoutes.queue, { headers }), 401, 'AUTHENTICATION_REQUIRED');
      await expectStaffError(await api.get(staffOrderRoutes.detail(aId), { headers }), 401, 'AUTHENTICATION_REQUIRED');
      await expectStaffError(await api.post(staffOrderRoutes.confirm(aId),
        { headers: { ...json, ...headers }, data: '{"version":0}' }), 401, 'AUTHENTICATION_REQUIRED');
    }
  });

  await test.step('step 2: C and D are sent to /account in the browser and refused with 403 by the API', async () => {
    await expectTurnedAway(browser, c, aId, 'the Customer');
    await expectTurnedAway(browser, d, aId, 'the DeliveryPerson');
    for (const user of [c, d]) {
      const session = await ApiSession.signIn(user);
      try {
        const calls = staffOrdersApi(session);
        await expectStaffError(await calls.queue(), 403, 'ACCESS_DENIED');
        await expectStaffError(await calls.detail(aId), 403, 'ACCESS_DENIED');
        await expectStaffError(await calls.confirm(aId, 0), 403, 'ACCESS_DENIED');
      } finally {
        await session.dispose();
      }
    }
    expect(storedOrderOf(a).status, 'C cannot confirm C\'s own Order').toBe('PLACED');
  });

  const m = await signedInModerator(page);
  await test.step('step 3: the Moderator\'s /staff offers no Admin page, and each Admin page refuses them', async () => {
    await expect(staffOrdersLink(page), '/staff shows Orders').toBeVisible();
    await expect(page.getByRole('link', { name: 'Users and roles', exact: true })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Discounts', exact: true })).toHaveCount(0);
    for (const path of ['/admin/users', `/admin/users/${storedProfile(c.username).id}`]) {
      await page.goto(path);
      await expect(page.getByRole('alert').filter({ hasText: adminDenied })).toBeVisible();
      await expect(page.getByRole('table')).toHaveCount(0);
      await expect(page.getByText(c.username)).toHaveCount(0);
    }
    await page.goto('/staff/discounts');
    await expect(page.getByRole('main').getByRole('alert')).toHaveText(discountsDenied);
    await expect(page.getByRole('table')).toHaveCount(0);
  });

  const owner = await apiSuperAdmin(api);
  const mId = (await findUser(owner.session, m.username)).id;
  let demoted = false;
  try {
    await test.step('step 4: M is demoted with A open; the confirm answers 401 and the page signs M out', async () => {
      const opened = await openStaffDetail(page, aId, storedOrderOf(a));
      expect(opened.status, 'A is Placed').toBe('PLACED');
      const statuses: number[] = [];
      page.on('response', (response) => { if (isConfirm(response.request())) statuses.push(response.status()); });
      await changeRole(owner.session, mId, 'CUSTOMER', (await readUserRoles(owner.session, mId)).rolesVersion);
      demoted = true;
      const ui = staffDetailUi(page);
      await ui.confirm.click();
      await expect(ui.dialog).toBeVisible();
      await ui.dialogConfirm.click();
      await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
      await expect(page.getByRole('status').filter({ hasText: expiredStatus })).toBeVisible();
      expect(statuses.length, 'the confirm reached the server').toBeGreaterThan(0);
      expect(statuses.every((status) => status === 401), 'every confirm answer is 401, not 403').toBe(true);
      expect(storedOrderOf(a).status, 'A stays Placed').toBe('PLACED');
      expect(statusEvents(a), 'no audit row').toEqual([]);
      expect(orderEventCounts(a), 'no confirmation event').toEqual({ ORDER_PLACED: 1 });
    });
  } finally {
    if (demoted) {
      await changeRole(owner.session, mId, 'MODERATOR', (await readUserRoles(owner.session, mId)).rolesVersion);
    }
    await owner.session.dispose();
  }

  await test.step('step 5: M, a Moderator again, signs in with the password and confirms A once', async () => {
    await signInStaff(page, m);
    await openStaffDetail(page, aId, storedOrderOf(a));
    const body = await expectStaffDetailResponse(await confirmInPage(page), storedOrderOf(a), { id: aId });
    expect(body.status, 'A is Confirmed').toBe('CONFIRMED');
    expectAuditActor(a, m.username, 'A');
  });
});

test('E2E-34-14 staff Order pages show only the delivery snapshot and leak nothing', {
  tag: ['@t34', '@t34-T6', '@regression', '@security', '@cross-08-34', '@cross-12-34', '@cross-13-34'],
}, async ({ page, actors, api, playwright }) => {
  test.setTimeout(240_000);
  const logOffset = statSync(apiLogPath).size;
  const recorded = recordPage(page);
  const admin = await actors('admin');
  const category = await createCategory(admin, `Private ${token()}`);
  const pa = await seedCartProduct(admin, category.id, `${word()} private one`, '13.00');
  const pg = await seedCartProduct(admin, category.id, `${word()} private two`, '15.00');
  // K holds three saved addresses and a full name; only the address chosen for A may reach a staff page.
  const book = await AddressApi.register(api);
  const k = book.user;
  const [s1, s2, s3] = [syntheticAddress({ isDefault: true }), syntheticAddress({ label: 'Work' }),
    syntheticAddress({ label: 'Parents' })];
  for (const address of [s1, s2, s3]) expect((await book.create(address)).status(), 'K saves an address').toBe(201);
  const fullName = syntheticFullName();
  await ProfileApi.forUser(api, k).save({ fullName });
  const [ra, rg] = [recipientOf(s1), syntheticRecipient()];
  const a = (await placeAccountOrderThroughApi(api, k, [{ productId: pa.id, quantity: 1 }], ra)).order.trackingNumber;
  const guest = await placeGuestOrderThroughApi(playwright, [{ productId: pg.id, quantity: 1 }], rg);
  const g = guest.trackingNumber;
  const ids = [orderIdOf(a), orderIdOf(g)];
  const kId = storedProfile(k.username).id;
  expect(s1.recipientName !== fullName && s1.mobile !== k.mobile, 'S1 differs from the profile').toBe(true);
  const others = [s2, s3].flatMap((address) => [address.recipientName, address.mobile, address.addressLine]);
  const profileValues = [k.email, k.mobile, k.username, fullName, kId];
  const profileOnlyKeys = profileDetailFields.filter((key) => !['id', 'mobile'].includes(key));
  const queue = queueUi(page);
  const detail = staffDetailUi(page);
  const titles: string[] = [];
  const stored: string[] = [];
  const pageTexts: string[] = [];
  const keep = async () => { titles.push(await page.title()); stored.push(await storedText(page)); };
  let signOutId = '';

  const m = await signedInModerator(page);
  const mSession = await ApiSession.signIn(m);
  try {
    await test.step('browse the queue, both details and disclosures, confirm A, reload and sign out', async () => {
      const firstRead = queueResponseWhere(page);
      const served = await page.goto(staffOrderRoutes.queuePage);
      expect(served?.headers()['cache-control'], 'the queue page').toBe('no-store');
      // The page's first read, and the session refresh it can start, must end before the reload: a reload that
      // cuts a refresh short loses the rotated token and signs the Moderator out ("Your session has expired").
      await firstRead;
      await queue.load(() => page.reload());
      for (const [trackingNumber, id] of [[a, ids[0]], [g, ids[1]]]) {
        await expectRowWhereApiSays(page, mSession, trackingNumber, 'PLACED', 'the Order under Placed');
        await keep();
        pageTexts.push(await page.locator('body').innerText());
        const opened = staffDetailResponseWhere(page);
        await queue.rowLink(trackingNumber).click();
        await expectStaffDetailResponse(await opened, storedOrderOf(trackingNumber), { id });
        for (const disclosure of [detail.deliveryDetails, detail.payment, detail.history]) await detail.open(disclosure);
        await keep();
        if (trackingNumber === a) {
          await test.step('A shows the delivery snapshot only: no other saved address or profile value', async () => {
            for (const value of Object.values(ra)) {
              await expect(detail.deliveryDetails, 'control: the delivery snapshot is S1').toContainText(value);
            }
            await expect(detail.main.locator('a[href^="/admin"], a[href^="/account"]'), 'no link to a profile or history')
              .toHaveCount(0);
            await expect(page.locator(`a[href*="${kId}"]`), 'no link naming K').toHaveCount(0);
            pageTexts.push(await page.locator('body').innerText());

            const texts = [await (await staffOrdersApi(mSession).detail(id)).text(),
              await (await staffOrdersApi(mSession).queue('?status=PLACED&page=0')).text()];
            await recorded.settled();
            const staffAnswers = [...texts, ...recorded.calls
              .filter((call) => call.path.startsWith(staffOrderRoutes.queue)).map((call) => call.text)];
            expect(staffAnswers.length, 'positive control: the page\'s staff Order answers were recorded')
              .toBeGreaterThan(texts.length);
            const scanned = [...texts, ...recorded.calls.map((call) => call.text), ...pageTexts,
              ...recorded.urls.map(urlScanText)];
            expect(scanned.some((text) => holdsAny(text, others)), 'no unused saved address').toBe(false);
            expect(scanned.some((text) => holdsAny(text, profileValues)), 'no profile value of K').toBe(false);
            expect(staffAnswers.some((text) => profileOnlyKeys.some((key) => text.includes(`"${key}"`))),
              'no full-profile key in any staff Order answer').toBe(false);
          });
          await expectStaffDetailResponse(await confirmInPage(page), storedOrderOf(a), { id });
          const reread = staffDetailResponseWhere(page);
          const reloaded = await page.reload();
          expect(reloaded?.headers()['cache-control'], 'the detail page').toBe('no-store');
          expect((await reread).status(), 'the detail after a reload').toBe(200);
          await keep();
        }
        await queue.load(() => detail.ordersLink.click());
      }
      const signedOut = page.waitForResponse((answer) => new URL(answer.url()).pathname === '/api/auth/logout');
      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      signOutId = (await signedOut).headers()['x-request-id'] ?? '';
      expect(signOutId, 'the sign-out carried an X-Request-ID').not.toBe('');
      await keep();
    });
  } finally {
    await mSession.dispose();
  }

  await recorded.settled();
  const trackingNumbers = [a, g];
  const recipients = [ra, rg].flatMap((recipient) => [recipient.recipientName, recipient.mobile, recipient.addressLine]);
  const productNames = [pa.name, pg.name];
  const passwordForms = secretForms(guest.password);
  const staffCalls = recorded.calls.filter((call) => call.path.startsWith(staffOrderRoutes.queue));
  const pageUrls = recorded.urls.map(urlScanText);
  const apiUrls = recorded.calls.map((call) => urlScanText(`${apiUrl}${call.path}${call.query}`));
  const urls = [...pageUrls, ...apiUrls].join('\n');
  const storage = stored.join('\n');
  const consoleText = recorded.console.join('\n');

  await test.step('no Tracking Number, recipient, contact, password or product name in URLs, titles, storage or console', async () => {
    expect(staffCalls.length, 'positive control: staff Order calls were recorded').toBeGreaterThan(0);
    expect(titles.length, 'positive control: titles were read').toBeGreaterThan(0);
    const secrets = [...trackingNumbers, ...recipients, ...productNames, k.email, ...passwordForms].flatMap(encodedForms);
    for (const [what, text] of Object.entries({ URLs: urls, titles: titles.join('\n'), storage, console: consoleText })) {
      expect(holdsAny(text, secrets), `no private value in ${what}`).toBe(false);
    }
    expect(holdsAny(storage, ids), 'web storage holds no Order id').toBe(false);
  });

  await test.step('Order ids appear only as the {orderId} segment of the staff routes, never in a query', async () => {
    const all = [...recorded.urls, ...recorded.calls.map((call) => `${apiUrl}${call.path}${call.query}`)];
    expect(all.some((url) => holdsAny(url, ids)), 'positive control: an Order id was in a path').toBe(true);
    for (const url of all) {
      const parsed = new URL(url);
      for (const id of ids) {
        if (!url.includes(id)) continue;
        expect([staffOrderRoutes.detailPage(id), staffOrderRoutes.detail(id), staffOrderRoutes.confirm(id),
          customerMessagesPath(id)], 'an id is only the {orderId} segment').toContain(parsed.pathname);
        expect(parsed.search.includes(id), 'an id is never in a query').toBe(false);
      }
    }
  });

  await test.step('the API log after the offset holds the sign-out status line and none of the values', async () => {
    let slice = '';
    await expect.poll(() => {
      const log = readFileSync(apiLogPath);
      slice = completeLogLines(log.subarray(logOffset).toString('utf8'));
      return hasStatusLog(log.toString('utf8'), signOutId, 204);
    }, { message: 'the API log has the sign-out\'s correlated status line', timeout: 10_000 }).toBe(true);
    expect(hasStatusLog(slice, signOutId, 204), 'positive control: the slice holds the sign-out status line').toBe(true);
    expect(holdsAny(slice, [...trackingNumbers, ...recipients, ...productNames, k.email, ...passwordForms]),
      'the log holds no Order value or password form').toBe(false);
  });
});

const widths = [375, 1280] as const;
const emptyPage = { items: [], page: 0, size: 20, totalItems: 0 };

/** The computed outline colour of a focused control. */
function outlineColour(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).outlineColor);
}

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

/** Whether focus is inside `dialog` (the document body counts as outside). */
function focusInside(dialog: Locator): Promise<boolean> {
  return dialog.evaluate((element) => element.contains(document.activeElement));
}

/**
 * The modal dialog keeps focus: after each of `presses` Tab and Shift+Tab presses focus is inside the dialog, or has left
 * the document for the browser's own controls (the body is active); it never reaches the page behind the dialog.
 */
async function expectFocusTrapped(page: Page, dialog: Locator, presses = 6): Promise<void> {
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let index = 0; index < presses; index += 1) {
      await page.keyboard.press(key);
      const where = await dialog.evaluate((element) => element.contains(document.activeElement)
        || document.activeElement === document.body || document.activeElement === null);
      expect(where, `focus stays in the dialog after ${key}`).toBe(true);
    }
  }
}

/** Replaces the body of the next answered queue response with an empty page, keeping the real status and headers. */
async function emptyNextQueue(page: Page): Promise<void> {
  let served = false;
  await page.route((url) => isQueueRequest(url, 'GET'), async (route) => {
    if (served || route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    if (response.status() === 401) return route.fulfill({ response });
    served = true;
    await route.fulfill({ response, json: emptyPage });
  });
}

test('E2E-34-21 the Order queue, pager, detail and confirm dialog by keyboard at 375 px, laid out at 375 and 1280 px', {
  tag: ['@t34', '@t34-T7', '@a11y', '@compat', '@cross-25-34'],
}, async ({ page, actors, api, playwright }) => {
  test.setTimeout(420_000);
  const admin = await actors('admin');
  const category = await createCategory(admin, `Access ${token()}`);
  const p = await seedCartProduct(admin, category.id, `${word()} access`, '21.00');
  const flagged = await seedCartProduct(admin, category.id, `${word()} flagged`, '26.00', null,
    { requireValidation: true });
  const adm = await apiStaff(api, 'ADMIN');
  // Placed must hold more than one page, or there is no pager to walk; earlier specs may leave too few Orders.
  const first = await expectQueueResponse(await staffOrdersApi(adm.session).queue(queueQuery('PLACED', 0)),
    { page: 0, status: 'PLACED' });
  const topUps = Math.max(0, staffQueuePageSize - first.totalItems);
  for (let index = 0; index < topUps; index += 1) {
    await placeGuestOrderThroughApi(playwright, [{ productId: p.id, quantity: 1 }], syntheticRecipient());
  }
  test.info().annotations.push({ type: 'top-up', description: `${topUps} guest Orders added to Placed` });
  const a = (await placeGuestOrderThroughApi(playwright, [{ productId: p.id, quantity: 1 }], syntheticRecipient()))
    .trackingNumber;
  const k = await registerThroughApi(api);
  const f = (await placeAccountOrderThroughApi(api, k, [{ productId: flagged.id, quantity: 1 }], syntheticRecipient()))
    .order.trackingNumber;
  const [aId, fId] = [orderIdOf(a), orderIdOf(f)];
  const queue = queueUi(page);
  const detail = staffDetailUi(page);
  const confirmsSent: string[] = [];
  page.on('request', (request: Request) => {
    if (isConfirmRequest(new URL(request.url()), request.method())) confirmsSent.push(new URL(request.url()).pathname);
  });

  await page.setViewportSize({ width: 375, height: 812 });
  const m = await signedInModerator(page);
  const mSession = await ApiSession.signIn(m);
  const accent = await accentColour(page);
  try {
    await test.step('375 px keyboard: Tab to Orders on /staff and press Enter; the table is labelled', async () => {
      await tabTo(page, staffOrdersLink(page));
      expect(await outlineColour(staffOrdersLink(page)), 'amber focus ring on Orders').toBe(accent);
      await queue.load(() => page.keyboard.press('Enter'));
      await expect(page).toHaveURL(staffOrderRoutes.queuePage);
      await expect(queue.tab('PLACED'), 'Placed is the default tab').toHaveAttribute('aria-pressed', 'true');
      await expect(queue.caption, 'the table has a caption').toHaveCount(1);
      await expect(queue.caption).not.toHaveText('');
      await expect(queue.columnHeaders).toHaveText([...staffOrdersCopy.columns]);
    });

    await test.step('375 px keyboard: change the tab, page with Next and Previous to A\'s row and open it', async () => {
      await tabTo(page, queue.tab('CONFIRMED'));
      expect(await outlineColour(queue.tab('CONFIRMED')), 'amber focus ring on a tab').toBe(accent);
      await queue.load(() => page.keyboard.press('Enter'));
      await expect(queue.tab('CONFIRMED')).toHaveAttribute('aria-pressed', 'true');
      await expect(queue.tab('PLACED')).toHaveAttribute('aria-pressed', 'false');
      await tabTo(page, queue.tab('PLACED'));
      const shown = await queue.load(() => page.keyboard.press('Enter'));
      await expect(queue.tab('PLACED')).toHaveAttribute('aria-pressed', 'true');

      const total = shown.totalItems;
      expect(total, 'Placed holds more than one page').toBeGreaterThan(staffQueuePageSize);
      await expect(queue.range).toHaveText(staffOrdersCopy.showing(1, staffQueuePageSize, total));
      await expect(queue.previous, 'Previous is disabled on page 1').toBeDisabled();
      const focused = (control: Locator) => control.evaluate((element) => element === document.activeElement);
      const pagerFocused = async () => await focused(queue.previous) || await focused(queue.next);
      await tabTo(page, queue.next);
      expect(await outlineColour(queue.next), 'amber focus ring on Next').toBe(accent);
      const second = await queue.load(() => page.keyboard.press('Enter'));
      expect(second.page, 'page 1').toBe(1);
      await expect.poll(pagerFocused, 'focus stays on the pager').toBe(true);
      await tabTo(page, queue.previous);
      await queue.load(() => page.keyboard.press('Enter'));
      await expect(queue.range).toHaveText(staffOrdersCopy.showing(1, staffQueuePageSize, total));
      await expect.poll(pagerFocused, 'focus stays on the pager').toBe(true);

      const hit = await queueHit(mSession, a, 'PLACED');
      expect(hit.pageIndex, 'oldest first: A is past page 1').toBeGreaterThan(0);
      for (let index = 0; index < hit.pageIndex; index += 1) {
        await tabTo(page, queue.next);
        await queue.load(() => page.keyboard.press('Enter'));
      }
      await expect(queue.rowLink(a)).toHaveAccessibleName(a);
      await expect(queue.statusCell(a), 'status is text, not colour alone').toHaveText(staffOrdersCopy.status.PLACED);
      await expect(queue.reviewCell(a), 'review is text').toHaveText(staffOrdersCopy.review.NOT_REQUIRED);
      await expect(queue.paymentCell(a), 'payment is text').toHaveText(paymentCellText);

      await tabTo(page, queue.rowLink(a));
      expect(await outlineColour(queue.rowLink(a)), 'amber focus ring on the row link').toBe(accent);
      const opened = staffDetailResponseWhere(page);
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(staffOrderRoutes.detailPage(aId));
      await expectStaffDetailResponse(await opened, storedOrderOf(a), { id: aId });
    });

    await test.step('375 px keyboard: the dialog takes and keeps focus; Escape returns it and sends nothing', async () => {
      await tabTo(page, detail.confirm);
      expect(await outlineColour(detail.confirm), 'amber focus ring on Confirm order').toBe(accent);
      await page.keyboard.press('Enter');
      await expect(detail.dialog).toBeVisible();
      await expect.poll(() => focusInside(detail.dialog), 'focus moves into the dialog').toBe(true);
      await expectFocusTrapped(page, detail.dialog);
      await page.keyboard.press('Escape');
      await expect(detail.dialog).toBeHidden();
      await expect(detail.confirm, 'focus returns to Confirm order').toBeFocused();
      expect(confirmsSent, 'Escape sends nothing').toEqual([]);
    });

    await test.step('375 px keyboard: confirm in the dialog; the outcome is announced politely', async () => {
      await page.keyboard.press('Enter');
      await expect(detail.dialog).toBeVisible();
      await tabTo(page, detail.dialogConfirm, 10);
      expect(await outlineColour(detail.dialogConfirm), 'amber focus ring on the dialog\'s Confirm order').toBe(accent);
      const answered = confirmResponseWhere(page);
      await page.keyboard.press('Enter');
      expect((await answered).status(), 'the keyboard confirm').toBe(200);
      await expect(detail.success, 'announced in a polite status region').toBeVisible();
      await expect(detail.statusChip('CONFIRMED')).toBeVisible();
      await expect(detail.heading, 'focus stays on the heading after the dialog closes').toBeFocused();
    });

    for (const width of widths) {
      await test.step(`${width} px: targets and overflow for the queue, the detail, the dialog, an empty tab and failed loads`, async () => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto('/staff');
        await expectTargets([staffOrdersLink(page)]);
        await queue.load(() => staffOrdersLink(page).click());
        for (const filter of ['PLACED', 'CONFIRMED', 'ALL'] as const) {
          await expect(queue.tab(filter), 'the tab exposes its pressed state').toHaveAttribute('aria-pressed', /^(true|false)$/);
        }
        await expectTargets([queue.tab('PLACED'), queue.tab('CONFIRMED'), queue.tab('ALL')]);
        await queue.showRow(f, 'PLACED');
        await expectTargets([queue.rowLink(f)]);
        const pager = [queue.previous, queue.next];
        for (const button of pager) if (await button.isVisible()) await expectTargets([button]);
        await expectNoOverflow(page, `the queue at ${width} px`);

        const opened = staffDetailResponseWhere(page);
        await queue.rowLink(f).click();
        await expectStaffDetailResponse(await opened, storedOrderOf(f), { id: fId });
        await expect(detail.reviewPendingChip).toBeVisible();
        await expectTargets([detail.confirm]);
        await expectNoOverflow(page, `the detail at ${width} px`);
        await detail.confirm.click();
        await expect(detail.dialog).toBeVisible();
        await expectTargets([detail.dialogConfirm, detail.dialogCancel]);
        await expectNoOverflow(page, `the dialog at ${width} px`);
        await detail.dialogCancel.click();
        await expect(detail.dialog).toBeHidden();
        expect(confirmsSent.filter((path) => path === staffOrderRoutes.confirm(fId)), 'Cancel sends nothing').toEqual([]);

        await queue.open();
        await emptyNextQueue(page);
        await queue.selectTab('ALL');
        await expect(queue.empty('ALL')).toBeVisible();
        await expectTargets([queue.tab('PLACED'), queue.tab('CONFIRMED'), queue.tab('ALL')]);
        await expectNoOverflow(page, `the empty tab at ${width} px`);
        await page.unrouteAll({ behavior: 'ignoreErrors' });

        const release = await holdNext(page, isQueueRequest);
        const requested = page.waitForRequest((request) => isQueueRequest(new URL(request.url()), request.method()));
        await page.goto(staffOrderRoutes.queuePage);
        await requested;
        release(true);
        await expect(queue.alert, 'the failure is announced by role="alert"').toBeVisible();
        await expect(queue.tryAgain).toBeVisible();
        await expect(queue.rows, 'no rows').toHaveCount(0);
        await expect(queue.empty('PLACED'), 'not the empty state').toHaveCount(0);
        await expectTargets([queue.tryAgain]);
        await expectNoOverflow(page, `the failure state at ${width} px`);
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        const again = await queue.load(() => queue.tryAgain.click());
        expect(again.items.length, 'rows follow Try again').toBeGreaterThan(0);
        await expect(queue.alert).toHaveCount(0);

        const releaseDetail = await holdNext(page, isStaffDetailRequest);
        const detailRequested = page.waitForRequest((request) =>
          isStaffDetailRequest(new URL(request.url()), request.method()));
        await page.goto(staffOrderRoutes.detailPage(fId));
        await detailRequested;
        releaseDetail(true);
        await expect(detail.alert, 'a failed detail load is announced').toBeVisible();
        await expect(detail.tryAgain).toBeVisible();
        await expect(detail.notFound, 'not the not-found view').toHaveCount(0);
        await expectTargets([detail.tryAgain]);
        await expectNoOverflow(page, `the failed detail at ${width} px`);
        const reread = staffDetailResponseWhere(page);
        await page.reload();
        await expectStaffDetailResponse(await reread, storedOrderOf(f), { id: fId });
        await expect(detail.trackingHeading(f)).toBeVisible();
        await page.unrouteAll({ behavior: 'ignoreErrors' });
      });
    }

    await test.step('the stale alert on F after an Admin confirms it first, at 1280 and 375 px', async () => {
      const opened = staffDetailResponseWhere(page);
      await page.goto(staffOrderRoutes.detailPage(fId));
      const seen = await expectStaffDetailResponse(await opened, storedOrderOf(f), { id: fId });
      expect((await staffOrdersApi(adm.session).confirm(fId, seen.version)).status(), 'the Admin confirms F first')
        .toBe(200);
      await detail.confirm.click();
      await expect(detail.dialog).toBeVisible();
      const answered = confirmResponseWhere(page);
      await detail.dialogConfirm.click();
      await expectStaleAnswer(await answered);
      await expect(detail.stale, 'the stale alert is role="alert"').toBeVisible();
      await expect(detail.statusChip('CONFIRMED')).toBeVisible();
      for (const width of [1280, 375]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(detail.stale).toBeVisible();
        await expectNoOverflow(page, `the stale alert at ${width} px`);
      }
    });
  } finally {
    await mSession.dispose();
    await adm.session.dispose();
  }
});
