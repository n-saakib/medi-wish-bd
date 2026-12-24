import { readFileSync, statSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { formatDateTime, holdNext, recordPage, storedText } from './accountRecoverySupport';
import { ApiSession, apiStaff } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { accountCartApi, expectTargets, horizontalOverflow, loadWithAccountCart, signInWithCart, test } from './cartSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placementResponseWhere, ready,
  secretForms, syntheticRecipient,
} from './checkoutSupport';
import { guestOrdersUi } from './guestOrdersSupport';
import { expectTracked, expectTrackedView, guestTrackingRoutes, trackingUi, trackOrder } from './guestTrackingSupport';
import {
  approveInPage, approveResponseWhere, countReviewCommands, flaggedOrder, guestReviewOrder, historyLine,
  isReviewQueueRequest, manualReviewCopy, moneyFingerprint, plainOrder, rejectInPage, rejectResponseWhere, reviewApi,
  reviewRoutes, reviewRows, reviewUi, seedReviewProducts, syntheticReason, type FixtureOrder,
} from './manualReviewSupport';
import { customerMessagesPath } from './notificationFailuresSupport';
import { awaitDeliveryState, parseCapturedMessage } from './notificationStatus';
import {
  detailResponseWhere, detailUi, expectDetailResponse, expectHistoryResponse, expectSame, historyUi, holdsAny,
  openOrdersFromAccount, orderHistoryCopy, orderHistoryRoutes,
} from './orderHistorySupport';
import { accentColour, encodedForms, urlScanText } from './profileSupport';
import {
  acceptedSnapshot, captureNames, confirmInPage, expectStaffDetailResponse, findInQueue, newCaptures, openStaffDetail,
  orderEventCounts, orderVersion, queueHit, queueUi, signInFor, staffDetailResponseWhere, staffOrderRoutes,
  staffOrdersCopy, staffOrdersLink, statusEvents, storedOrderOf, type QueueFilter, type StaffOrderDetail,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, injection, watchForInjection } from './storefrontSupport';
import { registerThroughApi, signIn, signedInModerator } from './support';
import { apiLogPath, apiUrl, frontendUrl, testNotificationCaptureVariable } from './testApi';

/**
 * Manual Order review (the Review tab and the Manual review card) against the real API. The queues are global (every
 * earlier spec's Orders), so each case finds its own Orders by Tracking Number. No Tracking Number, Order id, password,
 * reason or recipient is written to a title or message.
 */

/** Shows the row of `trackingNumber` under `filter` and checks it is on the page the API reports. */
async function expectRowWhereApiSays(page: Page, session: ApiSession, trackingNumber: string, filter: QueueFilter,
  what: string): Promise<void> {
  const hit = await queueHit(session, trackingNumber, filter);
  const shown = await queueUi(page).showRow(trackingNumber, filter);
  expect(shown.pageIndex, `${what}: the row is on the page findInQueue reports`).toBe(hit.pageIndex);
}

/** The staff detail answer for `order` in the `review` state, with the version read from SQL. */
function expectDetail(response: Parameters<typeof expectStaffDetailResponse>[0], order: { trackingNumber: string },
  review: StaffOrderDetail['review']): Promise<StaffOrderDetail> {
  return expectStaffDetailResponse(response, storedOrderOf(order.trackingNumber),
    { id: orderIdOf(order.trackingNumber), review, version: orderVersion(order.trackingNumber) });
}

/** The staff detail's reload, checked for `review`. */
async function reloadDetail(page: Page, order: { trackingNumber: string }, review: StaffOrderDetail['review']):
  Promise<StaffOrderDetail> {
  const answered = staffDetailResponseWhere(page);
  await page.reload();
  return expectDetail(await answered, order, review);
}

/** Whether `first` appears before `second` in `text` (both present). */
function inOrder(text: string, first: string, second: string): boolean {
  const at = text.indexOf(first);
  return at >= 0 && text.indexOf(second, at + first.length) > at;
}

test('E2E-37-01 a flagged Order appears in Review, is approved once, and stays approved after a reload', {
  tag: ['@t37', '@t37-T5', '@t37-T7', '@smoke', '@cross-25-37', '@cross-34-37', '@cross-33-37'],
}, async ({ page, browser, actors, api }) => {
  test.setTimeout(300_000);
  const admin = await actors('admin');
  const products = await seedReviewProducts(admin, 'Approve');
  const k = await registerThroughApi(api);
  const n = await plainOrder(api, k, products);
  await accountCartApi(api, k).seed([{ productId: products.flagged.id, quantity: 2 }]);
  const ui = checkoutUi(page);
  const kRecorded = recordPage(page);

  let trackingNumber = '';
  await test.step('step 1: K checks out F × 2 in the browser', async () => {
    await signInWithCart(page, k);
    await loadWithAccountCart(page, () => page.goto(checkoutPath));
    await ready(ui, { account: true });
    await fillRecipient(ui, syntheticRecipient());
    const answered = placementResponseWhere(page);
    await ui.placeOrder.click();
    trackingNumber = (await expectPlacementResponse(await answered, { status: 201, guest: false })).order.trackingNumber;
    await expect(ui.placedHeading).toBeVisible();
  });
  const orderId = orderIdOf(trackingNumber);
  const placed = storedOrderOf(trackingNumber);
  expect(placed.lines.every((line) => line.requireValidation), 'positive control: F\'s line needs validation').toBe(true);
  const accepted = acceptedSnapshot([trackingNumber]);

  const m = await staffContext(browser, 'moderator');
  const mRecorded = recordPage(m.page);
  const mSession = await ApiSession.signIn(m.user);
  try {
    const queue = queueUi(m.page);
    const review = reviewUi(m.page);
    let approved!: StaffOrderDetail;

    await test.step('step 2: M opens Orders, then Review, shows A\'s row and opens it; the plain N is not there', async () => {
      await queue.load(() => staffOrdersLink(m.page).click());
      await expect(m.page).toHaveURL(staffOrderRoutes.queuePage);
      await queue.selectTab('REVIEW');
      await expect(queue.caption).toHaveText(staffOrdersCopy.caption.REVIEW);
      expect(await findInQueue(mSession, n.trackingNumber, 'REVIEW'), 'N is not in the Review queue').toBeNull();
      await expectRowWhereApiSays(m.page, mSession, trackingNumber, 'REVIEW', 'A under Review');
      await expect(queue.statusCell(trackingNumber)).toHaveText(staffOrdersCopy.status.PLACED);
      await expect(queue.reviewCell(trackingNumber)).toHaveText(staffOrdersCopy.review.PENDING);
      const answered = staffDetailResponseWhere(m.page);
      await queue.rowLink(trackingNumber).click();
      await expect(m.page).toHaveURL(staffOrderRoutes.detailPage(orderId));
      const opened = await expectStaffDetailResponse(await answered, placed,
        { id: orderId, review: 'PENDING', version: orderVersion(trackingNumber) });
      expect(opened.reviews, 'no decision yet').toEqual([]);
    });

    await test.step('step 3: chips and the Manual review card; M approves in the dialog', async () => {
      await expect(review.statusChip('PLACED')).toBeVisible();
      await expect(review.reviewChip('PENDING')).toBeVisible();
      await expect(review.cardHeading).toBeVisible();
      await expect(review.cardText).toBeVisible();
      await expect(review.confirm, 'Confirm order is still offered').toBeVisible();
      await expect(review.approve).toBeVisible();
      await expect(review.reject).toBeVisible();
      const answer = await approveInPage(m.page);
      approved = await expectStaffDetailResponse(answer, storedOrderOf(trackingNumber),
        { id: orderId, review: 'APPROVED', version: orderVersion(trackingNumber) });
      await expect(review.approvedStatus, 'Order approved.').toBeVisible();
      await expect(review.approveDialog).toBeHidden();
      await expect(review.reviewChip('APPROVED')).toBeVisible();
      await expect(review.reviewChip('PENDING')).toHaveCount(0);
      await expect(review.cardHeading, 'the card is gone').toHaveCount(0);
      await review.open(review.history);
      await expect(review.history)
        .toContainText(historyLine('APPROVED', formatDateTime(approved.reviews[0].at), m.user.username));
    });

    await test.step('step 4: the approval persists; A left Review, stays in Placed and Confirm still works', async () => {
      const reloaded = await reloadDetail(m.page, { trackingNumber }, 'APPROVED');
      expect(reloaded.status, 'still Placed: an approval changes no status').toBe('PLACED');
      expectSame(reloaded, approved, 'the reload shows the approval');
      await expect(review.reviewChip('APPROVED')).toBeVisible();
      await expect(review.cardHeading).toHaveCount(0);
      await queue.load(() => review.ordersLink.click());
      await queue.selectTab('REVIEW');
      expect(await findInQueue(mSession, trackingNumber, 'REVIEW'), 'A has left the Review queue').toBeNull();
      await expect(queue.rowLink(trackingNumber), 'A is not on the Review page').toHaveCount(0);
      await expectRowWhereApiSays(m.page, mSession, trackingNumber, 'PLACED', 'A under Placed');
      await expect(queue.reviewCell(trackingNumber)).toHaveText(staffOrdersCopy.review.APPROVED);
      await openStaffDetail(m.page, orderId, storedOrderOf(trackingNumber),
        { review: 'APPROVED', version: orderVersion(trackingNumber) });
      const confirmed = await expectStaffDetailResponse(await confirmInPage(m.page), storedOrderOf(trackingNumber),
        { id: orderId, review: 'APPROVED', version: orderVersion(trackingNumber) });
      expect(confirmed.status, 'A is Confirmed').toBe('CONFIRMED');
      expect(confirmed.review, 'the approval survives the confirmation').toBe('APPROVED');
      await expect(review.statusChip('CONFIRMED')).toBeVisible();
      await expect(review.reviewChip('APPROVED')).toBeVisible();
    });

    await test.step('step 5: the plain N is under Placed as Not needed, with no review chip or card', async () => {
      await queue.load(() => review.ordersLink.click());
      await expectRowWhereApiSays(m.page, mSession, n.trackingNumber, 'PLACED', 'N under Placed');
      await expect(queue.reviewCell(n.trackingNumber)).toHaveText(staffOrdersCopy.review.NOT_REQUIRED);
      await openStaffDetail(m.page, n.orderId, storedOrderOf(n.trackingNumber), { review: 'NOT_REQUIRED' });
      for (const state of ['PENDING', 'APPROVED', 'REJECTED'] as const) {
        await expect(review.reviewChip(state), `no ${state} chip`).toHaveCount(0);
      }
      await expect(review.cardHeading).toHaveCount(0);
      expect(reviewRows(n.trackingNumber), 'placement decided nothing for N').toEqual([]);
    });

    await test.step('step 6: K sees A Confirmed with no reviewer and no review text', async () => {
      const listed = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
      const item = listed.items.find((entry) => entry.trackingNumber === trackingNumber);
      expect(item?.status, 'listed Confirmed').toBe('CONFIRMED');
      await expect(historyUi(page).row(trackingNumber)).toContainText(orderHistoryCopy.statusConfirmed);
      const answered = detailResponseWhere(page);
      await page.goto(orderHistoryRoutes.detailPage(orderId));
      await expectDetailResponse(await answered, storedOrderOf(trackingNumber), { id: orderId, placedAt: item!.placedAt });
      await expect(detailUi(page).chip).toHaveText(orderHistoryCopy.statusConfirmed);
      const text = await detailUi(page).main.innerText();
      expect(holdsAny(text, [m.user.username, staffOrdersCopy.review.APPROVED, staffOrdersCopy.review.PENDING]),
        'no reviewer and no review state').toBe(false);
      await kRecorded.settled();
      const recorded = [...kRecorded.calls.map((call) => call.text), ...kRecorded.urls, ...kRecorded.console];
      expect(recorded.some((entry) => entry.includes(m.user.username)), 'K\'s page never holds M\'s username')
        .toBe(false);
      await mRecorded.settled();
      expect(mRecorded.calls.filter((call) => call.method === 'POST' && call.status !== 401
        && call.path === reviewRoutes.approve(orderId)).map((call) => call.status),
        'M\'s page sent one approve, answered 200 (a 401 is resent by the session client)').toEqual([200]);
    });

    await test.step('database: one approval by M at revision 1; accepted values unchanged; no rejection notice', async () => {
      const rows = reviewRows(trackingNumber);
      expect(rows.map((row) => [row.decision, row.contentsRevision]), 'one approval at revision 1')
        .toEqual([['APPROVED', 1]]);
      expect(rows[0].actor === m.user.username, 'by M').toBe(true);
      expectSame(acceptedSnapshot([trackingNumber]), accepted, 'A\'s accepted values are unchanged');
      expect(statusEvents(trackingNumber).map((event) => event.toStatus), 'confirmed once').toEqual(['CONFIRMED']);
      expect(orderEventCounts(trackingNumber).ORDER_REJECTED, 'no rejection notice').toBeUndefined();
      expect(Object.keys(orderEventCounts(trackingNumber)).sort(), 'no approval notice')
        .toEqual(['ORDER_CONFIRMED', 'ORDER_PLACED']);
    });
  } finally {
    await mSession.dispose();
    await m.context.close();
  }
});

// Required by Ticket 70: rejectStaffOrder reaches the real API with no stubbed answer.
test('E2E-37-02 a rejection needs a reason, cancels the Order, and only staff can read the reason', {
  tag: ['@t37', '@t37-T5', '@t37-T6', '@security', '@cross-30-37', '@cross-26-37', '@cross-08-37', '@cross-44-37',
    '@cross-34-37'],
}, async ({ page, browser, actors, api, playwright }) => {
  test.setTimeout(300_000);
  const logOffset = statSync(apiLogPath).size;
  const recorded = recordPage(page);
  const watch = watchForInjection(page);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => { pageErrors.push(error.name); });
  const admin = await actors('admin');
  const products = await seedReviewProducts(admin, 'Reject');
  const k = await registerThroughApi(api);
  const [ra, rg] = [syntheticRecipient(), syntheticRecipient()];
  const a = await flaggedOrder(api, k, products, ra);
  const g = await guestReviewOrder(playwright, 'flagged', products, rg);
  const reasonA = syntheticReason();
  const markup = injection.description;
  const ids = [a.orderId, g.orderId];
  const reasons = [reasonA, ...markup.split('\n')];
  const money = { a: moneyFingerprint(a.trackingNumber), g: moneyFingerprint(g.trackingNumber) };
  const review = reviewUi(page);
  const commands = countReviewCommands(page);
  const titles: string[] = [];
  const stored: string[] = [];
  const keep = async () => { titles.push(await page.title()); stored.push(await storedText(page)); };
  const directory = process.env[testNotificationCaptureVariable];
  expect(directory, 'the run capture directory from the test API setup').toBeTruthy();
  let signOutId = '';

  const m = await signedInModerator(page);
  const signInM = signInFor(m);
  await awaitDeliveryState(signInM, g.trackingNumber, 'SMS', 'SENT', 30_000, apiUrl, 'ORDER_PLACED');
  const baseline = captureNames(directory!);

  const rejectStaff = async (order: FixtureOrder, reason: string, refuseFirst: boolean) => {
    const opened = staffDetailResponseWhere(page);
    const served = await page.goto(staffOrderRoutes.detailPage(order.orderId));
    expect(served?.headers()['cache-control'], 'the detail page').toBe('no-store');
    // The reload waits for the opened page's detail read: reloading while its refresh is in flight aborts the
    // rotated cookie, and the reloaded page's refresh is then a replay that ends the session (by design).
    await expectDetail(await opened, order, 'PENDING');
    const before = await reloadDetail(page, order, 'PENDING');
    expect(before.reviews, 'no decision yet').toEqual([]);
    await expect(review.cardHeading).toBeVisible();
    await keep();

    if (refuseFirst) {
      await test.step('an empty reason is refused in the dialog: a field error, focus on the field, no request', async () => {
        await review.reject.click();
        await expect(review.rejectHeading).toBeVisible();
        await expect(review.reasonError, 'no error before the press').toHaveCount(0);
        await review.dialogReject.click();
        await expect(review.reasonError, 'the field error is announced').toBeVisible();
        await expect(review.reason, 'focus on the field').toBeFocused();
        await expect(review.rejectDialog, 'the dialog stays open').toBeVisible();
        expect(commands.sent(reviewRoutes.reject(order.orderId)), 'no reject request').toBe(0);
        await review.keepOrder.click();
        await expect(review.rejectDialog).toBeHidden();
        expect(reviewRows(order.trackingNumber), 'no review row').toEqual([]);
        expect(storedOrderOf(order.trackingNumber).status, 'still Placed').toBe('PLACED');
      });
    }

    const rejected = await expectDetail(await rejectInPage(page, reason), order, 'REJECTED');
    expect(rejected.status, 'the rejection cancels the Order').toBe('CANCELLED');
    expect(rejected.reviews[0].reason === reason, 'the reason is stored as typed').toBe(true);
    await expect(review.rejectedStatus, 'Order rejected and cancelled.').toBeVisible();
    expect(commands.sent(reviewRoutes.reject(order.orderId)), 'one reject request').toBe(1);
    expect(reviewRows(order.trackingNumber), 'one review row').toHaveLength(1);

    for (const pass of ['shown', 'reloaded']) {
      if (pass === 'reloaded') {
        expectSame(await reloadDetail(page, order, 'REJECTED'), rejected, 'the reload shows the rejection');
      }
      await expect(review.statusChip('CANCELLED')).toBeVisible();
      await expect(review.reviewChip('REJECTED')).toBeVisible();
      await expect(review.cardHeading).toHaveCount(0);
      await expect(review.confirm).toHaveCount(0);
      await review.open(review.history);
      for (const line of reason.split('\n')) {
        await expect(review.history, `${pass}: the reason as literal text`).toContainText(line);
      }
      await keep();
    }
    const time = formatDateTime(rejected.reviews[0].at);
    const rejectedLine = historyLine('REJECTED', time, m.username);
    const cancelledLine = historyLine('CANCELLED', time, m.username);
    await expect(review.history).toContainText(rejectedLine);
    await expect(review.history).toContainText(cancelledLine);
    const text = await review.history.innerText();
    const firstLine = reason.split('\n')[0];
    expect(inOrder(text, rejectedLine, firstLine) && inOrder(text, firstLine, cancelledLine),
      'Rejected, its reason, then Cancelled').toBe(true);
    await expect(review.paymentChip('NOT_COLLECTED'), 'COD not collected').toBeVisible();
    await review.open(review.payment);
    await expect(review.payment, 'no refund wording').not.toContainText(/refund/i);
  };

  await test.step('M rejects the Customer\'s A with a reason, after an empty one is refused', async () => {
    await rejectStaff(a, reasonA, true);
  });
  await test.step('M rejects the guest\'s G with a markup reason, stored and shown as text', async () => {
    await rejectStaff(g, markup, false);
  });
  await watch.assertInert();

  await test.step('the All tab and the guest-order search list G as Cancelled', async () => {
    const queue = queueUi(page);
    await queue.open();
    await queue.showRow(g.trackingNumber, 'ALL');
    await expect(queue.statusCell(g.trackingNumber)).toHaveText(staffOrdersCopy.status.CANCELLED);
    await expect(queue.reviewCell(g.trackingNumber)).toHaveText(staffOrdersCopy.review.REJECTED);
    const search = guestOrdersUi(page);
    await search.open();
    await search.filterBy({ mobile: rg.mobile });
    await expect(search.statusCell(g.trackingNumber)).toHaveText(staffOrdersCopy.status.CANCELLED);
  });

  await test.step('M signs out', async () => {
    const signedOut = page.waitForResponse((answer) => new URL(answer.url()).pathname === '/api/auth/logout');
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    signOutId = (await signedOut).headers()['x-request-id'] ?? '';
    expect(signOutId, 'the sign-out carried an X-Request-ID').not.toBe('');
    await keep();
  });

  const guestContext = await browser.newContext({ baseURL: frontendUrl });
  const ownerContext = await browser.newContext({ baseURL: frontendUrl });
  try {
    const guestPage = await guestContext.newPage();
    const ownerPage = await ownerContext.newPage();
    const guestRecorded = recordPage(guestPage);
    const ownerRecorded = recordPage(ownerPage);
    const customerStored: string[] = [];
    const hidden = [...reasons.map((line) => line.toLowerCase()), 'not approved', m.username.toLowerCase()];

    await test.step('the guest tracks G: Cancelled, no reason, no "not approved"; also after a reload', async () => {
      await guestPage.goto(guestTrackingRoutes.formPage);
      const tracked = await expectTracked(await trackOrder(guestPage, g.trackingNumber, g.password),
        storedOrderOf(g.trackingNumber), g.placedAt);
      expect(tracked.status, 'the guest read is Cancelled').toBe('CANCELLED');
      for (const pass of ['shown', 'reloaded']) {
        if (pass === 'reloaded') await guestPage.reload();
        await expectTrackedView(guestPage, storedOrderOf(g.trackingNumber), g.placedAt);
        await expect(trackingUi(guestPage).chip).toHaveText(orderHistoryCopy.statusCancelled);
        const text = (await guestPage.getByRole('main').innerText()).toLowerCase();
        expect(holdsAny(text, hidden), `${pass}: no reason, "not approved" or staff identity`).toBe(false);
        expect((text.match(/mw-[0-9a-z]{4}-[0-9a-z]{4}/g) ?? []).every((shown) => shown === g.trackingNumber.toLowerCase()),
          `${pass}: no other Order`).toBe(true);
        customerStored.push(await storedText(guestPage));
      }
    });

    await test.step('K sees A Cancelled with no reason and no reviewer', async () => {
      await signIn(ownerPage, k.username, k.password);
      await expect(ownerPage).toHaveURL('/account');
      const listed = await expectHistoryResponse(await openOrdersFromAccount(ownerPage), { page: 0 });
      const item = listed.items.find((entry) => entry.trackingNumber === a.trackingNumber);
      expect(item?.status, 'listed Cancelled').toBe('CANCELLED');
      const answered = detailResponseWhere(ownerPage);
      await ownerPage.goto(orderHistoryRoutes.detailPage(a.orderId));
      await expectDetailResponse(await answered, storedOrderOf(a.trackingNumber),
        { id: a.orderId, placedAt: a.placedAt });
      await expect(detailUi(ownerPage).chip).toHaveText(orderHistoryCopy.statusCancelled);
      expect(holdsAny((await detailUi(ownerPage).main.innerText()).toLowerCase(), hidden),
        'no reason, "not approved" or staff identity').toBe(false);
      customerStored.push(await storedText(ownerPage));
    });

    await test.step('no customer answer, URL, storage or console holds a reason', async () => {
      await Promise.all([guestRecorded.settled(), ownerRecorded.settled()]);
      const calls = [...guestRecorded.calls, ...ownerRecorded.calls];
      expect(calls.length, 'positive control: customer calls were recorded').toBeGreaterThan(0);
      const scanned = [...calls.map((call) => call.text), ...guestRecorded.urls, ...ownerRecorded.urls,
        ...guestRecorded.console, ...ownerRecorded.console, ...customerStored];
      const secrets = reasons.flatMap(encodedForms);
      expect(scanned.some((text) => holdsAny(text, secrets)), 'no reason reaches the Customer or the guest').toBe(false);
    });
  } finally {
    await guestContext.close();
    await ownerContext.close();
  }

  await test.step('one new capture for G: the rejection SMS with the reason verbatim, no email; no money moved', async () => {
    await awaitDeliveryState(signInM, g.trackingNumber, 'SMS', 'SENT', 30_000, apiUrl, 'ORDER_REJECTED');
    const ours = newCaptures(directory!, baseline).filter((file) => file.text.includes(g.trackingNumber));
    expect(ours, 'one new capture holds G\'s Tracking Number').toHaveLength(1);
    const message = parseCapturedMessage(ours[0]);
    expect(message.channel, 'an SMS').toBe('SMS');
    expect(message.recipient === rg.mobile, 'to G\'s delivery mobile').toBe(true);
    expect(message.text === manualReviewCopy.rejectionText(g.trackingNumber, markup),
      'the SMS holds the reason verbatim').toBe(true);
    expect(orderEventCounts(g.trackingNumber), 'one rejection notice').toEqual({ ORDER_PLACED: 1, ORDER_REJECTED: 1 });
    expect(orderEventCounts(a.trackingNumber).ORDER_REJECTED, 'A: one rejection notice').toBe(1);
    expectSame(moneyFingerprint(a.trackingNumber), money.a, 'no money moved on A');
    expectSame(moneyFingerprint(g.trackingNumber), money.g, 'no money moved on G');
  });

  await recorded.settled();
  const trackingNumbers = [a.trackingNumber, g.trackingNumber];
  const recipients = [ra, rg].flatMap((recipient) => [recipient.recipientName, recipient.mobile, recipient.addressLine]);
  const passwordForms = secretForms(g.password);
  const reviewCalls = recorded.calls.filter((call) => /\/(approve|reject)$/.test(call.path));
  const urls = [...recorded.urls, ...recorded.calls.map((call) => `${apiUrl}${call.path}${call.query}`)];
  const consoleText = recorded.console.join('\n');

  await test.step('no private value in URLs, titles, storage or console; no script ran and no page error', async () => {
    expect(reviewCalls.length, 'positive control: review commands were recorded').toBeGreaterThan(0);
    expect(pageErrors, 'no uncaught page error').toEqual([]);
    const secrets = [...trackingNumbers, ...reasons, ...recipients, k.email, ...passwordForms].flatMap(encodedForms);
    for (const [what, text] of Object.entries({
      URLs: urls.map(urlScanText).join('\n'), titles: titles.join('\n'), storage: stored.join('\n'), console: consoleText,
    })) {
      expect(holdsAny(text, secrets), `no private value in ${what}`).toBe(false);
    }
    expect(holdsAny(stored.join('\n'), ids), 'web storage holds no Order id').toBe(false);
  });

  await test.step('Order ids appear only as the {orderId} segment of the staff routes, never in a query', async () => {
    expect(urls.some((url) => holdsAny(url, ids)), 'positive control: an Order id was in a path').toBe(true);
    for (const url of urls) {
      const parsed = new URL(url);
      for (const id of ids) {
        if (!url.includes(id)) continue;
        expect([staffOrderRoutes.detailPage(id), staffOrderRoutes.detail(id), staffOrderRoutes.confirm(id),
          reviewRoutes.approve(id), reviewRoutes.reject(id), customerMessagesPath(id)],
        'an id is only the {orderId} segment').toContain(parsed.pathname);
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
    expect(holdsAny(slice, [...trackingNumbers, ...reasons, ...recipients, k.email, ...passwordForms]),
      'the log holds no Order value, reason or password form').toBe(false);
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

/** Whether focus is inside `dialog`. */
function focusInside(dialog: Locator): Promise<boolean> {
  return dialog.evaluate((element) => element.contains(document.activeElement));
}

/** After each Tab and Shift+Tab press focus is inside the dialog; never the page behind it nor the document body. */
async function expectFocusTrapped(page: Page, dialog: Locator, presses = 6): Promise<void> {
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let index = 0; index < presses; index += 1) {
      await page.keyboard.press(key);
      expect(await focusInside(dialog), `focus stays in the dialog after ${key}`).toBe(true);
    }
  }
}

/** Replaces the body of the next answered Review-queue response with an empty page, keeping status and headers. */
async function emptyNextReviewQueue(page: Page): Promise<void> {
  let served = false;
  await page.route((url) => isReviewQueueRequest(url, 'GET'), async (route) => {
    if (served || route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    if (response.status() === 401) return route.fulfill({ response });
    served = true;
    await route.fulfill({ response, json: emptyPage });
  });
}

test('E2E-37-21 the Review tab, approve and reject dialogs by keyboard, laid out at 375 and 1280 px', {
  tag: ['@t37', '@t37-T7', '@a11y', '@compat'],
}, async ({ page, browser, actors, api, playwright }) => {
  test.setTimeout(360_000);
  const admin = await actors('admin');
  const products = await seedReviewProducts(admin, 'Access');
  const k = await registerThroughApi(api);
  const [a, b, c] = [await flaggedOrder(api, k, products), await flaggedOrder(api, k, products),
    await flaggedOrder(api, k, products)];
  const g = await guestReviewOrder(playwright, 'flagged', products);
  const adm = await apiStaff(api, 'ADMIN');
  const queue = queueUi(page);
  const review = reviewUi(page);
  const commands = countReviewCommands(page);

  await page.setViewportSize({ width: 375, height: 812 });
  await signedInModerator(page);
  const accent = await accentColour(page);
  try {
    await test.step('375 px keyboard: Escape closes the approve dialog, returns focus and sends nothing', async () => {
      await openStaffDetail(page, a.orderId, storedOrderOf(a.trackingNumber),
        { review: 'PENDING', version: orderVersion(a.trackingNumber) });
      await expect(review.reviewChip('PENDING'), 'review state is text').toHaveText(staffOrdersCopy.review.PENDING);
      await tabTo(page, review.approve);
      expect(await outlineColour(review.approve), 'amber focus ring on Approve').toBe(accent);
      await page.keyboard.press('Enter');
      await expect(review.approveHeading).toBeVisible();
      await expect.poll(() => focusInside(review.approveDialog), 'focus moves into the dialog').toBe(true);
      await expect(review.approveDialog.getByRole('textbox'), 'the approve dialog has no note field').toHaveCount(0);
      await expectFocusTrapped(page, review.approveDialog);
      await page.keyboard.press('Escape');
      await expect(review.approveDialog).toBeHidden();
      await expect(review.approve, 'focus returns to Approve').toBeFocused();
      expect(commands.all(), 'Escape sends nothing').toBe(0);
    });

    await test.step('375 px keyboard: approve A in the dialog; the outcome is announced politely', async () => {
      await page.keyboard.press('Enter');
      await expect(review.approveHeading).toBeVisible();
      await tabTo(page, review.dialogApprove, 10);
      expect(await outlineColour(review.dialogApprove), 'amber focus ring on the dialog\'s Approve').toBe(accent);
      const answered = approveResponseWhere(page);
      await page.keyboard.press('Enter');
      expect((await answered).status(), 'the keyboard approve').toBe(200);
      await expect(review.approvedStatus, 'announced in a polite status region').toBeVisible();
      await expect(review.reviewChip('APPROVED')).toHaveText(staffOrdersCopy.review.APPROVED);
    });

    await test.step('375 px keyboard: the reject dialog labels the reason, counts it, announces the error; Escape sends nothing', async () => {
      await openStaffDetail(page, b.orderId, storedOrderOf(b.trackingNumber),
        { review: 'PENDING', version: orderVersion(b.trackingNumber) });
      await tabTo(page, review.reject);
      expect(await outlineColour(review.reject), 'amber focus ring on Reject order').toBe(accent);
      await page.keyboard.press('Enter');
      await expect(review.rejectHeading).toBeVisible();
      await expect.poll(() => focusInside(review.rejectDialog), 'focus moves into the dialog').toBe(true);
      await expect(review.reason, 'the field has its label').toHaveCount(1);
      await expect(review.counter).toHaveText(manualReviewCopy.counter(0));
      await expectFocusTrapped(page, review.rejectDialog);
      await tabTo(page, review.dialogReject, 10);
      await page.keyboard.press('Enter');
      await expect(review.reasonError, 'the error is announced by role="alert"').toBeVisible();
      await expect(review.reason, 'focus moves to the field').toBeFocused();
      expect(commands.sent(reviewRoutes.reject(b.orderId)), 'no reject request').toBe(0);
      await page.keyboard.press('Escape');
      await expect(review.rejectDialog).toBeHidden();
      await expect(review.reject, 'focus returns to Reject order').toBeFocused();
      expect(commands.all(), 'only the one approval was sent').toBe(1);
    });

    await test.step('375 px keyboard: reject B with a typed reason', async () => {
      await page.keyboard.press('Enter');
      await expect(review.rejectHeading).toBeVisible();
      await tabTo(page, review.reason, 10);
      const reason = syntheticReason();
      await page.keyboard.type(reason);
      await expect(review.counter).toHaveText(manualReviewCopy.counter(reason.length));
      await tabTo(page, review.dialogReject, 10);
      expect(await outlineColour(review.dialogReject), 'amber focus ring on the dialog\'s Reject order').toBe(accent);
      const answered = rejectResponseWhere(page);
      await page.keyboard.press('Enter');
      expect((await answered).status(), 'the keyboard reject').toBe(200);
      await expect(review.rejectedStatus, 'announced in a polite status region').toBeVisible();
      await expect(review.statusChip('CANCELLED')).toHaveText(staffOrdersCopy.status.CANCELLED);
      await expect(review.reviewChip('REJECTED')).toHaveText(staffOrdersCopy.review.REJECTED);
    });

    const g2 = await reviewApi(adm.session).reject(g.orderId, orderVersion(g.trackingNumber), syntheticReason());
    expect(g2.status(), 'the Admin rejects G through the API').toBe(200);
    const guest = await browser.newContext({ baseURL: frontendUrl });
    const owner = await browser.newContext({ baseURL: frontendUrl });
    try {
      const guestPage = await guest.newPage();
      const ownerPage = await owner.newPage();
      await signIn(ownerPage, k.username, k.password);
      await expect(ownerPage).toHaveURL('/account');

      for (const width of widths) {
        await test.step(`${width} px: targets and overflow for the Review tab, card, dialogs, customer views, empty and failed tab`, async () => {
          await page.setViewportSize({ width, height: 900 });
          await queue.open();
          await queue.selectTab('REVIEW');
          await expect(queue.tab('REVIEW'), 'the tab exposes its pressed state').toHaveAttribute('aria-pressed', 'true');
          await expectTargets([queue.tab('PLACED'), queue.tab('REVIEW'), queue.tab('CONFIRMED'), queue.tab('ALL')]);
          await queue.showRow(c.trackingNumber, 'REVIEW');
          await expect(queue.reviewCell(c.trackingNumber), 'review is text').toHaveText(staffOrdersCopy.review.PENDING);
          await expectTargets([queue.rowLink(c.trackingNumber)]);
          await expectNoOverflow(page, `the Review tab at ${width} px`);

          await openStaffDetail(page, c.orderId, storedOrderOf(c.trackingNumber),
            { review: 'PENDING', version: orderVersion(c.trackingNumber) });
          await expect(review.cardHeading).toBeVisible();
          await expectTargets([review.approve, review.reject]);
          await expectNoOverflow(page, `the card at ${width} px`);
          await review.approve.click();
          await expect(review.approveHeading).toBeVisible();
          await expectTargets([review.dialogApprove, review.keepReviewing]);
          await expectNoOverflow(page, `the approve dialog at ${width} px`);
          await review.keepReviewing.click();
          await review.reject.click();
          await expect(review.rejectHeading).toBeVisible();
          await expectTargets([review.reason, review.dialogReject, review.keepOrder]);
          await expectNoOverflow(page, `the reject dialog at ${width} px`);
          await review.keepOrder.click();
          expect(commands.sent(reviewRoutes.approve(c.orderId)) + commands.sent(reviewRoutes.reject(c.orderId)),
            'Keep reviewing and Keep order send nothing').toBe(0);

          await guestPage.setViewportSize({ width, height: 900 });
          await guestPage.goto(guestTrackingRoutes.formPage);
          await trackOrder(guestPage, g.trackingNumber, g.password);
          await expect(trackingUi(guestPage).chip).toHaveText(orderHistoryCopy.statusCancelled);
          await expectNoOverflow(guestPage, `the rejected Order on /track/order at ${width} px`);

          await ownerPage.setViewportSize({ width, height: 900 });
          const shown = detailResponseWhere(ownerPage);
          await ownerPage.goto(orderHistoryRoutes.detailPage(b.orderId));
          expect((await shown).status(), 'K\'s detail read').toBe(200);
          await expect(detailUi(ownerPage).chip).toHaveText(orderHistoryCopy.statusCancelled);
          await expectNoOverflow(ownerPage, `the rejected Order on /account/orders at ${width} px`);

          await queue.open();
          await emptyNextReviewQueue(page);
          await queue.selectTab('REVIEW');
          await expect(queue.empty('REVIEW')).toBeVisible();
          await expectTargets([queue.tab('PLACED'), queue.tab('REVIEW'), queue.tab('CONFIRMED'), queue.tab('ALL')]);
          await expectNoOverflow(page, `the empty Review tab at ${width} px`);
          await page.unrouteAll({ behavior: 'ignoreErrors' });

          await queue.open();
          const release = await holdNext(page, isReviewQueueRequest);
          const requested = page.waitForRequest((request) => isReviewQueueRequest(new URL(request.url()), request.method()));
          await queue.tab('REVIEW').click();
          await requested;
          release(true);
          await expect(queue.alert, 'the failure is announced by role="alert"').toBeVisible();
          await expect(queue.tryAgain).toBeVisible();
          await expect(queue.rows, 'no rows').toHaveCount(0);
          await expect(queue.empty('REVIEW'), 'not the empty state').toHaveCount(0);
          await expect(queue.main, 'no Not needed in place of a failure')
            .not.toContainText(staffOrdersCopy.review.NOT_REQUIRED);
          await expectTargets([queue.tryAgain]);
          await expectNoOverflow(page, `the failed Review tab at ${width} px`);
          await page.unrouteAll({ behavior: 'ignoreErrors' });
          const again = await queue.load(() => queue.tryAgain.click());
          expect(again.items.length, 'rows follow Try again').toBeGreaterThan(0);
          await expect(queue.alert).toHaveCount(0);
        });
      }
    } finally {
      await guest.close();
      await owner.close();
    }
    expect(reviewRows(c.trackingNumber), 'C was never decided').toEqual([]);
  } finally {
    await adm.session.dispose();
  }
});
