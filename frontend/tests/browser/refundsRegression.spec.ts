import { readFileSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { BrowserContext } from '@playwright/test';
import { holdNext, loseFirstResponse, recordPage, storedText } from './accountRecoverySupport';
import { ApiSession, apiStaff, apiSuperAdmin, changeRole, expectError, findUser, readUserRoles } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { syntheticRecipient } from './checkoutSupport';
import {
  collectionApi, expectCollectionAnswer, moneySum, openCollectionDetail, syntheticVoidReason, voidBody,
} from './codCollectionSupport';
import { answeredWhere, deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { expectAccessNotice, guestTrackingRoutes } from './guestTrackingSupport';
import { regenerateFresh } from './guestPasswordSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { detailResponseWhere, expectSame, holdsAny } from './orderHistorySupport';
import { encodedForms } from './profileSupport';
import {
  accountSender, collectedMoney, collectedPaymentExpectation, countRefundCommands, expectAccountRefundAnswer, findRefund,
  isRefundReviewRequest, isRefundSubmitRequest, logExcess, logSecretAmount, openCustomerOrder, pendingCustomer,
  refundApi, refundCheck, refundCopy, refundEventCounts, refundRequestUi, refundRoutes, refundRows, refundableOrder,
  recordRefundUi, reloadGuestOrder, reviewBody, reviewResponseWhere, showRefundRow, staffRefundUi, submitBody,
  submitResponseWhere, syntheticDecisionReason, syntheticRefundReason, trackWithRefund,
} from './refundSupport';
import {
  expectStaffDetailResponse, expectStaffError, orderEventCounts, orderVersion, queueUi, staffDetailResponseWhere,
  staffOrderRoutes, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, injection, watchForInjection } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, frontendUrl } from './testApi';

/**
 * Ticket 35 T6 regression, security and recovery specs (E2E-35-10…15). Staff queues are global, so every test names its
 * Orders by Tracking Number. No Tracking Number, id, password, recipient, amount or reason is written to a title or
 * message. No bare `page.reload()` or `page.goto()`: the page objects and `settledGoto` wait for the network first.
 *
 * Written test-first on 2026-12-13. Before the feature each test fails at its first positive control: the refund routes
 * answer 404 and the pages have no **Request a refund** or **Review refund**.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t35', '@t35-T6', ...extra] });
const json = { 'Content-Type': 'application/json' };

/** The staff `payment` of an Order collected at `payable` with the refund keys `refund` describes. */
const collectedPayment = (payable: string, refund: Parameters<typeof refundCheck>[0]) =>
  ({ state: 'COLLECTED' as const, collected: payable, entries: 1, refund: refundCheck(refund) });

/** The Order routes whose every answer is `no-store` (implementation plan §4: staff, account and guest reads). */
const orderAnswer = /^\/api\/(delivery\/orders|staff\/orders|user\/me\/orders|guest-orders)(\/|$)/;

/** Records the path and `Cache-Control` of every Order answer any page of `contexts` receives. */
function recordOrderCaching(contexts: BrowserContext[]): { path: string; cacheControl: string | undefined }[] {
  const answers: { path: string; cacheControl: string | undefined }[] = [];
  for (const context of contexts) {
    context.on('response', (response) => {
      const url = new URL(response.url());
      if (response.request().method() === 'OPTIONS' || !orderAnswer.test(url.pathname)) return;
      answers.push({ path: url.pathname, cacheControl: response.headers()['cache-control'] });
    });
  }
  return answers;
}

/** What a request must never change: the collected money, the version, the refund rows and the notices. */
function untouched(trackingNumber: string) {
  return {
    money: collectedMoney(trackingNumber), version: orderVersion(trackingNumber), rows: refundRows(trackingNumber),
    events: orderEventCounts(trackingNumber),
  };
}

test.describe('E2E-35-10 two tabs and repeats give one request; nothing moves collected money', () => {
  test('E2E-35-10 R1: tab 2\'s different reason returns tab 1\'s request with the stale alert; an identical one is silent; approval moves no money',
    t6('@regression', '@concurrency', '@cross-25-35', '@cross-42-35'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Refund repeat');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      const b = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
      const payable = b.amount;
      const [reasonOne, reasonTwo, reasonThree] = [syntheticRefundReason(), syntheticRefundReason(), syntheticRefundReason()];
      const before = untouched(b.trackingNumber);
      const kPage = await userContext(browser, k, null);
      const second = await kPage.context.newPage();
      const third = await kPage.context.newPage();
      const [one, two, three] = [refundRequestUi(kPage.page), refundRequestUi(second), refundRequestUi(third)];
      let requestedAt = '';
      let id = '';
      const fingerprint = () => expectSame(collectedMoney(b.trackingNumber), before.money, 'collected money is unchanged');
      try {
        await test.step('all three tabs show the button; tab 1 submits', async () => {
          for (const page of [kPage.page, second, third]) {
            await openCustomerOrder(page, b, { paid: payable, canRequestRefund: true });
          }
          for (const ui of [one, two, three]) await expect(ui.requestButton).toBeVisible();
          await one.open();
          const view = await expectAccountRefundAnswer(await one.submit(reasonOne), b, {
            paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason: reasonOne },
          });
          requestedAt = view.refund!.requestedAt;
          await expect(one.chipRequested).toBeVisible();
          id = refundRows(b.trackingNumber)[0].id;
          fingerprint();
        });

        await test.step('tab 2 (still showing the button) submits another reason: 200 with tab 1\'s request, the dialog closes, the stale alert shows', async () => {
          await two.open();
          const view = await expectAccountRefundAnswer(await two.submit(reasonTwo), b, {
            paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason: reasonOne, requestedAt },
          });
          expect(view.refund!.requestedAt === requestedAt, 'the same request').toBe(true);
          await expect(two.dialog).toBeHidden();
          await expect(two.staleAlert).toBeVisible();
          await expect(two.chipRequested).toBeVisible();
          await expect(two.yourReason(reasonOne)).toBeVisible();
          await expect(two.main).not.toContainText(reasonTwo);
          fingerprint();
        });

        await test.step('tab 3 submits the byte-identical reason: success with no alert', async () => {
          await three.open();
          await expectAccountRefundAnswer(await three.submit(reasonOne), b, {
            paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason: reasonOne, requestedAt },
          });
          await expect(three.dialog).toBeHidden();
          await expect(three.chipRequested).toBeVisible();
          await expect(three.staleAlert, 'a repeat of the same reason is silent').toHaveCount(0);
          fingerprint();
        });

        await test.step('an API submit with another reason returns the same request', async () => {
          await accountSender(kSession)(b, reasonThree, {
            paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason: reasonOne, requestedAt },
          });
          fingerprint();
        });

        await test.step('M approves P through the API; a further submit returns the APPROVED request', async () => {
          await expectStaffDetailResponse(await refundApi(mSession).review(b.orderId, reviewBody({
            version: orderVersion(b.trackingNumber), outcome: 'APPROVE', amount: payable, reason: syntheticDecisionReason(),
          })), storedOrderOf(b.trackingNumber), {
            id: b.orderId, version: orderVersion(b.trackingNumber),
            payment: collectedPayment(payable, {
              openRefund: payable, refundable: '0.00',
              refunds: [{ source: 'CUSTOMER', state: 'APPROVED', requestedAmount: payable, approvedAmount: payable,
                decidedBy: m.user.username }],
            }),
          });
          await accountSender(kSession)(b, reasonThree, {
            paid: payable, canRequestRefund: false, refund: { state: 'APPROVED', amount: payable, reason: reasonOne, requestedAt },
          });
          fingerprint();
        });

        await test.step('one row with the same id; the version moved by 2; one REFUND_REQUESTED; no money moved', async () => {
          const rows = refundRows(b.trackingNumber);
          expectSame(rows.map((row) => row.id), [id], 'one request, its id unchanged');
          expectSame(rows.map((row) => row.state), ['APPROVED'], 'approved');
          expect(orderVersion(b.trackingNumber), 'submit and approve each bump the version once').toBe(before.version + 2);
          expectSame(refundEventCounts(b.trackingNumber), { REFUND_REQUESTED: 1, REFUND_APPROVED: 1 }, 'one request notice');
        });
      } finally {
        await kPage.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-35-11 wrong owners, wrong roles and revoked credentials', () => {
  test('E2E-35-11 L, signed-out callers, K, D1, a regenerated guest password and a demoted Moderator decide nothing; A decides once',
    t6('@security', '@cross-03-35', '@cross-08-35', '@cross-45-35'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Refund authority');
      const k = await registerThroughApi(api);
      const l = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const owner = await apiSuperAdmin(api);
      const m2 = await apiStaff(api, 'MODERATOR');
      const adm = await staffContext(browser, 'admin');
      const kSession = await ApiSession.signIn(k);
      const lSession = await ApiSession.signIn(l);
      const a = await refundableOrder(m2.session, await plainOrder(api, k, products), d1);
      const payable = a.amount;
      const reason = syntheticRefundReason();
      await accountSender(kSession)(a, reason, {
        paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason },
      });
      const g = await guestReviewOrder(playwright, 'plain', products);
      const gCollected = await refundableOrder(m2.session, g, d1);
      const pending = collectedPayment(payable, { openRefund: payable, refundable: '0.00', refunds: [pendingCustomer(payable, reason)] });
      const body = (version: number) => JSON.stringify(reviewBody({
        version, outcome: 'APPROVE', amount: payable, reason: syntheticDecisionReason(),
      }));
      const before = untouched(a.trackingNumber);
      const m2Id = (await findUser(owner.session, m2.user.username)).id;
      const lPage = await userContext(browser, l);
      try {
        await test.step('(1) L opens A: the same not-found view as a random id; L\'s submit answers the same 404 and creates nothing', async () => {
          const missing = detailResponseWhere(lPage.page);
          await lPage.page.goto(`/account/orders/${randomUUID()}`);
          expect((await missing).status(), 'a random id answers 404').toBe(404);
          const random = await lPage.page.getByRole('main').innerText();
          const foreign = detailResponseWhere(lPage.page);
          await lPage.page.goto(`/account/orders/${a.orderId}`);
          expect((await foreign).status(), 'a foreign Order answers 404').toBe(404);
          expect(await lPage.page.getByRole('main').innerText(), 'the same not-found view as a random id').toBe(random);
          const own = await refundApi(lSession).submit(a.orderId, submitBody({ reason: syntheticRefundReason() }));
          const unknown = await refundApi(lSession).submit(randomUUID(), submitBody({ reason: syntheticRefundReason() }));
          await expectError(own, 404, 'NOT_FOUND');
          await expectError(unknown, 404, 'NOT_FOUND');
          const strip = async (response: typeof own) => {
            const { requestId, ...rest } = await response.json() as Record<string, unknown>;
            expect(typeof requestId, 'a correlation id').toBe('string');
            return rest;
          };
          expectSame(await strip(own), await strip(unknown), 'identical bodies apart from requestId');
          expectSame(untouched(a.trackingNumber), before, 'nothing was created');
        });

        await test.step('(2) signed out: /staff/orders goes to sign-in and the review answers 401', async () => {
          const context = await browser.newContext({ baseURL: frontendUrl });
          try {
            const page = await context.newPage();
            const staffCalls: string[] = [];
            page.on('request', (request) => {
              if (new URL(request.url()).pathname.startsWith(staffOrderRoutes.queue)) staffCalls.push(request.method());
            });
            await page.goto(staffOrderRoutes.queuePage);
            await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
            expect(staffCalls, 'no staff request while signed out').toEqual([]);
          } finally {
            await context.close();
          }
          await expectStaffError(await refundApi(m2.session).raw('POST', refundRoutes.review(a.orderId),
            body(orderVersion(a.trackingNumber)), json, null), 401, 'AUTHENTICATION_REQUIRED');
          await expectStaffError(await refundApi(m2.session).raw('POST', refundRoutes.review(a.orderId),
            body(orderVersion(a.trackingNumber)), { ...json, Authorization: 'Bearer not-a-token' }, null), 401, 'AUTHENTICATION_REQUIRED');
          expectSame(untouched(a.trackingNumber), before, 'nothing was decided');
        });

        await test.step('(3) K and D1 are sent away from /staff/orders and the API answers 403', async () => {
          for (const [user, who] of [[k, 'the Customer'], [d1.user, 'the DeliveryPerson']] as const) {
            const visitor = await userContext(browser, user, null);
            try {
              const staffCalls: string[] = [];
              visitor.page.on('request', (request) => {
                if (new URL(request.url()).pathname.startsWith(staffOrderRoutes.queue)) staffCalls.push(request.method());
              });
              await expect(visitor.page, `${who} is signed in`).not.toHaveURL(/\/sign-in/);
              await visitor.page.goto(staffOrderRoutes.queuePage);
              await expect(visitor.page, `${who} is sent to the account page`).toHaveURL('/account');
              expect(staffCalls, `no staff request for ${who}`).toEqual([]);
            } finally {
              await visitor.context.close();
            }
          }
          for (const session of [kSession, d1.session]) {
            await expectStaffError(await refundApi(session).review(a.orderId, JSON.parse(body(orderVersion(a.trackingNumber)))),
              403, 'ACCESS_DENIED');
          }
          expectSame(untouched(a.trackingNumber), before, 'nothing was decided');
        });

        await test.step('(4) M2 regenerates G\'s password: the guest\'s old page cannot submit and sees the access-ended notice', async () => {
          const guest = await browser.newContext({ baseURL: frontendUrl });
          try {
            const page = await guest.newPage();
            const ui = refundRequestUi(page);
            await settledGoto(page, guestTrackingRoutes.formPage);
            await trackWithRefund(page, g, { paid: gCollected.amount, canRequestRefund: true });
            await ui.open();
            await ui.type(syntheticRefundReason());
            await regenerateFresh(m2.session, g.orderId, 1);
            const statuses: number[] = [];
            page.on('response', (response) => {
              if (isRefundSubmitRequest(new URL(response.url()), response.request().method())) statuses.push(response.status());
            });
            await ui.submitButton.click();
            await expectAccessNotice(page);
            expect(statuses.length > 0 && statuses.every((status) => status === 401), 'every submit answer is 401').toBe(true);
            expect(refundRows(g.trackingNumber).length, 'no row').toBe(0);
          } finally {
            await guest.close();
          }
        });

        const m2Page = await userContext(browser, m2.user, null);
        const m2Refund = staffRefundUi(m2Page.page);
        let demoted = false;
        try {
          await test.step('(5) M2 opens Review refund and chooses Approve; the Super Admin demotes M2; the decision answers 401 and goes to sign-in', async () => {
            await openCollectionDetail(m2Page.page, a, pending);
            await m2Refund.openReview();
            await m2Refund.fillReview({ outcome: 'APPROVE', amount: payable, reason: syntheticDecisionReason() });
            await changeRole(owner.session, m2Id, 'CUSTOMER', (await readUserRoles(owner.session, m2Id)).rolesVersion);
            demoted = true;
            const statuses: number[] = [];
            m2Page.page.on('response', (response) => {
              if (isRefundReviewRequest(new URL(response.url()), response.request().method())) statuses.push(response.status());
            });
            await m2Refund.primary.click();
            await expect(m2Page.page, 'the revoked session goes to sign-in').toHaveURL(/\/sign-in(?:\?|$)/);
            expect(statuses.length > 0 && statuses.every((status) => status === 401), 'every review answer is 401, not 403').toBe(true);
            expectSame(refundRows(a.trackingNumber).map((row) => row.state), ['PENDING_REVIEW'], 'still pending');
          });
        } finally {
          if (demoted) await changeRole(owner.session, m2Id, 'MODERATOR', (await readUserRoles(owner.session, m2Id)).rolesVersion);
          await m2Page.context.close();
        }

        await test.step('(6) A approves once: one decision by A', async () => {
          const refund = staffRefundUi(adm.page);
          await openCollectionDetail(adm.page, a, pending);
          await refund.openReview();
          await refund.fillReview({ outcome: 'APPROVE', amount: payable, reason: syntheticDecisionReason() });
          const answered = reviewResponseWhere(adm.page);
          await refund.approveButton(payable).click();
          expect((await answered).status(), 'A\'s decision is accepted').toBe(200);
          expectSame(refundRows(a.trackingNumber).map((row) => [row.state, row.decidedBy]), [['APPROVED', adm.user.username]],
            'one decision, by A');
        });
      } finally {
        await lPage.context.close();
        await adm.context.close();
        await owner.session.dispose();
      }
    });
});

test.describe('E2E-35-12 two staff: the stale page cannot decide again', () => {
  test('E2E-35-12 A approves; M\'s stale Reject answers 409, the page reloads with the stale alert and A\'s approval; one decision',
    t6('@concurrency', '@cross-34-35'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Refund stale');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const a = await staffContext(browser, 'admin');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      const o = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
      const payable = o.amount;
      const reason = syntheticRefundReason();
      await accountSender(kSession)(o, reason, { paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason } });
      const pending = collectedPayment(payable, { openRefund: payable, refundable: '0.00', refunds: [pendingCustomer(payable, reason)] });
      const [mRefund, aRefund] = [staffRefundUi(m.page), staffRefundUi(a.page)];
      try {
        await openCollectionDetail(m.page, o, pending);
        await openCollectionDetail(a.page, o, pending);
        await mRefund.openReview();
        await aRefund.openReview();

        await test.step('A chooses Approve, types the amount and a reason and approves', async () => {
          await aRefund.fillReview({ outcome: 'APPROVE', amount: payable, reason: syntheticDecisionReason() });
          const answered = reviewResponseWhere(a.page);
          await aRefund.approveButton(payable).click();
          expect((await answered).status(), 'A\'s decision is accepted').toBe(200);
        });

        await test.step('M\'s stale page rejects with a reason: 409, the page reloads with the stale alert and A\'s approval', async () => {
          await mRefund.fillReview({ outcome: 'REJECT', reason: syntheticDecisionReason() });
          const answered = reviewResponseWhere(m.page);
          const reloaded = answeredWhere(m.page, (url, method) => method === 'GET'
            && url.pathname === staffOrderRoutes.detail(o.orderId));
          await mRefund.rejectButton.click();
          expect((await answered).status(), 'the stale decision is refused').toBe(409);
          await reloaded;
          await expect(mRefund.stale).toBeVisible();
          await expect(mRefund.dialog, 'the dialog closed on 409').toBeHidden();
          await expect(mRefund.refundChip(refundCopy.chipApprovedStaff)).toBeVisible();
          await expect(mRefund.reviewButton).toHaveCount(0);
          await expect(mRefund.main).toContainText(a.user.username);
        });

        await test.step('the database holds one decision, A\'s', async () => {
          expectSame(refundRows(o.trackingNumber).map((row) => [row.state, row.decidedBy]), [['APPROVED', a.user.username]],
            'one approval by A');
          expectSame(refundEventCounts(o.trackingNumber), { REFUND_REQUESTED: 1, REFUND_APPROVED: 1 }, 'no rejection notice');
        });
      } finally {
        await a.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-35-13 double submit, lost answers and a stale page', () => {
  test('E2E-35-13 one request per press, lost and failed submits recover, a lost decision says it went through, a voided Order refuses',
    t6('@recovery'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Refund recovery');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      const [b1, b2, b3, b4, b5] = [
        await refundableOrder(mSession, await plainOrder(api, k, products), d1),
        await refundableOrder(mSession, await plainOrder(api, k, products), d1),
        await refundableOrder(mSession, await plainOrder(api, k, products), d1),
        await refundableOrder(mSession, await plainOrder(api, k, products), d1),
        await refundableOrder(mSession, await plainOrder(api, k, products), d1),
      ];
      const kPage = await userContext(browser, k, null);
      const ui = refundRequestUi(kPage.page);
      const commands = countRefundCommands(kPage.page);
      const refund = staffRefundUi(m.page);
      const mCommands = countRefundCommands(m.page);
      try {
        await test.step('(a) a held submit disables the button; a double press sends one request and writes one row', async () => {
          await openCustomerOrder(kPage.page, b1, { paid: b1.amount, canRequestRefund: true });
          const release = await holdNext(kPage.page, isRefundSubmitRequest);
          await ui.open();
          await ui.type(syntheticRefundReason());
          const sent = kPage.page.waitForRequest((request) => isRefundSubmitRequest(new URL(request.url()), request.method()));
          await ui.submitButton.dblclick();
          await sent;
          await expect(ui.submitButton, 'disabled while held').toBeDisabled();
          release();
          await expect(ui.chipRequested).toBeVisible();
          await expect.poll(() => commands.sent('submit'), 'one submit request').toBe(1);
          expect(refundRows(b1.trackingNumber).length, 'one row').toBe(1);
          await kPage.page.unrouteAll({ behavior: 'ignoreErrors' });
        });

        await test.step('(b) a lost answer: the dialog stays open with an alert; Submit again succeeds with one row and one notice', async () => {
          await openCustomerOrder(kPage.page, b2, { paid: b2.amount, canRequestRefund: true });
          const answers = await loseFirstResponse(kPage.page, isRefundSubmitRequest);
          await ui.open();
          await ui.type(syntheticRefundReason());
          await ui.submitButton.click();
          await expect(ui.dialogAlerts.first()).toBeVisible();
          await expect(ui.dialog, 'the dialog stays open').toBeVisible();
          await expect(ui.submitButton, 'Submit stays enabled').toBeEnabled();
          expect(answers.map((answer) => answer.status), 'the server answered once').toEqual([200]);
          await ui.submitButton.click();
          await expect(ui.chipRequested).toBeVisible();
          await expect(ui.dialog).toBeHidden();
          await expect.poll(() => commands.sent('submit'), 'two POSTs in all for this step').toBe(3);
          expect(refundRows(b2.trackingNumber).length, 'one row').toBe(1);
          expectSame(refundEventCounts(b2.trackingNumber), { REFUND_REQUESTED: 1 }, 'one notice');
          await kPage.page.unrouteAll({ behavior: 'ignoreErrors' });
        });

        await test.step('(c) a submit that fails before the server stores nothing; Submit again stores once', async () => {
          await openCustomerOrder(kPage.page, b3, { paid: b3.amount, canRequestRefund: true });
          const release = await holdNext(kPage.page, isRefundSubmitRequest);
          await ui.open();
          await ui.type(syntheticRefundReason());
          await ui.submitButton.click();
          release(true);
          await expect(ui.dialogAlerts.first()).toBeVisible();
          await expect(ui.submitButton).toBeEnabled();
          expect(refundRows(b3.trackingNumber).length, 'nothing stored').toBe(0);
          await kPage.page.unrouteAll({ behavior: 'ignoreErrors' });
          await ui.submitButton.click();
          await expect(ui.chipRequested).toBeVisible();
          expect(refundRows(b3.trackingNumber).length, 'stored once').toBe(1);
        });

        await test.step('(d) a lost decision answer: the detail reloads, "Your decision went through.", one POST, one decision', async () => {
          const reason = syntheticRefundReason();
          await accountSender(kSession)(b4, reason, { paid: b4.amount, canRequestRefund: false, refund: { state: 'REQUESTED', reason } });
          await openCollectionDetail(m.page, b4, collectedPayment(b4.amount, {
            openRefund: b4.amount, refundable: '0.00', refunds: [pendingCustomer(b4.amount, reason)],
          }));
          const answers = await loseFirstResponse(m.page, isRefundReviewRequest);
          await refund.openReview();
          await refund.fillReview({ outcome: 'APPROVE', amount: b4.amount, reason: syntheticDecisionReason() });
          const reread = staffDetailResponseWhere(m.page);
          await refund.primary.click();
          await expectStaffDetailResponse(await reread, storedOrderOf(b4.trackingNumber), {
            id: b4.orderId, version: orderVersion(b4.trackingNumber),
            payment: collectedPayment(b4.amount, {
              openRefund: b4.amount, refundable: '0.00',
              refunds: [{ source: 'CUSTOMER', state: 'APPROVED', requestedAmount: b4.amount, approvedAmount: b4.amount,
                decidedBy: m.user.username }],
            }),
          });
          await expect(refund.wentThroughAlert).toBeVisible();
          await expect(refund.dialog).toBeHidden();
          expect(answers.map((answer) => answer.status), 'the server answered once').toEqual([200]);
          await expect.poll(() => mCommands.sent('review'), 'exactly one review POST').toBe(1);
          expectSame(refundRows(b4.trackingNumber).map((row) => [row.state, row.decidedBy]), [['APPROVED', m.user.username]],
            'one decision, M\'s');
          await m.page.unrouteAll({ behavior: 'ignoreErrors' });
        });

        await test.step('(e) K\'s dialog is open when M voids the collection: Submit answers 409, the page reloads with no Paid row and no button', async () => {
          await openCustomerOrder(kPage.page, b5, { paid: b5.amount, canRequestRefund: true });
          await ui.open();
          await ui.type(syntheticRefundReason());
          await expectCollectionAnswer(await collectionApi(mSession).void(b5.orderId, voidBody({
            version: orderVersion(b5.trackingNumber), reason: syntheticVoidReason(),
          })), b5, { entries: 1, voided: 1, refund: refundCheck({ refundable: '0.00' }) });
          const answered = submitResponseWhere(kPage.page);
          const reread = detailResponseWhere(kPage.page);
          await ui.submitButton.click();
          expect((await answered).status(), 'the stale submit is refused').toBe(409);
          await reread;
          await expect(ui.staleAlert).toBeVisible();
          await ui.expectNoPaid();
          await expect(ui.requestButton).toHaveCount(0);
          expect(refundRows(b5.trackingNumber).length, 'no row').toBe(0);
        });
      } finally {
        await kPage.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-35-14 reasons and money stay private', () => {
  test('E2E-35-14 reasons and log-secret amounts stay out of URLs, titles, storage, console and logs; markup renders as text',
    t6('@security'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const logOffset = statSync(apiLogPath).size;
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Refund privacy', { flagged: '26.00', plain: '250.00' });
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const [ra, rg, re] = [
        syntheticRecipient({ addressLine: `${injection.categoryName} Road 7` }), syntheticRecipient(), syntheticRecipient(),
      ];
      const customerReason = `${injection.categoryName} ${syntheticRefundReason()}`;
      const guestReason = `${injection.categoryName} ${syntheticRefundReason()}`;
      const staffReason = `${injection.categoryName} ${syntheticDecisionReason()}`;
      const rejectReason = `${injection.categoryName} ${syntheticDecisionReason()}`;
      const a = await refundableOrder(mSession, await plainOrder(api, k, products, ra), d1);
      const gPlaced = await guestReviewOrder(playwright, 'plain', products, rg);
      const g = await refundableOrder(mSession, gPlaced, d1);
      const payableA = logSecretAmount(a.amount);
      const payableG = logSecretAmount(g.amount);
      const withExcess = logSecretAmount(moneySum(payableA, logExcess));
      const e = await refundableOrder(mSession, await plainOrder(api, k, products, re), d1, { amount: withExcess, note: 'Synthetic: counted twice' });
      const kPage = await userContext(browser, k, null);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      const gPage = await guest.newPage();
      const staffRecorded = recordPage(m.page);
      const customerRecorded = recordPage(kPage.page);
      const guestRecorded = recordPage(gPage);
      const caching = recordOrderCaching([m.context, kPage.context, guest]);
      const staffWatch = watchForInjection(m.page);
      const customerWatch = watchForInjection(kPage.page);
      const guestWatch = watchForInjection(gPage);
      const refund = staffRefundUi(m.page);
      const ui = refundRequestUi(kPage.page);
      const guestUi = refundRequestUi(gPage);
      const titles: string[] = [];
      const stored: string[] = [];
      try {
        let requestId = '';
        await test.step('K and the guest submit markup reasons; the pages show them as literal text', async () => {
          await openCustomerOrder(kPage.page, a, { paid: payableA, canRequestRefund: true });
          await ui.open();
          const submitted = await ui.submit(customerReason);
          requestId = submitted.headers()['x-request-id'] ?? '';
          expect(submitted.headers()['cache-control'], 'the submit answer is no-store').toMatch(/no-store/);
          await expect(ui.yourReason(customerReason)).toBeVisible();
          titles.push(await kPage.page.title());
          stored.push(await storedText(kPage.page));
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          await trackWithRefund(gPage, gPlaced, { paid: payableG, canRequestRefund: true });
          await guestUi.open();
          await guestUi.submit(guestReason);
          await expect(guestUi.yourReason(guestReason)).toBeVisible();
          titles.push(await gPage.title());
          stored.push(await storedText(gPage));
          await customerWatch.assertInert();
          await guestWatch.assertInert();
        });

        await test.step('M approves A and rejects G with markup reasons; the staff detail shows them as text', async () => {
          await openCollectionDetail(m.page, a, collectedPayment(payableA, {
            openRefund: payableA, refundable: '0.00', refunds: [pendingCustomer(payableA, customerReason)],
          }));
          await expect(refund.reasonText(customerReason)).toBeVisible();
          await refund.openReview();
          await refund.fillReview({ outcome: 'APPROVE', amount: payableA, reason: staffReason });
          const approved = reviewResponseWhere(m.page);
          await refund.approveButton(payableA).click();
          expect((await approved).headers()['cache-control'], 'the review answer is no-store').toMatch(/no-store/);
          await expect(refund.main).toContainText(staffReason);
          titles.push(await m.page.title());
          stored.push(await storedText(m.page));
          await openCollectionDetail(m.page, g, collectedPayment(payableG, {
            openRefund: payableG, refundable: '0.00', refunds: [pendingCustomer(payableG, guestReason)],
          }));
          await refund.openReview();
          await refund.fillReview({ outcome: 'REJECT', reason: rejectReason });
          const rejected = reviewResponseWhere(m.page);
          await refund.rejectButton.click();
          expect((await rejected).status(), 'the rejection is accepted').toBe(200);
          await staffWatch.assertInert();
        });

        await test.step('the guest sees the rejection reason as text; E\'s excess request shows to K and to M', async () => {
          await reloadGuestOrder(gPage, gPlaced, {
            paid: payableG, canRequestRefund: true, refund: { state: 'REJECTED', reason: guestReason, decisionReason: rejectReason },
          });
          await expect(guestUi.ourReason(rejectReason)).toBeVisible();
          titles.push(await gPage.title());
          stored.push(await storedText(gPage));
          await openCustomerOrder(kPage.page, e, {
            paid: withExcess, canRequestRefund: false, refund: { state: 'REQUESTED', reason: null },
          });
          await expect(ui.chipRequested).toBeVisible();
          await openCollectionDetail(m.page, e, collectedPaymentExpectation(payableA, withExcess));
          await staffWatch.assertInert();
          await customerWatch.assertInert();
          await guestWatch.assertInert();
        });

        const values = [a.trackingNumber, g.trackingNumber, e.trackingNumber, ra.recipientName, ra.mobile, ra.addressLine,
          rg.recipientName, rg.mobile, rg.addressLine, re.recipientName, gPlaced.password, k.email, customerReason, guestReason,
          staffReason, rejectReason, payableA, payableG, logExcess, withExcess].flatMap(encodedForms);
        await test.step('no value in a URL, title, stored text or console line', async () => {
          await staffRecorded.settled();
          await customerRecorded.settled();
          await guestRecorded.settled();
          const urls = [...staffRecorded.urls, ...customerRecorded.urls, ...guestRecorded.urls].join('\n');
          expect(holdsAny(urls, values), 'no value in a URL').toBe(false);
          expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
          expect(holdsAny(stored.join('\n'), values), 'no value in storage or cookies').toBe(false);
          expect(holdsAny([...staffRecorded.console, ...customerRecorded.console, ...guestRecorded.console].join('\n'), values),
            'no value in the console').toBe(false);
        });

        await test.step('every Order answer is no-store; the API log holds the status line and none of the values', async () => {
          expect(caching.length > 0, 'positive control: Order reads were recorded').toBe(true);
          for (const answer of caching) {
            expect(answer.cacheControl, `an ${answer.path.match(orderAnswer)?.[1]} answer is no-store`).toBe('no-store');
          }
          let slice = '';
          await expect.poll(() => {
            slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
            return hasStatusLog(slice, requestId, 200);
          }, { message: 'the API log has the submit status line', timeout: 10_000 }).toBe(true);
          expect(holdsAny(slice, values), 'the log holds no Order value, password, reason or log-secret amount').toBe(false);
        });
      } finally {
        await guest.close();
        await kPage.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-35-15 staff who placed the Order see the line, not the action', () => {
  test('E2E-35-15 S sees "Another staff member must decide" and no Review refund; the API answers 403; M decides',
    t6('@security', '@cross-08-35', '@cross-34-35'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Refund own order');
      const s = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const o = await refundableOrder(mSession, await plainOrder(api, s.user, products), d1);
      const payable = o.amount;
      const reason = syntheticRefundReason();
      await accountSender(s.session)(o, reason, { paid: payable, canRequestRefund: false, refund: { state: 'REQUESTED', reason } });
      const before = untouched(o.trackingNumber);
      const own = collectedPayment(payable, {
        openRefund: payable, refundable: '0.00', ownOrder: true, refunds: [pendingCustomer(payable, reason)],
      });
      const sPage = await userContext(browser, s.user, null);
      const sRefund = staffRefundUi(sPage.page);
      const mRefund = staffRefundUi(m.page);
      try {
        await test.step('(1) S selects Refunds, shows O\'s row and opens it: the pending entry and the muted line, no Review refund', async () => {
          const queue = queueUi(sPage.page);
          await queue.load(() => settledGoto(sPage.page, staffOrderRoutes.queuePage));
          await queue.selectTab('REFUNDS');
          await showRefundRow(sPage.page, s.session, o.trackingNumber);
          const opened = staffDetailResponseWhere(sPage.page);
          await queue.rowLink(o.trackingNumber).click();
          await expectStaffDetailResponse(await opened, storedOrderOf(o.trackingNumber), {
            id: o.orderId, version: orderVersion(o.trackingNumber), payment: own,
          });
          await expect(sRefund.sourceLabel('CUSTOMER')).toBeVisible();
          await expect(sRefund.ownOrderLine).toBeVisible();
          await expect(sRefund.anyReview, 'no Review refund control').toHaveCount(0);
          await expect(sPage.page.getByRole('alert').filter({ hasText: refundCopy.ownOrderLine }), 'the line is text, not an alert')
            .toHaveCount(0);
          await openCollectionDetail(sPage.page, o, own, { reload: true });
          await expect(sRefund.ownOrderLine).toBeVisible();
          await expect(sRefund.anyReview, 'no Review refund control after a reload').toHaveCount(0);
        });

        await test.step('(2) S\'s crafted approve and D1\'s review answer the same 403 and change nothing', async () => {
          const request = () => reviewBody({
            version: orderVersion(o.trackingNumber), outcome: 'APPROVE', amount: payable, reason: syntheticDecisionReason(),
          });
          const [fromS, fromD] = [await refundApi(s.session).review(o.orderId, request()),
            await refundApi(d1.session).review(o.orderId, request())];
          await expectStaffError(fromS, 403, 'ACCESS_DENIED');
          await expectStaffError(fromD, 403, 'ACCESS_DENIED');
          const strip = async (response: typeof fromS) => {
            const { requestId, ...rest } = await response.json() as Record<string, unknown>;
            expect(typeof requestId, 'a correlation id').toBe('string');
            return rest;
          };
          expectSame(await strip(fromS), await strip(fromD), 'S\'s body equals D1\'s apart from requestId');
          expectSame(untouched(o.trackingNumber), before, 'nothing was decided');
        });

        await test.step('(3) M opens O, sees Review refund and approves P; O leaves the Refunds tab', async () => {
          await openCollectionDetail(m.page, o, collectedPayment(payable, {
            openRefund: payable, refundable: '0.00', ownOrder: false, refunds: [pendingCustomer(payable, reason)],
          }));
          await expect(mRefund.reviewButton).toBeVisible();
          await expect(mRefund.ownOrderLine).toHaveCount(0);
          await mRefund.openReview();
          await mRefund.fillReview({ outcome: 'APPROVE', amount: payable, reason: syntheticDecisionReason() });
          const answered = reviewResponseWhere(m.page);
          await mRefund.approveButton(payable).click();
          expect((await answered).status(), 'M\'s decision is accepted').toBe(200);
          expect(await findRefund(mSession, o.trackingNumber), 'decided: gone from Refunds').toBeNull();
        });

        await test.step('(4) S reloads: the Approved entry by M, no Review refund, no Record refund sent and the own-Order line (the approval is still open)', async () => {
          await openCollectionDetail(sPage.page, o, collectedPayment(payable, {
            openRefund: payable, refundable: '0.00', ownOrder: true,
            refunds: [{ source: 'CUSTOMER', state: 'APPROVED', requestedAmount: payable, approvedAmount: payable,
              decidedBy: m.user.username }],
          }), { reload: true });
          await expect(sRefund.refundChip(refundCopy.chipApprovedStaff)).toBeVisible();
          await expect(sRefund.main).toContainText(m.user.username);
          await expect(sRefund.anyReview).toHaveCount(0);
          // Ticket 36 [Q3]: the line now covers both commands, so it stays while the approval is open, and S cannot record.
          await expect(sRefund.ownOrderLine).toBeVisible();
          await expect(recordRefundUi(sPage.page).anyRecord, 'S cannot record a refund on their own Order').toHaveCount(0);
        });

        await test.step('the database holds one APPROVED row by M, one approval notice and unchanged collected money', async () => {
          expectSame(refundRows(o.trackingNumber).map((row) => [row.state, row.decidedBy]), [['APPROVED', m.user.username]],
            'one approval, by M');
          expectSame(refundEventCounts(o.trackingNumber), { REFUND_REQUESTED: 1, REFUND_APPROVED: 1 }, 'the refund events');
          expectSame(collectedMoney(o.trackingNumber), before.money, 'collected money is unchanged');
        });
      } finally {
        await sPage.context.close();
        await m.context.close();
        await s.session.dispose();
      }
    });
});
