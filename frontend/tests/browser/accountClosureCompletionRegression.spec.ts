import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Browser, BrowserContext, Locator, Page, Response } from '@playwright/test';
import {
  activeSessionCountById, closeInPage, closureApi, closureCopy, closureRoutes, closureStateById, closureUi,
  completionAudits, controlAccountClosed, countClosureCalls, expectAddressesClosing, expectClosedAnswer, expectCompleted,
  expectFieldError, expectProfileClosing, historyFixture, holdNextClosure, isClosureRequest, openClosure, removedAfterCompletion,
  removedData, reopenClosure, requestedClosure, userIdOf, type FixtureContext,
} from './accountClosureSupport';
import {
  expectRecoveryError, loseFirstResponse, newPassword, otherCode, recordCheck, recordPage, recoverForm, recoveryOverview,
  storedText,
} from './accountRecoverySupport';
import { storedAddresses } from './addressSupport';
import { ApiSession } from './apiSession';
import { accountCartApi, storedQuantities, test, waitForHydration } from './cartSupport';
import { expect, staffContext } from './catalogSupport';
import {
  collectedExpectation, collectionRows, collectionUi, expectCollectionAnswer, moneySum, openCollectionDetail,
  syntheticCollectionNote, syntheticVoidReason,
} from './codCollectionSupport';
import { deliveredOrder } from './deliveryOutcomeSupport';
import { settledGoto, userContext } from './dispatchSupport';
import { plainOrder, type FixtureOrder } from './manualReviewSupport';
import { failedListTrackingNumbers, messageUi, openOrderWithMessages, statusLabels } from './notificationFailuresSupport';
import { holdsAny } from './orderHistorySupport';
import { encodedForms, storedProfile, syntheticFullName, urlScanText } from './profileSupport';
import {
  pendingExcess, recordRefundUi, recordedRows, refundCheck, reviewResponseWhere, staffRefundUi, syntheticDecisionReason,
  syntheticRefundReference,
} from './refundSupport';
import { copyText } from './searchSupport';
import { expectStaffDetailResponse, orderVersion, storedOrderOf } from './staffOrdersSupport';
import { completeLogLines, watchForInjection } from './storefrontSupport';
import { registerThroughApi, signIn, type Customer } from './support';
import { apiLogPath, apiUrl, closureSweepVariable, frontendUrl } from './testApi';

/**
 * Ticket 47 T6 regression, security and recovery specs (E2E-47-10 to 13). After completion the username is
 * `closed:<hex of the id>`, so every reader a case uses after the request is keyed by the id read **before** it
 * (`userIdOf` / the fixture's `userId`). Every refusal ("still waiting", sign-in denied, no profile found, recovery
 * refused) is paired with an accepted command, a live control account or a completing control account in the same
 * test; no password, Tracking Number, mobile, email, name, address or id is written to a title or message; the copy is
 * read through `closureCopy`, never typed. E2E-47-10a is a `@t47-sweep` case: it is skipped without
 * `MEDI_WISH_TEST_CLOSURE_SWEEP` and runs in the sweep invocation only (e2e plan section 4). Every other case runs with the
 * sweep off.
 *
 * Written test-first on 2026-12-19. Before the feature each case fails at its first positive control: E1 answers
 * `CLOSURE_REQUESTED` (never `CLOSED`) and no browser lands on the home page with the closed notice.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t47', '@t47-T6', ...extra] });

const closureAnswer = /^\/api\/user\/me\/closure$/;
const signInPage = /\/sign-in/;

/** `adminUsers.notFound` of `messages/en.json` (the Admin pages' not-found alert); a missing key fails the first read. */
const englishMessages = JSON.parse(readFileSync(path.join(import.meta.dirname, '../../messages/en.json'), 'utf8')) as
  { adminUsers?: { notFound?: string } };
function adminNotFoundCopy(): string {
  const text = englishMessages.adminUsers?.notFound;
  if (typeof text !== 'string' || text === '') throw new Error('messages/en.json has no adminUsers.notFound');
  return text;
}

/** Local copy of the Ticket 46 recorder: the `Cache-Control` of every closure answer any page of `contexts` receives. */
function recordClosureCaching(contexts: BrowserContext[]): { status: number; cacheControl: string | undefined }[] {
  const answers: { status: number; cacheControl: string | undefined }[] = [];
  for (const context of contexts) {
    context.on('response', (response) => {
      const url = new URL(response.url());
      if (response.request().method() === 'OPTIONS' || url.origin !== apiUrl || !closureAnswer.test(url.pathname)) return;
      answers.push({ status: response.status(), cacheControl: response.headers()['cache-control'] });
    });
  }
  return answers;
}

function required<T>(value: T | null, what: string): T {
  if (value === null) throw new Error(`the fixture has no ${what}`);
  return value;
}

/** Whether the synthetic `username` still has a `users` row (a boolean: the helper's error text names the username). */
function profileExists(username: string): boolean {
  try {
    storedProfile(username);
    return true;
  } catch {
    return false;
  }
}

/** E2E-47-01's journey up to the answer: K signs in, opens the closure page and presses with the password. */
async function closeInPages(page: Page, k: Customer): Promise<Response> {
  await openClosure(page, k);
  await waitForHydration(closureUi(page).password);
  return closeInPage(page, k.password);
}

/** The closed outcome in the browser: signed out, on `/`, with the closed notice (a `role=status` alert). Returns the notice. */
async function expectLandedClosed(page: Page): Promise<Locator> {
  await expect.poll(() => new URL(page.url()).pathname, { message: 'K lands on the home page' }).toBe('/');
  const notice = page.getByRole('status').filter({ hasText: copyText(closureCopy.accountClosed) });
  await expect(notice, 'the closed notice').toBeVisible();
  return notice;
}

/**
 * The generic refusal at sign-in, paired with a control: `control` (an ACTIVE Customer) signs in and lands on
 * `/account`, then `closed` is refused with `errors.authenticationFailed` and stays on the sign-in page.
 */
async function expectSignInRefused(browser: Browser, closed: Customer, control: Customer): Promise<void> {
  const live = await userContext(browser, control);
  await live.context.close();
  const context = await browser.newContext({ baseURL: frontendUrl });
  try {
    const page = await context.newPage();
    await signIn(page, closed.username, closed.password);
    await expect(page.getByRole('alert').filter({ hasText: copyText(closureCopy.authenticationFailed) })).toBeVisible();
    await expect(page, 'a refused sign-in stays on the sign-in page').toHaveURL(signInPage);
  } finally {
    await context.close();
  }
}

/** A staff member's signed-in browser, as `staffContext` returns it. */
type Staff = { context: BrowserContext; page: Page; user: Customer };

/** The money of E2E-47-11's correction: the Order's payable total, a 4.00 excess and the recorded note. */
type Correction = { payable: string; excess: string; withExcess: string; note: string; decision: string };

function correctionFor(order: FixtureOrder): Correction {
  const payable = storedOrderOf(order.trackingNumber).originalTotal;
  const excess = '4.00';
  return { payable, excess, withExcess: moneySum(payable, excess), note: syntheticCollectionNote(), decision: syntheticDecisionReason() };
}

/**
 * The late correction (E2E-47-11) as M does it in the staff detail: **Void collection**, then **Record cash collected**
 * for the payable total plus the excess with a note. Each answer is checked against the stored Order; an excess request
 * opens. Nothing here touches the closed Customer.
 */
async function voidAndRecordExcess(m: Staff, order: FixtureOrder, plan: Correction): Promise<void> {
  const collection = collectionUi(m.page);
  // The settled fixture Order is COLLECTED for exactly its payable total, so the detail is checked against that.
  await openCollectionDetail(m.page, order, collectedExpectation(plan.payable, plan.payable));
  await collection.openPayment();
  await collection.openVoid();
  await expectCollectionAnswer(await collection.void(syntheticVoidReason()), order,
    { entries: 1, voided: 1, refund: refundCheck({ refundable: '0.00' }) });
  await expect(collection.voidedNotice, 'the void is announced').toBeVisible();
  await collection.openRecord(order.trackingNumber);
  await collection.fillRecord({ amount: plan.withExcess });
  await expectCollectionAnswer(await collection.record({ note: plan.note }), order,
    collectedExpectation(plan.payable, plan.withExcess, {
      entries: 2, voided: 1, actor: m.user.username, note: plan.note,
      refund: refundCheck({ openRefund: plan.excess, refundable: plan.payable, refunds: [pendingExcess(plan.excess)] }),
    }));
  await expect(collection.recordedNotice, 'the new collection is announced').toBeVisible();
  expect(collectionRows(order.trackingNumber).length, 'one voided and one active collection').toBe(2);
}

/** The excess request once M approved it for the whole excess (A5 entry shape). */
function approvedExcess(m: Staff, plan: Correction) {
  return {
    source: 'COLLECTION_EXCESS' as const, state: 'APPROVED' as const, requestedAmount: plan.excess, customerReason: null,
    approvedAmount: plan.excess, decisionReason: plan.decision, decidedBy: m.user.username,
  };
}

/** M approves the excess request for the whole excess in the staff detail; A records the refund as sent. */
async function approveAndRecordExcess(m: Staff, a: Staff, order: FixtureOrder, plan: Correction): Promise<void> {
  const review = staffRefundUi(m.page);
  await openCollectionDetail(m.page, order, collectedExpectation(plan.payable, plan.withExcess, {
    entries: 2, voided: 1,
    refund: refundCheck({ openRefund: plan.excess, refundable: plan.payable, refunds: [pendingExcess(plan.excess)] }),
  }), { reload: true });
  await review.openReview();
  await review.fillReview({ outcome: 'APPROVE', amount: plan.excess, reason: plan.decision });
  const approved = reviewResponseWhere(m.page);
  await review.approveButton(plan.excess).click();
  await expectStaffDetailResponse(await approved, storedOrderOf(order.trackingNumber), {
    id: order.orderId, version: orderVersion(order.trackingNumber),
    payment: collectedExpectation(plan.payable, plan.withExcess, {
      entries: 2, voided: 1,
      refund: refundCheck({
        openRefund: plan.excess, refundable: plan.payable,
        refunds: [approvedExcess(m, plan)],
      }),
    }),
  });

  await openCollectionDetail(a.page, order, collectedExpectation(plan.payable, plan.withExcess, {
    entries: 2, voided: 1,
    refund: refundCheck({ openRefund: plan.excess, refundable: plan.payable, refunds: [approvedExcess(m, plan)] }),
  }));
  const record = recordRefundUi(a.page);
  await record.open();
  const answer = await record.record({ reference: syntheticRefundReference() }, plan.excess);
  expect(answer.status(), 'the refund record is accepted').toBe(200);
  await expect(record.dialog).toBeHidden();
  await expect(record.recordedNotice, 'the refund is announced').toBeVisible();
  expect(recordedRows(order.trackingNumber).length, 'one Refund row').toBe(1);
}

/** What the staff detail shows after the whole correction: the void, the new collection, the excess request and the Refund. */
async function expectCorrectionShown(m: Staff, a: Staff, order: FixtureOrder, plan: Correction): Promise<void> {
  const collection = collectionUi(a.page);
  const refund = staffRefundUi(a.page);
  const record = recordRefundUi(a.page);
  await openCollectionDetail(a.page, order, collectedExpectation(plan.payable, plan.withExcess, {
    entries: 2, voided: 1,
    refund: refundCheck({ refunds: [{ ...approvedExcess(m, plan), state: 'COMPLETED', refund: { amount: plan.excess } }] }),
  }), { reload: true });
  await collection.openPayment();
  await expect(collection.earlier, 'the voided collection is listed under Earlier records').toHaveCount(1);
  await expect(collection.anyEntryLine, 'one active collection entry').toHaveCount(1);
  await expect(refund.sourceLabel('COLLECTION_EXCESS'), 'the excess request is listed').toBeVisible();
  await expect(record.refundedChip.first(), 'the excess request is Refunded').toBeVisible();
}

/** A paired "no profile found" check: the Admin search finds the live `control` and finds nothing for the `closed` username. */
async function expectNoProfileFound(admin: ApiSession, closed: Customer, control: Customer, closedId: string): Promise<void> {
  const search = async (username: string) => {
    const answer = await admin.call('POST', '/api/admin/users/profile-search', { data: { username } });
    expect(answer.status(), 'the Admin profile search answers').toBe(200);
    return ((await answer.json()) as { items: unknown[] }).items.length;
  };
  expect(await search(control.username), 'positive control: the search finds a live Customer').toBe(1);
  expect(await search(closed.username), 'the closed Customer has no profile to find').toBe(0);
  // The old username no longer exists after completion, so the searches above cannot fail by themselves: the by-id read is the check.
  const byId = await admin.call('GET', `/api/admin/users/${closedId}/profile`);
  expect(byId.status(), 'the closed Customer\'s profile detail is refused').toBe(404);
  expect(((await byId.json()) as { code: string }).code, 'with the usual not-found code').toBe('NOT_FOUND');
}

test.describe('E2E-47-10 a terminal parcel with pending money does not delete; a failed notice does not block', () => {
  test('E2E-47-10a K whose only Order is Delivered and uncollected stays closing after a sweep pass ran, with profile and addresses kept',
    t6('@regression', '@t47-sweep', '@cross-26-47', '@cross-41-47', '@cross-42-47', '@cross-52-47'),
    async ({ browser, actors, api, playwright }) => {
      test.skip(!process.env[closureSweepVariable],
        'The sweep opt-in is off: run the @t47-sweep group with MEDI_WISH_TEST_CLOSURE_SWEEP=PT1S');
      test.setTimeout(360_000);
      const context: FixtureContext = { api, actors, playwright };
      // The plan's "K with `uncollected` only" has no shared fixture: build it locally from the history fixture (no Orders)
      // plus one Delivered, uncollected Order. A placement empties the account cart, so it is seeded again afterwards.
      const f = await historyFixture(context, { kinds: [] });
      // The fixture's saved cart would make the placement a `CHECKOUT_CHANGED` 409 (the seed adds lines), so it is emptied first.
      const cart = accountCartApi(api, f.k);
      for (const line of f.cartLines) await cart.remove(line.productId);
      await deliveredOrder(f.mod.session, await plainOrder(api, f.k, f.products), f.d1);
      await cart.seed(f.cartLines);
      const openItems = 1;

      await test.step('K requests the closure: it waits on the one uncollected Order (count 1) and K stays signed in', async () => {
        await requestedClosure({ k: f.k, session: f.session, openItems });
        expect(closureStateById(f.userId).closedAt, 'a waiting account has no closed_at').toBeNull();
      });

      await test.step('a control account that closes by SQL with nothing open is completed by a sweep pass that ran after the request', async () => {
        const control = await controlAccountClosed({ api });
        expect(closureStateById(control).accountState, 'positive control: the pass completed the control account').toBe('CLOSED');
      });

      await test.step('K is still waiting: closing on the closure page, profile and addresses read-only, nothing removed', async () => {
        const k = await userContext(browser, f.k);
        try {
          await expectProfileClosing(k.page);
          await expectAddressesClosing(k.page);
          await reopenClosure(k.page);
          await expect(closureUi(k.page).requested(openItems)).toBeVisible();
        } finally {
          await k.context.close();
        }
        const stored = closureStateById(f.userId);
        expect(stored.accountState, 'K is still CLOSURE_REQUESTED').toBe('CLOSURE_REQUESTED');
        expect(stored.closedAt, 'K has no closed_at').toBeNull();
        const kept = removedData(f.userId);
        expect(kept.hasMobile && kept.hasEmail, 'K keeps the mobile and the email').toBe(true);
        expect(kept.usernameForm, 'K keeps the registered username').toBe('other');
        expect(kept.passwordRetired, 'K keeps the password hash').toBe(false);
        expect(kept.savedAddresses, 'K keeps the saved addresses').toBeGreaterThan(0);
        expect(kept.cartLines, 'K keeps the saved cart').toBeGreaterThan(0);
        expect(removedData(f.userId), 'K is not completed').not.toEqual(removedAfterCompletion);
        expect(completionAudits(f.userId), 'no ACCOUNT_CLOSED audit row').toEqual([]);
      });
    });

  test('E2E-47-10b K whose only Order has a failed notice closes at once and the failed message stays visible to M',
    t6('@regression', '@cross-26-47', '@cross-41-47', '@cross-42-47', '@cross-52-47'),
    async ({ browser, page, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const f = await historyFixture({ api, actors, playwright }, { kinds: ['failedNotice'] });
      const order = required(f.failedNotice, 'failed-notice Order');
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      try {
        await test.step('positive control: the stand-in failure is on the failed list before K closes', async () => {
          expect(await failedListTrackingNumbers(mSession), 'the Order is on the failed list').toContain(order.trackingNumber);
        });

        await test.step('K closes: CLOSED at once (a stored FAILED row does not block), K lands on the home page', async () => {
          await expectClosedAnswer(await closeInPages(page, f.k));
          await expectLandedClosed(page);
          expectCompleted(f.userId);
        });

        await test.step('M still sees the failed message in Customer messages and the Order on the failed list', async () => {
          expect(await failedListTrackingNumbers(mSession), 'the Order stays on the failed list').toContain(order.trackingNumber);
          const messages = messageUi(m.page);
          await openOrderWithMessages(m.page, order);
          await expect(messages.alert, 'the failed-message alert').toBeVisible();
          await messages.open();
          await expect(messages.row('ORDER_PLACED', 'SMS').filter({ hasText: statusLabels.FAILED }),
            'the failed row is listed').toBeVisible();
        });
      } finally {
        await m.context.close();
      }
    });
});

test.describe('E2E-47-11 a late correction after completion recreates nothing', () => {
  test('E2E-47-11 M voids and records again with an excess, M approves and A records the Refund; the closed account stays closed and empty',
    t6('@regression', '@cross-42-47', '@cross-35-47', '@cross-36-47'), async ({ browser, page, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const f = await historyFixture({ api, actors, playwright }, { kinds: ['settled'] });
      const order = required(f.settled, 'settled Order');
      const plan = correctionFor(order);
      const control = await registerThroughApi(api);
      const m = await staffContext(browser, 'moderator');
      const a = await staffContext(browser, 'admin');
      const aSession = await ApiSession.signIn(a.user);
      let closedAt: string | null = null;
      try {
        await test.step('K closes at once (E2E-47-01) and the completion is stored', async () => {
          await expectClosedAnswer(await closeInPages(page, f.k));
          await expectLandedClosed(page);
          closedAt = expectCompleted(f.userId).closedAt;
          expect(closedAt, 'closed_at is set').not.toBeNull();
        });

        await test.step('M voids the collection and records a new one with an excess; M approves and A records the Refund', async () => {
          await voidAndRecordExcess(m, order, plan);
          await approveAndRecordExcess(m, a, order, plan);
        });

        await test.step('the staff detail shows the void, the new collection, the excess request and the recorded Refund', async () => {
          await expectCorrectionShown(m, a, order, plan);
        });

        await test.step('K is still CLOSED with the same closed_at and nothing was recreated', async () => {
          expect(closureStateById(f.userId).closedAt, 'closed_at did not move').toBe(closedAt);
          expect(removedData(f.userId), 'no profile, address, cart or credential came back').toEqual(removedAfterCompletion);
          expect(completionAudits(f.userId).length, 'still one ACCOUNT_CLOSED audit row').toBe(1);
          expect(activeSessionCountById(f.userId), 'no session came back').toBe(0);
        });

        await test.step('K cannot sign in (a live control can) and the Admin search finds no profile (a live control is found)', async () => {
          await expectSignInRefused(browser, f.k, control);
          await expectNoProfileFound(aSession, f.k, control, f.userId);
        });
      } finally {
        await a.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-47-12 double press, lost answer and recovery attempts', () => {
  test('E2E-47-12 a held double press completes once, a lost answer leads to the sign-in page and a closed account cannot be recovered',
    t6('@recovery', '@security', '@cross-07-47'), async ({ browser, page, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const context: FixtureContext = { api, actors, playwright };

      await test.step('(a) a held double press sends one request, completes once and shows the closed copy on the home page', async () => {
        const f = await historyFixture(context, { kinds: [] });
        const ui = closureUi(page);
        const recorded = recordPage(page);
        await openClosure(page, f.k);
        await waitForHydration(ui.password);
        const release = await holdNextClosure(page);
        await ui.password.fill(f.k.password);
        const answered = page.waitForResponse((response) => response.request().method() === 'POST'
          && new URL(response.url()).pathname === closureRoutes.api && response.status() !== 401);
        await ui.submit.click();
        await expect(ui.submit, 'the button is disabled while the request is held').toBeDisabled();
        await ui.submit.dispatchEvent('click');
        release();
        await expectClosedAnswer(await answered);
        const notice = await expectLandedClosed(page);
        await expect(notice, 'the notice has focus').toBeFocused();
        await recorded.settled();
        expect(countClosureCalls(recorded.calls, 'POST'), 'one closure request').toBe(1);
        expectCompleted(f.userId);
        expect(activeSessionCountById(f.userId), 'the calling session was revoked').toBe(0);
      });

      await test.step('(b) a lost answer: the retry is 401, the existing expire path shows the sign-in notice, never a generic error loop', async () => {
        const f = await historyFixture(context, { kinds: [] });
        const second = await browser.newContext({ baseURL: frontendUrl });
        try {
          const lost = await second.newPage();
          const ui = closureUi(lost);
          const answers = await loseFirstResponse(lost, isClosureRequest);
          const recorded = recordPage(lost);
          await openClosure(lost, f.k);
          await waitForHydration(ui.password);
          await ui.password.fill(f.k.password);
          await ui.submit.click();
          // The first request reached the server and completed the account; its answer was lost (B-UI2: shown on the field).
          await expectFieldError(ui.password, closureCopy.genericError);
          expect((await ui.password.inputValue()) === f.k.password, 'the typed password is kept').toBe(true);
          await expect(ui.submit).toBeEnabled();
          expect(answers.map((answer) => answer.status), 'the server answered once, with 200').toEqual([200]);
          expect(JSON.parse(answers[0].text).state, 'the lost answer was CLOSED').toBe('CLOSED');
          expectCompleted(f.userId);

          await ui.submit.click();
          await expect(lost, 'the retry (401 on a revoked session) ends on the sign-in page').toHaveURL(signInPage);
          await expect(lost.getByRole('status').filter({ hasText: copyText(closureCopy.sessionExpired) }),
            'the session-expired notice').toBeVisible();
          // No `recorded.settled()` here: it awaits `response.text()` of every recorded call and that read of the call
          // answered through `loseFirstResponse` never settles; the count below reads only the statuses.
          expect(countClosureCalls(recorded.calls, 'POST'), 'one answered closure request (the retry was a 401)').toBe(1);

          await signIn(lost, f.k.username, f.k.password);
          await expect(lost.getByRole('alert').filter({ hasText: copyText(closureCopy.authenticationFailed) }),
            'signing in afterwards is refused').toBeVisible();
          expect(completionAudits(f.userId).length, 'one completion').toBe(1);
        } finally {
          await second.close();
        }
      });

      await test.step('(c) a closed K: the Admin page offers no recovery, /recover-access shows the usual invalid-code message and starts no session', async () => {
        const f = await historyFixture(context, { kinds: [] });
        const live = await registerThroughApi(api);
        const liveId = userIdOf(live.username);
        await expectClosedAnswer(await closureApi(f.session).request(f.k.password));
        expectCompleted(f.userId);
        const a = await staffContext(browser, 'admin');
        const aSession = await ApiSession.signIn(a.user);
        const anonymous = await browser.newContext({ baseURL: frontendUrl });
        try {
          // The Admin overview and check routes (D11: the role detail is a 404 for a closed target); a live Customer is the control.
          expect((await recoveryOverview(aSession, liveId)).status(), 'positive control: a live Customer has an overview').toBe(200);
          await expectRecoveryError(await recoveryOverview(aSession, f.userId), 404, 'NOT_FOUND');
          await expectRecoveryError(await recordCheck(aSession, f.userId,
            { method: 'VIDEO_CALL', outcome: 'VERIFIED', password: a.user.password }), 404, 'NOT_FOUND');
          expect(removedData(f.userId).liveRecoveryCodes, 'no recovery code was issued').toBe(0);

          // The Admin page: the live control shows the recovery card, the closed K shows the not-found state and no card.
          await settledGoto(a.page, `/admin/users/${liveId}`);
          await expect(a.page.locator('#account-recovery-heading'), 'positive control: the card shows for a live Customer').toBeVisible();
          await settledGoto(a.page, `/admin/users/${f.userId}`);
          await expect(a.page.getByRole('main').getByRole('alert').filter({ hasText: copyText(adminNotFoundCopy()) }),
            'the not-found state').toBeVisible();
          await expect(a.page.locator('#account-recovery-heading'), 'no recovery card for a closed account').toHaveCount(0);

          // K's old username with any code: the usual invalid-code message, no session.
          const visitor = await anonymous.newPage();
          const form = recoverForm(visitor);
          await settledGoto(visitor, '/recover-access');
          await waitForHydration(form.username);
          await form.username.fill(f.k.username);
          await form.code.fill(otherCode());
          await form.password.fill(newPassword());
          await form.submit.click();
          await expect(form.codeInvalid, 'the usual invalid-code message').toBeVisible();
          await expect(form.success, 'nothing was recovered').toHaveCount(0);
          expect(activeSessionCountById(f.userId), 'the attempt created no session').toBe(0);

          await expectSignInRefused(browser, f.k, live);
          expect(profileExists(f.k.username), 'the old username has no profile').toBe(false);
          expect(removedData(f.userId), 'the closed account stayed empty').toEqual(removedAfterCompletion);
        } finally {
          await anonymous.close();
          await a.context.close();
        }
      });
    });
});

test.describe('E2E-47-13 personal data and credentials leave no trace', () => {
  test('E2E-47-13 no password, name, email, mobile, address or Tracking Number reaches a URL, title, console, storage or the log; every closure answer is no-store',
    t6('@security'), async ({ browser, page, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const logOffset = statSync(apiLogPath).size;
      const f = await historyFixture({ api, actors, playwright }, { kinds: ['settled'] });
      const order = required(f.settled, 'settled Order');
      const plan = correctionFor(order);
      const fullName = syntheticFullName();
      await f.auth.save({ fullName });
      const saved = storedAddresses(f.k.username);
      expect(saved.length > 0, 'positive control: K has a saved address to scan for').toBe(true);
      // K's access token from before the closure (a token no longer accepted must still not leak into a URL, log or storage).
      const values = [f.k.password, f.session.accessToken, fullName, f.k.email, f.k.mobile, order.trackingNumber,
        ...saved.flatMap((address) => [address.addressLine, address.mobile])].flatMap(encodedForms);
      const m = await staffContext(browser, 'moderator');
      const a = await staffContext(browser, 'admin');
      const caching = recordClosureCaching([page.context(), m.context, a.context]);
      const kRecorded = recordPage(page);
      const mRecorded = recordPage(m.page);
      const aRecorded = recordPage(a.page);
      const watch = watchForInjection(page);
      const titles: string[] = [];
      const stored: string[] = [];
      try {
        await test.step('K closes at once (the E2E-47-01 journey) and is signed out with an empty tab cart', async () => {
          await expectClosedAnswer(await closeInPages(page, f.k));
          await expectLandedClosed(page);
          expectCompleted(f.userId);
          titles.push(await page.title());
          stored.push(await storedText(page));
          // Sign-out clears the tab cart (the expire path keeps it); account lines are not mirrored in the tab, so this
          // reads the tab's own store, which must hold nothing after the sign-out.
          expect(await storedQuantities(page), 'the tab cart is empty after the sign-out').toEqual({});
        });

        await test.step('M voids the collection and records a new one with an excess; M approves and A records the Refund', async () => {
          await voidAndRecordExcess(m, order, plan);
          await approveAndRecordExcess(m, a, order, plan);
          titles.push(await page.title());
          stored.push(await storedText(page));
        });

        await test.step('nothing private is in a URL, title, console line, storage, cookie or the API log; every closure answer is no-store', async () => {
          await Promise.all([kRecorded.settled(), mRecorded.settled(), aRecorded.settled()]);
          const urls = [kRecorded, mRecorded, aRecorded].flatMap((recorded) => recorded.urls).map(urlScanText).join('\n');
          expect(holdsAny(urls, values), 'no value in a URL').toBe(false);
          expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
          // The staff pages show the Tracking Number by design (it is in no URL); their titles are scanned for K's personal values.
          const staffTitles = [await m.page.title(), await a.page.title()].join('\n');
          expect(holdsAny(staffTitles, values.filter((value) => !value.includes(order.trackingNumber))),
            'no personal value in a staff title').toBe(false);
          expect(holdsAny(stored.join('\n'), values), 'no private value in storage or cookies').toBe(false);
          const consoleText = [kRecorded, mRecorded, aRecorded].flatMap((recorded) => recorded.console).join('\n');
          expect(holdsAny(consoleText, values), 'no value in the console').toBe(false);
          expect(caching.length > 0, 'positive control: closure answers were recorded').toBe(true);
          for (const answer of caching) expect(answer.cacheControl, 'every closure answer is no-store').toBe('no-store');
          const slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
          expect(holdsAny(slice, values), 'the log holds no password, name, email, mobile, address or Tracking Number').toBe(false);
          await watch.assertInert();
          expect(watch.dialogs, 'no dialog opened').toEqual([]);
        });
      } finally {
        await a.context.close();
        await m.context.close();
      }
    });
});
