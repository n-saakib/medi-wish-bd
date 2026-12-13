import { readFileSync, statSync } from 'node:fs';
import type { Page, Request } from '@playwright/test';
import { formatDateTime, holdNext, loseFirstResponse, recordPage, storedText, type RequestMatch } from './accountRecoverySupport';
import { apiStaff, apiSuperAdmin, ApiSession, changeRole, findUser, readUserRoles } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { secretForms, syntheticRecipient } from './checkoutSupport';
import {
  approveInPage, approveResponseWhere, countReviewCommands, expectReviewBlock, flaggedOrder, guestReviewOrder,
  historyLine, isApproveRequest, isRejectRequest, isReviewQueueRequest, manualReviewCopy, rejectInPage,
  rejectResponseWhere, reviewApi, reviewRoutes, reviewRows, reviewUi, seedReviewProducts, setContentsRevision,
  syntheticReason, type FixtureOrder, type ReviewProducts,
} from './manualReviewSupport';
import { customerMessagesPath } from './notificationFailuresSupport';
import { awaitDeliveryState, parseCapturedMessage } from './notificationStatus';
import { holdsAny } from './orderHistorySupport';
import { encodedForms, urlScanText } from './profileSupport';
import {
  captureNames, expectStaffDetailResponse, expectStaleAnswer, findInQueue, isStaffDetailRequest, newCaptures,
  openStaffDetail, orderEventCounts, orderVersion, queueHit, queueUi, signInFor, staffDetailResponseWhere,
  staffOrderRoutes, staffOrdersCopy, storedOrderOf, type StaffOrderDetail,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, injection, watchForInjection } from './storefrontSupport';
import { registerThroughApi, signInStaff, signedInModerator } from './support';
import { apiLogPath, apiUrl, testNotificationCaptureVariable } from './testApi';

/**
 * Ticket 37 T6 regression, security and recovery specs (E2E-37-11…16) against the real jar, PostgreSQL and the built
 * Next server. Each test creates its own Products, Customers, staff and Orders; the staff queues are global, so rows are
 * found through the API first. No Tracking Number, Order id, password, reason, contact or recipient is written to a
 * title, log or assertion message; messages name the step.
 *
 * Written test-first on 2026-12-09. Before the feature each test fails at its first positive control: the staff detail
 * has no Manual review card (no **Approve** or **Reject order**) and the review routes answer 404.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t37', '@t37-T6', ...extra] });

type Kind = 'approve' | 'reject';
const matcherOf = (kind: Kind): RequestMatch => (kind === 'approve' ? isApproveRequest : isRejectRequest);
const matches = (match: RequestMatch) => (request: Request) => match(new URL(request.url()), request.method());
const decided = (kind: Kind) => (kind === 'approve' ? 'APPROVED' : 'REJECTED');

/** Opens the dialog of `kind` and, for a rejection, types `reason`; returns the dialog's submit button. */
async function openDialog(page: Page, kind: Kind, reason: string) {
  const review = reviewUi(page);
  if (kind === 'approve') {
    await review.approve.click();
    await expect(review.approveHeading).toBeVisible();
    return review.dialogApprove;
  }
  await review.reject.click();
  await expect(review.rejectHeading).toBeVisible();
  await review.reason.fill(reason);
  return review.dialogReject;
}

/** Opens `order`'s staff detail as pending, with the version read from SQL. */
function openPending(page: Page, order: FixtureOrder): Promise<StaffOrderDetail> {
  return openStaffDetail(page, order.orderId, storedOrderOf(order.trackingNumber),
    { review: 'PENDING', version: orderVersion(order.trackingNumber) });
}

/** The staff detail answer for `order` in the `review` state, with the version read from SQL. */
async function expectDetail(response: Parameters<typeof expectStaffDetailResponse>[0], order: FixtureOrder,
  review: StaffOrderDetail['review']): Promise<StaffOrderDetail> {
  return expectStaffDetailResponse(response, storedOrderOf(order.trackingNumber),
    { id: order.orderId, review, version: orderVersion(order.trackingNumber) });
}

test.describe('E2E-37-11 staff demoted with the review dialog open', () => {
  test('E2E-37-11 a Moderator demoted with the approve dialog open gets 401 and is signed out; re-promoted, approves once',
    t6('@security', '@cross-03-37', '@cross-08-37'), async ({ page, actors, api }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Demoted');
      const k = await registerThroughApi(api);
      const a = await flaggedOrder(api, k, products);
      const m = await signedInModerator(page);
      const owner = await apiSuperAdmin(api);
      const mId = (await findUser(owner.session, m.username)).id;
      const review = reviewUi(page);
      let demoted = false;
      try {
        await test.step('step 1: M is demoted with the dialog open; the approve answers 401 and the page signs M out', async () => {
          await openPending(page, a);
          await expect(review.cardHeading, 'positive control: the Manual review card').toBeVisible();
          const statuses: number[] = [];
          page.on('response', (response) => { if (matches(isApproveRequest)(response.request())) statuses.push(response.status()); });
          const submit = await openDialog(page, 'approve', '');
          await changeRole(owner.session, mId, 'CUSTOMER', (await readUserRoles(owner.session, mId)).rolesVersion);
          demoted = true;
          await submit.click();
          await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
          expect(statuses.length, 'the approve reached the server').toBeGreaterThan(0);
          expect(statuses.every((status) => status === 401), 'every approve answer is 401, not 403').toBe(true);
          expect(reviewRows(a.trackingNumber), 'no review row').toEqual([]);
        });
      } finally {
        if (demoted) {
          await changeRole(owner.session, mId, 'MODERATOR', (await readUserRoles(owner.session, mId)).rolesVersion);
        }
        await owner.session.dispose();
      }

      await test.step('step 2: M, a Moderator again, signs in with the password and approves A once', async () => {
        await signInStaff(page, m);
        await openPending(page, a);
        await expectDetail(await approveInPage(page), a, 'APPROVED');
        const rows = reviewRows(a.trackingNumber);
        expect(rows, 'one review row').toHaveLength(1);
        expect(rows[0].actor === m.username, 'by M').toBe(true);
      });
    });
});

test.describe('E2E-37-12 double submit and lost answers', () => {
  test('E2E-37-12 a double click sends one command; a lost answer reloads to the decision; a failed send offers Try again',
    t6('@recovery'), async ({ page, actors, api }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products: ReviewProducts = await seedReviewProducts(admin, 'Twice');
      const k = await registerThroughApi(api);
      const m = await signedInModerator(page);
      const commands = countReviewCommands(page);
      const review = reviewUi(page);
      // Detail reads that reached an answer: a 401 the session client refreshes and resends is not counted.
      const detailReads: string[] = [];
      page.on('response', (response) => {
        const url = new URL(response.url());
        if (response.status() !== 401 && isStaffDetailRequest(url, response.request().method())) detailReads.push(url.pathname);
      });

      for (const kind of ['approve', 'reject'] as const) {
        const [held, lost, failed] = [await flaggedOrder(api, k, products), await flaggedOrder(api, k, products),
          await flaggedOrder(api, k, products)];
        const reason = syntheticReason();
        const answerOf = (target: Page) => (kind === 'approve' ? approveResponseWhere(target) : rejectResponseWhere(target));

        await test.step(`${kind} (a): held, a double click sends one request; after the release one decision`, async () => {
          await openPending(page, held);
          const release = await holdNext(page, matcherOf(kind));
          const submit = await openDialog(page, kind, reason);
          const requested = page.waitForRequest(matches(matcherOf(kind)));
          await submit.dblclick();
          await requested;
          await expect(submit, 'disabled while the command is pending').toBeDisabled();
          expect(commands.sent(reviewRoutes[kind](held.orderId)), 'one request while held').toBe(1);
          const answered = answerOf(page);
          release();
          await expectDetail(await answered, held, decided(kind));
          await expect(kind === 'approve' ? review.approvedStatus : review.rejectedStatus).toBeVisible();
          await expect.poll(() => commands.outcomes(reviewRoutes[kind](held.orderId)), 'one command answered').toBe(1);
          expect(reviewRows(held.trackingNumber), 'one review row').toHaveLength(1);
          await page.unrouteAll({ behavior: 'wait' });
        });

        await test.step(`${kind} (b): the answer is lost; one reload shows M's decision and the went-through alert`, async () => {
          await openPending(page, lost);
          const answers = await loseFirstResponse(page, matcherOf(kind));
          const readsBefore = detailReads.length;
          const reloaded = staffDetailResponseWhere(page);
          await (await openDialog(page, kind, reason)).click();
          const shown = await expectDetail(await reloaded, lost, decided(kind));
          expect(answers.map((answer) => answer.status), 'the server decided once').toEqual([200]);
          expect(shown.reviews.at(-1)?.actor === m.username, 'the reload shows M\'s decision').toBe(true);
          await expect(review.reviewWentThrough).toBeVisible();
          await expect(review.tryAgain, 'no Try again after a decision that went through').toHaveCount(0);
          await expect(review.cardHeading).toHaveCount(0);
          expect(detailReads.length - readsBefore, 'one detail GET reloaded the page').toBe(1);
          await expect.poll(() => commands.outcomes(reviewRoutes[kind](lost.orderId)), 'the one lost command, no second')
            .toBe(1);
          expect(commands.sent(reviewRoutes[kind](lost.orderId)), 'one request sent, none resent').toBe(1);
          await page.unrouteAll({ behavior: 'wait' });
        });

        await test.step(`${kind} (c): the send fails; the reload is still pending, so Try again shows; the next ${kind} succeeds`, async () => {
          await openPending(page, failed);
          const release = await holdNext(page, matcherOf(kind));
          const requested = page.waitForRequest(matches(matcherOf(kind)));
          await (await openDialog(page, kind, reason)).click();
          await requested;
          const reloaded = staffDetailResponseWhere(page);
          release(true);
          await expectDetail(await reloaded, failed, 'PENDING');
          await expect(review.alert.filter({ hasNotText: staffOrdersCopy.stale }), 'the failure alert').toBeVisible();
          await expect(review.tryAgain).toBeVisible();
          await expect(review.reviewWentThrough, 'not went-through: the review is still pending').toHaveCount(0);
          expect(reviewRows(failed.trackingNumber), 'nothing stored').toEqual([]);
          const sentBefore = commands.sent(reviewRoutes[kind](failed.orderId));
          const readsBefore = detailReads.length;
          const again = staffDetailResponseWhere(page);
          await review.tryAgain.click();
          await expectDetail(await again, failed, 'PENDING');
          expect(detailReads.length - readsBefore, 'Try again reloads one detail').toBe(1);
          expect(commands.sent(reviewRoutes[kind](failed.orderId)), 'Try again sends no command').toBe(sentBefore);
          const answer = kind === 'approve' ? await approveInPage(page) : await rejectInPage(page, reason);
          await expectDetail(answer, failed, decided(kind));
          expect(reviewRows(failed.trackingNumber), 'one review row').toHaveLength(1);
          await page.unrouteAll({ behavior: 'wait' });
        });

        for (const order of [held, lost, failed]) {
          expect(orderEventCounts(order.trackingNumber).ORDER_REJECTED ?? 0, `${kind}: rejection notices`)
            .toBe(kind === 'reject' ? 1 : 0);
        }
      }
    });
});

test.describe('E2E-37-13 concurrent reviewers', () => {
  test('E2E-37-13 an Admin approves first; the Moderator\'s stale rejection answers 409 and the page reloads to the approval',
    t6('@cross-08-37', '@cross-34-37'), async ({ page, browser, actors, api }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Concurrent');
      const k = await registerThroughApi(api);
      const a = await flaggedOrder(api, k, products);
      await signedInModerator(page);
      const x = await staffContext(browser, 'admin');
      const review = reviewUi(page);
      try {
        const seenByM = await openPending(page, a);
        const seenByX = await openPending(x.page, a);
        expect(seenByM.version, 'both opened the same version').toBe(seenByX.version);
        await expectDetail(await approveInPage(x.page), a, 'APPROVED');
        const reloaded = staffDetailResponseWhere(page);
        await expectStaleAnswer(await rejectInPage(page, syntheticReason()));
        const shown = await expectDetail(await reloaded, a, 'APPROVED');
        expect(shown.reviews.at(-1)?.actor === x.user.username, 'the reload shows the Admin\'s approval').toBe(true);
        await expect(review.stale, 'the stale alert').toBeVisible();
        await expect(review.reviewChip('APPROVED')).toBeVisible();
        await expect(review.cardHeading).toHaveCount(0);
        expect(reviewRows(a.trackingNumber).map((row) => row.decision), 'one approval row').toEqual(['APPROVED']);
        expect(orderEventCounts(a.trackingNumber).ORDER_REJECTED, 'no rejection notice').toBeUndefined();
        expect(storedOrderOf(a.trackingNumber).status, 'A is Placed').toBe('PLACED');
      } finally {
        await x.context.close();
      }
    });
});

test.describe('E2E-37-14 private data stays out of URLs, titles, storage, console and logs', () => {
  test('E2E-37-14 reasons, Tracking Numbers, recipients, contacts and passwords stay out of URLs, titles, storage, console and logs',
    t6('@security'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const logOffset = statSync(apiLogPath).size;
      const recorded = recordPage(page);
      const watch = watchForInjection(page);
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => { pageErrors.push(error.name); });
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Private');
      const k = await registerThroughApi(api);
      const [ra, rg] = [syntheticRecipient(), syntheticRecipient()];
      const a = await flaggedOrder(api, k, products, ra);
      const g = await guestReviewOrder(playwright, 'flagged', products, rg);
      const reasonA = syntheticReason();
      const markup = injection.description;
      const ids = [a.orderId, g.orderId];
      const review = reviewUi(page);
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

      await test.step('reject A and G (a markup reason) in the browser, reload, read History and sign out', async () => {
        for (const [order, reason] of [[a, reasonA], [g, markup]] as const) {
          const opened = staffDetailResponseWhere(page);
          const served = await page.goto(staffOrderRoutes.detailPage(order.orderId));
          expect(served?.headers()['cache-control'], 'the detail page').toBe('no-store');
          // The reload waits for the opened page's detail read: reloading while its refresh is in flight aborts the
          // rotated cookie, and the reloaded page's refresh is then a replay that ends the session (by design).
          await expectDetail(await opened, order, 'PENDING');
          await expectDetail(await (async () => { const answered = staffDetailResponseWhere(page); await page.reload();
            return answered; })(), order, 'PENDING');
          await keep();
          await expectDetail(await rejectInPage(page, reason), order, 'REJECTED');
          for (const pass of ['shown', 'reloaded']) {
            if (pass === 'reloaded') {
              const answered = staffDetailResponseWhere(page);
              await page.reload();
              await expectDetail(await answered, order, 'REJECTED');
            }
            await review.open(review.history);
            for (const line of reason.split('\n')) await expect(review.history, `${pass}: the reason as literal text`).toContainText(line);
            await keep();
          }
        }
        await watch.assertInert();
        const signedOut = page.waitForResponse((answer) => new URL(answer.url()).pathname === '/api/auth/logout');
        await page.getByRole('button', { name: 'Sign out', exact: true }).click();
        signOutId = (await signedOut).headers()['x-request-id'] ?? '';
        expect(signOutId, 'the sign-out carried an X-Request-ID').not.toBe('');
        await keep();
      });

      await test.step('the markup reason reaches the guest SMS verbatim', async () => {
        await awaitDeliveryState(signInM, g.trackingNumber, 'SMS', 'SENT', 30_000, apiUrl, 'ORDER_REJECTED');
        const ours = newCaptures(directory!, baseline).filter((file) => file.text.includes(g.trackingNumber));
        expect(ours, 'one new capture holds G\'s Tracking Number').toHaveLength(1);
        expect(parseCapturedMessage(ours[0]).text === manualReviewCopy.rejectionText(g.trackingNumber, markup),
          'the SMS holds the reason verbatim').toBe(true);
      });

      await recorded.settled();
      const trackingNumbers = [a.trackingNumber, g.trackingNumber];
      const reasons = [reasonA, ...markup.split('\n')];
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
              reviewRoutes.approve(id), reviewRoutes.reject(id), customerMessagesPath(id)], 'an id is only the {orderId} segment').toContain(parsed.pathname);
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
});

test.describe('E2E-37-15 load failures and honest states', () => {
  test('E2E-37-15 a failed Review-tab or detail load offers Try again, never an empty or Not needed state; a reload is fresh',
    t6('@outage', '@recovery'), async ({ page, actors, api }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Outage');
      const k = await registerThroughApi(api);
      const a = await flaggedOrder(api, k, products);
      await signedInModerator(page);
      const x = await apiStaff(api, 'ADMIN');
      const queue = queueUi(page);
      const review = reviewUi(page);
      const commands = countReviewCommands(page);
      try {
        await queue.open();

        await test.step('a failed Review-tab load shows the alert and Try again, no rows; Try again shows the queue', async () => {
          const release = await holdNext(page, isReviewQueueRequest);
          const requested = page.waitForRequest(matches(isReviewQueueRequest));
          await queue.tab('REVIEW').click();
          await requested;
          release(true);
          await expect(queue.alert).toBeVisible();
          await expect(queue.tryAgain).toBeVisible();
          await expect(queue.rows, 'no rows').toHaveCount(0);
          await expect(queue.empty('REVIEW'), 'not the empty state').toHaveCount(0);
          await expect(queue.main, 'no Not needed in place of a failure').not.toContainText(staffOrdersCopy.review.NOT_REQUIRED);
          const shown = await queue.load(() => queue.tryAgain.click());
          expect(shown.items.length, 'rows follow').toBeGreaterThan(0);
          await expect(queue.alert).toHaveCount(0);
          await page.unrouteAll({ behavior: 'wait' });
        });

        await test.step('a failed detail load shows the alert and Try again, not a card or not-found; Try again shows A', async () => {
          const release = await holdNext(page, isStaffDetailRequest);
          const requested = page.waitForRequest(matches(isStaffDetailRequest));
          await page.goto(staffOrderRoutes.detailPage(a.orderId));
          await requested;
          release(true);
          await expect(review.alert).toBeVisible();
          await expect(review.tryAgain).toBeVisible();
          await expect(review.notFound).toHaveCount(0);
          await expect(review.cardHeading).toHaveCount(0);
          const answered = staffDetailResponseWhere(page);
          await review.tryAgain.click();
          await expectDetail(await answered, a, 'PENDING');
          await expect(review.cardHeading).toBeVisible();
          await page.unrouteAll({ behavior: 'wait' });
        });

        await test.step('another reviewer approves through the API; M\'s reload shows the approval', async () => {
          await expectDetail(await reviewApi(x.session).approve(a.orderId, orderVersion(a.trackingNumber)), a, 'APPROVED');
          const answered = staffDetailResponseWhere(page);
          await page.reload();
          const shown = await expectDetail(await answered, a, 'APPROVED');
          await expect(review.reviewChip('APPROVED')).toBeVisible();
          await expect(review.cardHeading).toHaveCount(0);
          await review.open(review.history);
          await expect(review.history)
            .toContainText(historyLine('APPROVED', formatDateTime(shown.reviews[0].at), x.user.username));
          expect(commands.all(), 'M sent no review command').toBe(0);
        });
      } finally {
        await x.session.dispose();
      }
    });
});

test.describe('E2E-37-16 a contents revision after approval requires renewed review', () => {
  test('E2E-37-16 after a seeded contents revision an approved Order is pending again, keeps its first approval and is approved anew',
    t6('@regression'), async ({ page, actors, api }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Revision');
      const k = await registerThroughApi(api);
      const b = await flaggedOrder(api, k, products);
      const m = await signedInModerator(page);
      const mSession = await ApiSession.signIn(m);
      const review = reviewUi(page);
      try {
        let first!: StaffOrderDetail;
        await test.step('M approves B at revision 1', async () => {
          await openPending(page, b);
          first = await expectDetail(await approveInPage(page), b, 'APPROVED');
          expectReviewBlock(first, { review: 'APPROVED', decisions: [{ decision: 'APPROVED', contentsRevision: 1 }] });
        });

        await test.step('revision 2 is seeded; B is pending again, back in Review, History keeps the first approval', async () => {
          expect(setContentsRevision(b.trackingNumber, 2), 'the seed bumps the version').toBe(first.version + 1);
          const answered = staffDetailResponseWhere(page);
          await page.reload();
          const pending = await expectDetail(await answered, b, 'PENDING');
          expectReviewBlock(pending, { review: 'PENDING', decisions: [{ decision: 'APPROVED', contentsRevision: 1 }] });
          await expect(review.reviewChip('PENDING')).toBeVisible();
          await expect(review.cardHeading).toBeVisible();
          await expect(review.approve, 'the button still reads Approve').toHaveCount(1);
          await review.open(review.history);
          await expect(review.history)
            .toContainText(historyLine('APPROVED', formatDateTime(first.reviews[0].at), m.username));
          expect((await queueHit(mSession, b.trackingNumber, 'REVIEW')).item.review, 'B is in the Review queue')
            .toBe('PENDING');
          const queue = queueUi(page);
          await queue.open();
          await queue.showRow(b.trackingNumber, 'REVIEW');
        });

        await test.step('M approves again: two approvals, revisions 1 and 2; B leaves Review', async () => {
          await openPending(page, b);
          const second = await expectDetail(await approveInPage(page), b, 'APPROVED');
          expectReviewBlock(second, { review: 'APPROVED', decisions: [
            { decision: 'APPROVED', contentsRevision: 1 }, { decision: 'APPROVED', contentsRevision: 2 },
          ] });
          expect(reviewRows(b.trackingNumber).map((row) => row.contentsRevision), 'two rows').toEqual([1, 2]);
          expect(await findInQueue(mSession, b.trackingNumber, 'REVIEW'), 'B left the Review queue').toBeNull();
        });
      } finally {
        await mSession.dispose();
      }
    });
});
