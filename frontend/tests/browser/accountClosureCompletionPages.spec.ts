import type { Page } from '@playwright/test';
import {
  awaitClosed, closeInPage, closureApi, closureCopy, closureRoutes, closureStateById, closureUi, controlAccountClosed,
  expectClosedAnswer, expectClosureView, expectCompleted, finishingFixture, historyFixture, outboxRowCount,
  removedAfterCompletion, removedData, reopenClosure, retainedEvidence, sessionStatesById, userIdOf,
} from './accountClosureSupport';
import { storedText } from './accountRecoverySupport';
import { apiStaff } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { expectHeaderCount, cartUi, test, waitForHydration } from './cartSupport';
import {
  anyResponseWhere, cancelInPage, cancellationRow, cancelUi, expectCancelledDetail, isCustomerCancelRequest,
  isGuestCancelRequest, openCustomerOrder, storedStatus,
} from './cancellationSupport';
import { collectionUi } from './codCollectionSupport';
import { settledGoto, userContext } from './dispatchSupport';
import { guestOrdersUi } from './guestOrdersSupport';
import { guestPasswordUi, regenerateInPage, syntheticNote } from './guestPasswordSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { plainOrder, seedReviewProducts, type FixtureOrder } from './manualReviewSupport';
import { itemOf, messageUi, openOrderWithMessages } from './notificationFailuresSupport';
import { accountOrdersLink, expectSame, historyUi, orderHistoryRoutes } from './orderHistorySupport';
import {
  dhakaDay, recordRefundUi, refundRows, staffRefundUi, syntheticDecisionReason, syntheticRefundReference,
} from './refundSupport';
import { choosePreset, figuresOf, openReports, reportApi, reportUi } from './reportsSupport';
import {
  forbiddenStaffOrderKeys, queueUi, staffDetailResponseWhere, staffDetailUi, staffOrderRoutes, storedOrderOf,
} from './staffOrdersSupport';
import { register, registerThroughApi, signIn, syntheticCustomer, type Customer } from './support';
import { apiUrl, closureSweepVariable, frontendUrl } from './testApi';

/**
 * Ticket 47 T5 browser journeys (E2E-47-01 to 05): closing with nothing open (closed at once and signed out), the
 * waiting-for-money completion by the sweep, an old tab and a second session after completion, what staff keep seeing and
 * what Admin no longer finds, and guest credentials that stay independent. Every case runs on Chrome and Edge. Page copy is
 * read from `messages/en.json` through `closureCopy`; every refusal is paired with an accepted command or read, and no
 * password, Tracking Number, mobile, id, name or address is written to a title or message.
 *
 * E2E-47-02 and 03 need the sweep (`@t47-sweep`): they skip unless `MEDI_WISH_TEST_CLOSURE_SWEEP` is set and run in the
 * sweep invocation (e2e plan section 4), and every negative sweep assertion is paired with a control account that is
 * polled to `CLOSED` (`controlAccountClosed`). Readers after completion are keyed by the User id (`userIdOf` before the
 * request), because the username becomes `closed:<hex>`.
 *
 * Written test-first on 2026-12-19. Before the feature each case fails at its first closure step: E1 with nothing open
 * answers `CLOSURE_REQUESTED`, and the closure page has no `closure.deletion` bullet and `home.accountClosed` notice.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t47', '@t47-T5', ...extra] });

const sweepOnly = 'needs the closure sweep: run it in the sweep invocation (MEDI_WISH_TEST_CLOSURE_SWEEP=PT1S, @t47-sweep)';

// ───────────────────────────────────────────── local helpers ─────────────────────────────────────────────
// Small helpers only this file needs (the shared support files are not edited by this ticket's T5 spec).

/** Counts the requests `page` sends to `method path` (a `401` answer included: the retry is the page's, never ours). */
function countSent(page: Page, method: string, pathPattern: RegExp): () => number {
  let sent = 0;
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin === apiUrl && request.method() === method && pathPattern.test(url.pathname)) sent += 1;
  });
  return () => sent;
}

/** A fixture field a case needs; the fixture options guarantee it, so a `null` is a spec bug. */
function present<T>(value: T | null, what: string): T {
  if (value === null) throw new Error(`the fixture has no ${what}`);
  return value;
}

/** Every key at any depth of `value`. */
function keysDeep(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysDeep);
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysDeep(inner)]);
}

/**
 * Asserts nothing of K is rendered or stored on `page`: no username, mobile, email or Tracking Number in the page text or
 * the web storage and cookies. The tab cart is not asserted either way (the expire path keeps it, C13). Boolean
 * comparisons only, so a failure never prints a private value.
 */
async function expectNoAccountData(page: Page, k: Customer, trackingNumbers: string[], where: string,
  options: { identity?: boolean } = {}): Promise<void> {
  const rendered = await page.locator('body').innerText();
  const stored = await storedText(page);
  // `identity: false` is for a new account that legitimately reuses K's mobile and email: only the Orders are scanned.
  const secrets = [...(options.identity === false ? [] : [k.username, k.mobile, k.email]), ...trackingNumbers];
  expect(secrets.some((secret) => rendered.includes(secret)), `${where}: no profile, address or Order data is rendered`).toBe(false);
  expect(secrets.some((secret) => stored.includes(secret)), `${where}: no profile or Order data is stored`).toBe(false);
}

/** Opens the Admin profile search (Users and roles, Profiles) as the Admin who is on `/staff`. */
async function openProfileSearch(page: Page): Promise<void> {
  await page.goto('/staff');
  await page.getByRole('link', { name: 'Users and roles', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Users and roles', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Profiles', exact: true }).click();
  await expect(page.locator('#admin-profile-search')).toBeVisible();
}

/** Searches the open Admin profile search for `text`. */
async function searchProfiles(page: Page, text: string): Promise<void> {
  await page.getByLabel('Search users', { exact: true }).fill(text);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
}

/**
 * Opens the staff detail of `order` and checks what staff may still see of a completed account's Order (C5): the stored
 * snapshot (lines, recipient and address), the money (`collected`) and no profile, address-book or internal key and no
 * profile link. The tracking heading is the positive control of every refusal in the case.
 */
async function expectRetainedOrder(page: Page, order: FixtureOrder, collected: string): Promise<void> {
  const answered = staffDetailResponseWhere(page);
  await settledGoto(page, staffOrderRoutes.detailPage(order.orderId));
  const response = await answered;
  expect(response.status(), 'the staff detail is answered').toBe(200);
  const body = await response.json() as { payment: { collected: string }; deliveryPerson?: unknown };
  // `deliveryPerson.username` is the one username the staff projection allows (see staffOrdersSupport).
  const scanned = 'deliveryPerson' in body ? { ...body, deliveryPerson: null } : body;
  expect(keysDeep(scanned).filter((key) => forbiddenStaffOrderKeys.includes(key)), 'no profile, address or internal key').toEqual([]);
  expect(body.payment.collected === collected, 'the money of the Order is as recorded').toBe(true);

  const stored = storedOrderOf(order.trackingNumber);
  const detail = staffDetailUi(page);
  await expect(detail.trackingHeading(order.trackingNumber)).toBeVisible();
  for (const line of stored.lines) await expect(detail.line(line.name)).toBeVisible();
  await detail.open(detail.deliveryDetails);
  await expect(detail.deliveryDetails).toContainText(stored.recipientName);
  await expect(detail.deliveryDetails).toContainText(stored.addressLine);
  await expect(detail.main.locator('a[href^="/admin/users"]'), 'no link to a profile').toHaveCount(0);
}

// ───────────────────────────────────────────── E2E-47-01 ─────────────────────────────────────────────

test.describe('E2E-47-01 close with nothing open: closed at once and signed out', () => {
  test('E2E-47-01 K with nothing open closes the account from the page, lands on the home page signed out and cannot sign in',
    t5('@cross-46-47', '@cross-11-47', '@cross-12-47', '@cross-03-47'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(240_000);
      // Ticket 47 fixture without Orders: three saved addresses and an account cart (two lines here, the plan says one:
      // the cart content is not what the case asserts, only that completion deletes it).
      const f = await historyFixture({ api, actors, playwright }, { kinds: [] });
      const { k, userId } = f;
      const ui = closureUi(page);
      const outbox = outboxRowCount();

      await test.step('K signs in and opens Close account; the three bullets say what changes, deletion "straight away"', async () => {
        await signIn(page, k.username, k.password);
        await expect(page).toHaveURL(closureRoutes.account);
        await reopenClosure(page);
        await expect(ui.heading).toBeVisible();
        await expect(ui.bullets).toHaveCount(3);
        await expect(ui.noNewOrders).toBeVisible();
        await expect(ui.openWork(0)).toBeVisible();
        await expect(ui.deletion(0)).toBeVisible();
        await expect(ui.requested(0)).toHaveCount(0);
      });

      await test.step('the password and Close my account answer CLOSED and the browser lands on the home page with the notice, focused', async () => {
        await waitForHydration(ui.password);
        await expectClosedAnswer(await closeInPage(page, k.password));
        await expect(page).toHaveURL('/');
        const notice = page.getByRole('status').filter({ hasText: closureCopy.accountClosed });
        await expect(notice).toBeVisible();
        await expect(notice).toBeFocused();
        await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
      });

      await test.step('the notice is gone after K leaves the home page inside the app; /account and /account/addresses send K to sign-in', async () => {
        // In-app navigation only (a full page load would reset the session state and prove nothing about the notice).
        await page.getByRole('banner').getByRole('link', { name: 'Sign in', exact: true }).click();
        await expect(page).toHaveURL(/\/sign-in/);
        await page.goBack();
        await expect(page).toHaveURL('/');
        await expect(page.getByRole('status').filter({ hasText: closureCopy.accountClosed }),
          'the notice is not repeated when K returns to the home page').toHaveCount(0);
        await settledGoto(page, closureRoutes.account);
        await expect(page).toHaveURL(/\/sign-in/);
        await settledGoto(page, closureRoutes.addresses);
        await expect(page).toHaveURL(/\/sign-in/);
      });

      await test.step('the cart is empty and the header cart count shows none', async () => {
        await settledGoto(page, closureRoutes.cart);
        await expect(cartUi(page).empty).toBeVisible();
        await expectHeaderCount(page, 0);
      });

      await test.step('signing in again with the same password is refused with the usual message and stays on sign-in', async () => {
        await signIn(page, k.username, k.password);
        await expect(page.getByRole('alert').filter({ hasText: closureCopy.authenticationFailed })).toBeVisible();
        await expect(page).toHaveURL(/\/sign-in/);
      });

      await test.step('SQL: CLOSED, nothing left to remove, every session revoked, one audit row and no outbox row', async () => {
        expectCompleted(userId);
        expect(removedData(userId), 'completion removed the profile, addresses and cart').toEqual(removedAfterCompletion);
        const sessions = sessionStatesById(userId);
        expect(sessions.length > 0, 'K had sessions').toBe(true);
        expect(sessions.every((state) => state === 'account-closed'), 'every session was revoked by the completion').toBe(true);
        expect(outboxRowCount(), 'completion writes no outbox row').toBe(outbox);
      });
    });
});

// ───────────────────────────────────────────── E2E-47-02 ─────────────────────────────────────────────

test.describe('E2E-47-02 I1 in the browser: waits for money, completes when the last item resolves', () => {
  test('E2E-47-02 K\'s closing account completes by the sweep when the refund is recorded and the cash collected',
    t5('@t47-sweep', '@cross-35-47', '@cross-36-47', '@cross-42-47', '@cross-34-47'),
    async ({ browser, page, actors, api, playwright }) => {
      test.skip(!process.env[closureSweepVariable], sweepOnly);
      test.setTimeout(360_000);
      const day = dhakaDay();
      const f = await finishingFixture({ api, actors, playwright });
      const { k, userId } = f;
      const ui = closureUi(page);
      const m = await staffContext(browser, 'moderator');
      const a = await staffContext(browser, 'admin');
      const payable = storedOrderOf(f.refundable.trackingNumber).originalTotal;
      const resolving = [f.refundable.trackingNumber, f.uncollected.trackingNumber];
      let before: Record<string, unknown> = {};

      try {
        await test.step('K requests closure from the page: the closing warning counts the two open items', async () => {
          await signIn(page, k.username, k.password);
          await expect(page).toHaveURL(closureRoutes.account);
          await reopenClosure(page);
          await expect(ui.openWork(f.openItems)).toBeVisible();
          await expect(ui.deletion(f.openItems)).toBeVisible();
          await waitForHydration(ui.password);
          await expectClosureView(await closeInPage(page, k.password), { state: 'CLOSURE_REQUESTED', openItems: f.openItems });
          await expect(ui.requested(f.openItems)).toBeVisible();
          expect(closureStateById(userId).accountState, 'K is closing, not closed').toBe('CLOSURE_REQUESTED');
        });

        await test.step('the retained evidence of the settled Order is read before the resolving Orders change', async () => {
          before = retainedEvidence(userId, { skip: resolving });
          expectSame(Object.keys(before), [f.settled.trackingNumber], 'the comparison holds the settled Order alone (non-empty)');
        });

        await test.step('M approves the refund in the staff Order detail (Ticket 36)', async () => {
          await settledGoto(m.page, staffOrderRoutes.detailPage(f.refundable.orderId));
          const refund = staffRefundUi(m.page);
          await waitForHydration(refund.reviewButton);
          const answer = await refund.review({ outcome: 'APPROVE', amount: payable, reason: syntheticDecisionReason() });
          expect(answer.status(), 'the approval').toBe(200);
        });

        await test.step('A records the refund sent: the Order is Refunded and the entry is completed', async () => {
          await settledGoto(a.page, staffOrderRoutes.detailPage(f.refundable.orderId));
          const record = recordRefundUi(a.page);
          await waitForHydration(record.recordButton);
          await record.open();
          const answer = await record.record({ reference: syntheticRefundReference() }, payable);
          expect(answer.status(), 'the refund record').toBe(200);
          await expect(record.recordedNotice).toBeVisible();
          expect(refundRows(f.refundable.trackingNumber).map((row) => row.state)).toEqual(['COMPLETED']);
        });

        await test.step('a control account closing by SQL is completed afterwards; K stays closing with one item left', async () => {
          await controlAccountClosed({ api });
          expect(closureStateById(userId).accountState, 'a pass ran after the refund and K is still closing').toBe('CLOSURE_REQUESTED');
          await reopenClosure(page);
          await expect(ui.requested(1)).toBeVisible();
          await expect(ui.requested(f.openItems)).toHaveCount(0);
        });

        await test.step('M records the collection on the delivered, uncollected Order (Ticket 42)', async () => {
          await settledGoto(m.page, staffOrderRoutes.detailPage(f.uncollected.orderId));
          const collection = collectionUi(m.page);
          await waitForHydration(collection.recordButton);
          await collection.openRecord(f.uncollected.trackingNumber);
          expect((await collection.record()).status(), 'the collection record').toBe(200);
          await expect(collection.recordedNotice).toBeVisible();
        });

        await test.step('the sweep completes the account: CLOSED with every removal done', async () => {
          await awaitClosed(userId);
          expectCompleted(userId);
        });

        await test.step('K\'s open tab presses View them and lands on sign-in with the expired-session notice and no account data', async () => {
          await ui.viewOpen.click();
          await expect(page).toHaveURL(/\/sign-in/);
          await expect(page.getByText(closureCopy.sessionExpired)).toBeVisible();
          await expectNoAccountData(page, k, [f.refundable.trackingNumber, f.uncollected.trackingNumber, f.settled.trackingNumber],
            'the open tab');
        });

        await test.step('K signing in is refused with the usual message', async () => {
          await signIn(page, k.username, k.password);
          await expect(page.getByRole('alert').filter({ hasText: closureCopy.authenticationFailed })).toBeVisible();
          await expect(page).toHaveURL(/\/sign-in/);
        });

        await test.step('the retained evidence is unchanged by the completion', async () => {
          expectSame(retainedEvidence(userId, { skip: resolving }), before, 'the settled Order\'s evidence equals the read before the refund');
        });

        await test.step('M still opens both Orders with snapshot and money', async () => {
          await expectRetainedOrder(m.page, f.refundable, payable);
          await expectRetainedOrder(m.page, f.uncollected, storedOrderOf(f.uncollected.trackingNumber).originalTotal);
        });
      } finally {
        day.assertSameDay();
        await m.context.close();
        await a.context.close();
      }
    });
});

// ───────────────────────────────────────────── E2E-47-03 ─────────────────────────────────────────────

test.describe('E2E-47-03 important failure with reload: an old tab and a second session after completion', () => {
  test('E2E-47-03 after the sweep completes the account a second session\'s stale cancel and every reload end on sign-in',
    t5('@t47-sweep', '@regression', '@cross-03-47', '@cross-33-47', '@cross-38-47'),
    async ({ browser, page, actors, api }) => {
      test.skip(!process.env[closureSweepVariable], sweepOnly);
      test.setTimeout(360_000);
      const products = await seedReviewProducts(await actors('admin'), 'Closure stale');
      const k = await registerThroughApi(api);
      const userId = userIdOf(k.username);
      const order = await plainOrder(api, k, products);
      const ui = closureUi(page);
      const cancelPath = /^\/api\/user\/me\/orders\/[^/]+\/cancel$/;
      const cancelsFromS1 = countSent(page, 'POST', cancelPath);
      const s2 = await userContext(browser, k);
      const tabOrder = s2.page;
      const tabProfile = await s2.context.newPage();
      const cancelsFromS2 = countSent(tabOrder, 'POST', cancelPath);

      try {
        await test.step('S1 (K) requests closure from the page: the closing warning counts the one Placed Order', async () => {
          await signIn(page, k.username, k.password);
          await expect(page).toHaveURL(closureRoutes.account);
          await reopenClosure(page);
          await waitForHydration(ui.password);
          await expectClosureView(await closeInPage(page, k.password), { state: 'CLOSURE_REQUESTED', openItems: 1 });
          await expect(ui.requested(1)).toBeVisible();
        });

        await test.step('S2 opens the same Order (Cancel is offered) and the account summary with its Orders link', async () => {
          await openCustomerOrder(tabOrder, order, 'SELF_SERVICE');
          await expect(cancelUi(tabOrder).action).toBeVisible();
          await waitForHydration(cancelUi(tabOrder).action);
          await settledGoto(tabProfile, closureRoutes.account);
          await expect(accountOrdersLink(tabProfile)).toBeVisible();
        });

        await test.step('S1 cancels the Order from its detail (Ticket 38): Cancelled once', async () => {
          await openCustomerOrder(page, order, 'SELF_SERVICE');
          await expectCancelledDetail(await cancelInPage(page), order);
          expect(storedStatus(order.trackingNumber), 'the Order is Cancelled').toBe('CANCELLED');
          expect(cancelsFromS1(), 'S1 sent the cancel once').toBe(1);
        });

        await test.step('the sweep completes the account', async () => {
          await awaitClosed(userId);
          expectCompleted(userId);
        });

        await test.step('S2 presses its stale Cancel: 401 (not 409 or 500) and the page routes to sign-in with the expired-session notice', async () => {
          const cancel = cancelUi(tabOrder);
          await cancel.action.click();
          await expect(cancel.dialogHeading).toBeVisible();
          const answered = anyResponseWhere(tabOrder, isCustomerCancelRequest);
          await cancel.confirm.click();
          expect((await answered).status(), 'the stale cancel is answered 401').toBe(401);
          await expect(tabOrder).toHaveURL(/\/sign-in/);
          await expect(tabOrder.getByText(closureCopy.sessionExpired)).toBeVisible();
          await expectNoAccountData(tabOrder, k, [order.trackingNumber], 'S2\'s Order tab');
          expect(cancelsFromS2(), 'S2 sent the cancel once').toBe(1);
        });

        await test.step('S2 follows the Orders link from the account tab and lands on sign-in with no data', async () => {
          await accountOrdersLink(tabProfile).click();
          await expect(tabProfile).toHaveURL(/\/sign-in/);
          await expect(tabProfile.getByText(closureCopy.sessionExpired)).toBeVisible();
          await expectNoAccountData(tabProfile, k, [order.trackingNumber], 'S2\'s account tab');
        });

        await test.step('every tab of S1 and S2 reloads onto sign-in with no account data', async () => {
          for (const [label, tab] of [['S1', page], ['S2 Order tab', tabOrder], ['S2 account tab', tabProfile]] as const) {
            await settledGoto(tab, tab.url());
            await expect(tab).toHaveURL(/\/sign-in/);
            await expectNoAccountData(tab, k, [order.trackingNumber], `${label} after the reload`);
          }
        });

        await test.step('SQL: the Order stays Cancelled once, K stays CLOSED and the cancel was never repeated', async () => {
          expect(storedStatus(order.trackingNumber), 'the Order stays Cancelled').toBe('CANCELLED');
          expect(cancellationRow(order.trackingNumber)?.byCustomer, 'one CANCELLED row, K\'s own').toBe(true);
          expect(closureStateById(userId).accountState, 'K is still CLOSED').toBe('CLOSED');
          expect(cancelsFromS1() + cancelsFromS2(), 'each command was sent once').toBe(2);
        });
      } finally {
        await s2.context.close();
      }
    });
});

// ───────────────────────────────────────────── E2E-47-04 ─────────────────────────────────────────────

test.describe('E2E-47-04 staff see retained Orders only; the Admin profile is gone', () => {
  test('E2E-47-04 after K closes staff still read K\'s Orders, the Admin finds no profile and the report figures stay',
    t5('@security', '@cross-13-47', '@cross-34-47', '@cross-52-47', '@cross-50-47'),
    async ({ browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const day = dhakaDay();
      const f = await historyFixture({ api, actors, playwright }, { kinds: ['settled', 'rejected', 'failedNotice'] });
      const { k, userId } = f;
      const settled = present(f.settled, 'settled Order');
      const rejected = present(f.rejected, 'rejected Order');
      const failedNotice = present(f.failedNotice, 'failed-notice Order');
      const orders = [settled, rejected, failedNotice];
      const control = await registerThroughApi(api);
      const admin = await apiStaff(api, 'ADMIN');
      const m = await staffContext(browser, 'moderator');
      const a = await staffContext(browser, 'admin');

      try {
        const evidence = retainedEvidence(userId);
        const figures = figuresOf(await reportApi(admin.session).read({ period: 'TODAY' }));

        await test.step('K closes with nothing open: E1 answers CLOSED and the completion is stored', async () => {
          await expectClosedAnswer(await closureApi(f.session).request(k.password));
          expectCompleted(userId);
        });

        await test.step('M lists K\'s Orders in the staff queue and under Customer messages', async () => {
          const queue = queueUi(m.page);
          await queue.open();
          for (const order of [settled, rejected]) {
            const shown = await queue.showRow(order.trackingNumber, 'ALL');
            await expect(shown.row).toBeVisible();
          }
          const failed = await queue.showRow(failedNotice.trackingNumber, 'MESSAGES');
          await expect(failed.row).toBeVisible();
        });

        await test.step('M opens each Order detail: snapshot, payment and history, no profile link and no address book', async () => {
          for (const order of orders) {
            await expectRetainedOrder(m.page, order, storedOrderOf(order.trackingNumber).originalTotal);
          }
        });

        await test.step('M still reads the failed customer message on the Order detail', async () => {
          const body = await openOrderWithMessages(m.page, failedNotice, true);
          const item = itemOf(body, 'ORDER_PLACED', 'SMS');
          expect(item.status, 'the stored failure is still shown').toBe('FAILED');
          const messages = messageUi(m.page);
          await messages.open();
          await messages.expectRow(item);
        });

        await test.step('A searches the Admin profiles for K\'s former mobile and email: nothing; the control account is found', async () => {
          await openProfileSearch(a.page);
          await searchProfiles(a.page, control.mobile);
          await expect(a.page.getByRole('table', { name: 'Profile search results', exact: true })
            .getByRole('link', { name: `Open ${control.username}`, exact: true })).toBeVisible();
          for (const term of [k.mobile, k.email]) {
            await searchProfiles(a.page, term);
            await expect(a.page.getByText('No users match.', { exact: true })).toBeVisible();
          }
          // K's mobile and email are gone after completion, so those searches cannot fail by themselves: the by-id read is the check.
          const byId = await admin.session.call('GET', `/api/admin/users/${userId}/profile`);
          expect(byId.status(), 'K\'s profile detail is refused by id').toBe(404);
          expect(((await byId.json()) as { code: string }).code, 'with the usual not-found code').toBe('NOT_FOUND');
        });

        await test.step('A opens the reports for the fixture day: the figures equal the read before the completion', async () => {
          // The page opens on the last 30 days, which also holds the Orders other specs moved to earlier days.
          await openReports(a.page);
          await choosePreset(a.page, 'TODAY');
          await reportUi(a.page).expectShows(figures);
          expectSame(figuresOf(await reportApi(admin.session).read({ period: 'TODAY' })), figures,
            'the report figures are unchanged by the completion');
        });

        await test.step('the retained evidence is unchanged by the completion', async () => {
          expectSame(retainedEvidence(userId), evidence, 'every Order of K keeps its stored evidence');
        });
      } finally {
        day.assertSameDay();
        await m.context.close();
        await a.context.close();
      }
    });
});

// ───────────────────────────────────────────── E2E-47-05 ─────────────────────────────────────────────

test.describe('E2E-47-05 guest credentials stay independent', () => {
  test('E2E-47-05 after K closes a guest tracks, has the password regenerated and cancels, and a new visitor reuses K\'s mobile',
    t5('@cross-30-47', '@cross-44-47', '@cross-45-47'), async ({ browser, page, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const f = await historyFixture({ api, actors, playwright }, { guest: true });
      const { k, userId } = f;
      const guest = present(f.gOrder, 'guest Order');
      const m = await staffContext(browser, 'moderator');
      const visitor = await browser.newContext({ baseURL: frontendUrl });
      let regenerated = '';

      try {
        await test.step('K closes with nothing open: E1 answers CLOSED and the completion is stored', async () => {
          await expectClosedAnswer(await closureApi(f.session).request(k.password));
          expectCompleted(userId);
        });

        await test.step('G tracks the guest Order with its Tracking Number and password (no closure wording)', async () => {
          await page.goto(guestTrackingRoutes.formPage);
          const answer = await trackOrder(page, guest.trackingNumber, guest.password);
          expect(answer.lookup.status(), 'the guest lookup').toBe(204);
          expect(answer.current?.status(), 'the guest read').toBe(200);
          await expect(page.getByRole('main')).not.toContainText(closureCopy.accountClosing);
          await expect(page.getByRole('main')).not.toContainText(closureCopy.accountClosed);
        });

        await test.step('M regenerates the password (Ticket 45); the old one is refused and the new one tracks', async () => {
          await settledGoto(m.page, staffOrderRoutes.detailPage(guest.orderId));
          await expect(guestPasswordUi(m.page).sectionHeading).toBeVisible();
          const result = await regenerateInPage(m.page, { methods: ['PRODUCTS'], outcome: 'VERIFIED', note: syntheticNote });
          expect(result.response.status(), 'the regeneration').toBe(200);
          expect(result.password !== null, 'a fresh password was shown').toBe(true);
          regenerated = result.password!;
          await page.goto(guestTrackingRoutes.formPage);
          const refused = await trackOrder(page, guest.trackingNumber, guest.password);
          expect(refused.lookup.status(), 'the old password is refused').not.toBe(204);
          await page.goto(guestTrackingRoutes.formPage);
          const accepted = await trackOrder(page, guest.trackingNumber, regenerated);
          expect(accepted.lookup.status(), 'the new password tracks').toBe(204);
        });

        await test.step('G cancels the guest Order inside the cutoff with the new password', async () => {
          const answer = await cancelInPage(page, isGuestCancelRequest);
          expect(answer.status(), 'the guest cancel').toBe(200);
          await expect(cancelUi(page).chip('CANCELLED')).toBeVisible();
          await expect(page.getByRole('main')).not.toContainText(closureCopy.accountClosing);
          expect(storedStatus(guest.trackingNumber), 'the guest Order is Cancelled').toBe('CANCELLED');
        });

        await test.step('M searches K\'s former mobile on Staff guest orders: only the guest Order is listed', async () => {
          const search = guestOrdersUi(m.page);
          await search.open();
          await search.filterBy({ mobile: k.mobile });
          expectSame(await search.trackingNumbers(), [guest.trackingNumber], 'the search lists the guest Order alone, never K\'s account Orders');
        });

        await test.step('a new visitor registers with K\'s former mobile and email (201) and sees none of K\'s Orders, profile or addresses', async () => {
          const reused: Customer = { ...syntheticCustomer(), mobile: k.mobile, email: k.email };
          const visitorPage = await visitor.newPage();
          const registered = visitorPage.waitForResponse((response) => response.request().method() === 'POST'
            && new URL(response.url()).pathname === '/api/auth/register');
          await register(visitorPage, reused);
          expect((await registered).status(), 'the registration').toBe(201);
          expect(userIdOf(reused.username) !== userId, 'a new account, not K\'s').toBe(true);
          await settledGoto(visitorPage, orderHistoryRoutes.listPage);
          await expect(historyUi(visitorPage).empty).toBeVisible();
          await expect(historyUi(visitorPage).rows).toHaveCount(0);
          await settledGoto(visitorPage, closureRoutes.addresses);
          await expect(visitorPage.getByRole('main').locator('.address-card')).toHaveCount(0);
          await expectNoAccountData(visitorPage, k, [guest.trackingNumber, ...[f.settled, f.cancelled, f.rejected]
            .flatMap((order) => (order === null ? [] : [order.trackingNumber]))], 'the new visitor', { identity: false });
        });

        await test.step('K stays CLOSED', async () => {
          expect(closureStateById(userId).accountState, 'K is still CLOSED').toBe('CLOSED');
          expectCompleted(userId);
          expect(regenerated !== '' && regenerated !== guest.password, 'the regenerated password is a new one').toBe(true);
        });
      } finally {
        await visitor.close();
        await m.context.close();
      }
    });
});
