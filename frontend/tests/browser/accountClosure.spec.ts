import type { Locator, Page } from '@playwright/test';
import {
  awaitClosed, closeAccountLink, closeInPage, closingFixture, closureCopy, closureFingerprint, closureRoutes, closureState,
  closureStateById, closureUi, completionAudits, controlAccountClosed, countClosureCalls, expectAddressesClosing,
  expectCartClosing, expectCheckoutClosing, expectClosedAnswer, expectClosureView, expectCompleted, expectFieldError,
  expectFingerprint, expectProfileClosing, finishingFixture, historyFixture, outboxRowCount, removedAfterCompletion,
  removedData, reopenClosure, retainedEvidence, sessionStatesById,
} from './accountClosureSupport';
import { recordPage, storedText } from './accountRecoverySupport';
import { storedAddresses } from './addressSupport';
import { cancelInPage, cancelUi, cancellationRow, expectCancelledDetail, openCustomerOrder } from './cancellationSupport';
import { expect, staffContext, tabTo } from './catalogSupport';
import {
  cartUi, expectHeaderCount, expectTargets, horizontalOverflow, storedQuantities, test, waitForHydration,
} from './cartSupport';
import {
  checkoutUi, expectCheckoutError, orderTableCounts, placementResponseWhere, ready, recordCheckout, storedOrders,
} from './checkoutSupport';
import { collectionUi } from './codCollectionSupport';
import { settledGoto, userContext } from './dispatchSupport';
import type { FixtureOrder } from './manualReviewSupport';
import {
  customerStatusText, expectSame, historyUi, holdsAny, orderHistoryRoutes, type CustomerOrderStatus,
} from './orderHistorySupport';
import { accentColour, encodedForms, syntheticFullName, urlScanText } from './profileSupport';
import {
  dhakaDay, recordRefundUi, refundRows, staffRefundUi, syntheticDecisionReason, syntheticRefundReference,
} from './refundSupport';
import { copyText } from './searchSupport';
import {
  forbiddenStaffOrderKeys, staffDetailResponseWhere, staffDetailUi, staffOrderRoutes, storedOrderOf,
} from './staffOrdersSupport';
import { signIn, type Customer } from './support';
import { closureSweepVariable } from './testApi';

/**
 * Account closure (Tickets 46 and 47) in the browser against the real jar, PostgreSQL and the built Next server: asking to
 * close, the closing state of the account pages, the immediate closure, the completion by the sweep, and the keyboard and
 * layout. Every case makes its own Customers. Readers after completion are keyed by the User id, because the username
 * becomes `closed:<hex>`. The sweep must stay off in the normal run (other specs set `CLOSURE_REQUESTED` by SQL); only
 * E2E-47-02 needs it (`@t47-sweep`), and it pairs its "still closing" assertion with a control account polled to `CLOSED`.
 * Blockers, removed and retained data, revoked sessions and the API logs are proved by the backend tests. No password,
 * Tracking Number, mobile, id, name or address is written to a title or message.
 */

const sweepOnly = 'needs the closure sweep: run it in the sweep invocation (MEDI_WISH_TEST_CLOSURE_SWEEP=PT1S, @t47-sweep)';

function required<T>(value: T | null, what: string): T {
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
 * the web storage and cookies. Boolean comparisons only, so a failure never prints a private value.
 */
async function expectNoAccountData(page: Page, k: Customer, trackingNumbers: string[], where: string): Promise<void> {
  const rendered = await page.locator('body').innerText();
  const stored = await storedText(page);
  const secrets = [k.username, k.mobile, k.email, ...trackingNumbers];
  expect(secrets.some((secret) => rendered.includes(secret)), `${where}: no profile, address or Order data is rendered`).toBe(false);
  expect(secrets.some((secret) => stored.includes(secret)), `${where}: no profile or Order data is stored`).toBe(false);
}

/**
 * Opens the staff detail of `order` and checks what staff may still see of a completed account's Order: the stored
 * snapshot (lines, recipient and address), the money (`collected`) and no profile, address-book or internal key and no
 * profile link. The tracking heading is the positive control.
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

const outlineColour = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).outlineColor);

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

/** Whether `first` comes before `second` in document order (so a reader meets it first). */
async function precedes(first: Locator, second: Locator): Promise<boolean> {
  const handle = await second.elementHandle();
  if (handle === null) throw new Error('the second element is not in the page');
  return first.evaluate((a, b) => (a.compareDocumentPosition(b as Node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0, handle);
}

test('E2E-46-01 a Customer with open Orders asks to close, every account page turns read-only, and the open count follows a cancellation',
  { tag: ['@t46', '@smoke', '@security', '@cross-11-46', '@cross-12-46', '@cross-24-46', '@cross-25-46', '@cross-33-46', '@cross-38-46'] },
  async ({ page, actors, api, playwright }) => {
    test.setTimeout(360_000);
    const f = await closingFixture({ api, actors, playwright });
    const { k } = f;
    const wrong = 'Synthetic-wrong-9';
    const ui = closureUi(page);
    const recorded = recordPage(page);
    const checkout = recordCheckout(page);
    const titles: string[] = [];
    const stored: string[] = [];
    const snapshot = async () => {
      titles.push(await page.title());
      stored.push(await storedText(page));
    };
    const before = closureFingerprint(k.username);
    // The wrong password is the one attempt on record; the closure request itself adds no audit row.
    const afterWrongPassword = { ...before, audit: { ...before.audit as Record<string, number>, CURRENT_PASSWORD_FAILED: 1 } };
    const outbox = orderTableCounts().outbox;

    await test.step('K signs in and follows the Customer-only Close account link', async () => {
      await signIn(page, k.username, k.password);
      await expect(page).toHaveURL(closureRoutes.account);
      await expect(closeAccountLink(page)).toBeVisible();
      await expect(closeAccountLink(page)).toHaveClass(/btn-ghost/);
      await closeAccountLink(page).click();
      await expect(page).toHaveURL(closureRoutes.page);
      await expect(ui.heading).toBeVisible();
    });

    await test.step('the three bullets say what changes, with the open count from the API', async () => {
      await expect(ui.noNewOrders).toBeVisible();
      await expect(ui.openWork(f.openItems)).toBeVisible();
      await expect(ui.deletion(f.openItems)).toBeVisible();
      await expect(ui.requested(f.openItems)).toHaveCount(0);
    });

    await test.step('a wrong password is refused on the field and only counted', async () => {
      await waitForHydration(ui.password);
      expect((await closeInPage(page, wrong)).status(), 'the wrong password').toBe(400);
      await expectFieldError(ui.password, closureCopy.passwordInvalid);
      await expect(ui.submit).toBeEnabled();
      expect(closureState(k.username).accountState, 'K is still ACTIVE').toBe('ACTIVE');
      expectFingerprint(closureFingerprint(k.username), afterWrongPassword, 'the refused request only recorded the wrong password');
      await snapshot();
    });

    await test.step('the right password answers 200 and the form becomes the closing warning, focused', async () => {
      const answer = await closeInPage(page, k.password);
      await expectClosureView(answer, { state: 'CLOSURE_REQUESTED', openItems: f.openItems });
      await expect(ui.requested(f.openItems)).toBeVisible();
      await expect(ui.requested(f.openItems)).toBeFocused();
      await expect(ui.password).toHaveCount(0);
      await expect(ui.viewOpen).toBeVisible();
      await snapshot();
    });

    await test.step('after a reload the closing warning is still shown and there is no form', async () => {
      await reopenClosure(page);
      await expect(ui.requested(f.openItems)).toBeVisible();
      await expect(ui.password).toHaveCount(0);
    });

    await test.step('View them lands on the Orders, which list all four Orders with their statuses unchanged', async () => {
      await ui.viewOpen.click();
      await expect(page).toHaveURL(closureRoutes.orders);
      const history = historyUi(page);
      await expect(history.rows).toHaveCount(4);
      const orders = [f.placed, f.refundable, f.cancelled, f.settled];
      expect((await history.trackingNumbers()).sort(), 'the four account Orders are listed (not the guest Order)')
        .toEqual(orders.map((order) => order.trackingNumber).sort());
      for (const order of orders) {
        await expect(history.row(order.trackingNumber)).toContainText(
          customerStatusText(storedOrderOf(order.trackingNumber).status as CustomerOrderStatus));
      }
      expect(orders.map((order) => storedOrderOf(order.trackingNumber).status), 'nothing was cancelled or approved for K')
        .toEqual(['PLACED', 'DELIVERED', 'CANCELLED', 'DELIVERED']);
    });

    await test.step('profile, addresses, cart and checkout are read-only and say why', async () => {
      await expectProfileClosing(page);
      await snapshot();
      await expectAddressesClosing(page);
      await snapshot();
      await expectCartClosing(page, [f.products.flagged.name, f.products.plain.name]);
      await snapshot();
      await expectCheckoutClosing(page);
      await snapshot();
      expect(checkout.placements(), 'no placement request was sent').toHaveLength(0);
    });

    await test.step('SQL: the request time is set; nothing else of K changed and no outbox row was written', async () => {
      const state = closureState(k.username);
      expect(state.accountState).toBe('CLOSURE_REQUESTED');
      expect(state.closureRequestedAt, 'the request time is set').not.toBeNull();
      expectFingerprint(closureFingerprint(k.username), afterWrongPassword,
        'the request changed nothing but the account state and time');
      expect(orderTableCounts().outbox, 'no outbox row').toBe(outbox);
    });

    await test.step('K cancels the Placed Order from its detail: Cancelled, and the open count follows', async () => {
      const requestedAt = closureState(k.username).closureRequestedAt;
      await openCustomerOrder(page, f.placed, 'SELF_SERVICE');
      await expectCancelledDetail(await cancelInPage(page), f.placed);
      await expect(cancelUi(page).chip('CANCELLED')).toBeVisible();
      await snapshot();
      await reopenClosure(page);
      await expect(ui.requested(f.openItems - 1)).toBeVisible();
      expect(cancellationRow(f.placed.trackingNumber)?.byCustomer, 'the cancellation is K\'s own').toBe(true);
      expect(closureState(k.username).closureRequestedAt, 'the request time never moves').toBe(requestedAt);
      await snapshot();
    });

    await test.step('no password, mobile, email, address or Tracking Number reaches a URL, title, storage or the console', async () => {
      const saved = storedAddresses(k.username);
      expect(saved.length > 0, 'positive control: K has a saved address to scan for').toBe(true);
      const values = [wrong, k.password, k.mobile, k.email, f.placed.trackingNumber, f.refundable.trackingNumber,
        f.cancelled.trackingNumber, f.settled.trackingNumber, f.guest.trackingNumber,
        ...saved.flatMap((address) => [address.addressLine, address.mobile])].flatMap(encodedForms);
      await recorded.settled();
      expect(countClosureCalls(recorded.calls, 'POST'), 'the refused and the accepted closure request').toBe(2);
      expect(holdsAny(recorded.urls.map(urlScanText).join('\n'), values), 'no value in a URL').toBe(false);
      expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
      expect(holdsAny(stored.join('\n'), values), 'no private value in storage or cookies').toBe(false);
      expect(holdsAny(recorded.console.join('\n'), values), 'no value in the console').toBe(false);
    });
  });

test('E2E-46-03 a checkout opened in another session before the request cannot place an Order after it',
  { tag: ['@chrome-only', '@t46', '@regression', '@cross-11-46', '@cross-25-46'] },
  async ({ browser, page, actors, api, playwright }) => {
    test.setTimeout(360_000);
    const f = await closingFixture({ api, actors, playwright });
    const { k } = f;
    const s2 = await userContext(browser, k);
    const tab = s2.page;
    try {
      const calls = recordCheckout(tab);
      const checkout = checkoutUi(tab);

      await test.step('S2 opens checkout with the saved cart, Place order ready', async () => {
        await tab.goto(closureRoutes.cart);
        await settledGoto(tab, closureRoutes.checkout);
        await ready(checkout, { account: true });
      });

      const before = closureFingerprint(k.username);
      await test.step('S1 requests closure from the page', async () => {
        await signIn(page, k.username, k.password);
        await expect(page).toHaveURL(closureRoutes.account);
        await reopenClosure(page);
        const ui = closureUi(page);
        await waitForHydration(ui.password);
        await expectClosureView(await closeInPage(page, k.password), { state: 'CLOSURE_REQUESTED', openItems: f.openItems });
      });

      await test.step('S2 presses Place order: 409 ACCOUNT_CLOSING, the closing state, no Order and the cart kept', async () => {
        const answered = placementResponseWhere(tab);
        await checkout.placeOrder.click();
        await expectCheckoutError(await answered, 409, 'ACCOUNT_CLOSING');
        await expect(checkout.text(closureCopy.checkoutClosing)).toBeVisible();
        await expect(checkout.placeOrder).toBeDisabled();
        expect(calls.placements(), 'exactly one placement was sent').toHaveLength(1);
      });

      await test.step('after a reload the tab stays closing', async () => {
        await expectCheckoutClosing(tab);
      });

      await test.step('positive control: S2 reads the Orders', async () => {
        await settledGoto(tab, orderHistoryRoutes.listPage);
        await expect(historyUi(tab).rows).toHaveCount(4);
      });

      expect(storedOrders({ customer: k.username }), 'no Order was created').toHaveLength(4);
      expectFingerprint(closureFingerprint(k.username), before, 'the refused command changed nothing');
    } finally {
      await s2.context.close();
    }
  });

test('E2E-47-01 a Customer with nothing open is closed at once, lands on the home page signed out, and cannot sign in again',
  { tag: ['@t47', '@smoke', '@security', '@cross-46-47', '@cross-11-47', '@cross-12-47', '@cross-03-47'] },
  async ({ page, actors, api, playwright }) => {
    test.setTimeout(360_000);
    const f = await historyFixture({ api, actors, playwright }, { kinds: ['settled'] });
    const { k, userId } = f;
    const order = required(f.settled, 'settled Order');
    const fullName = syntheticFullName();
    await f.auth.save({ fullName });
    const saved = storedAddresses(k.username);
    expect(saved.length > 0, 'positive control: K has a saved address to scan for').toBe(true);
    // K's access token from before the closure: a token no longer accepted must still not leak into a URL or storage.
    const values = [k.password, f.session.accessToken, fullName, k.email, k.mobile, order.trackingNumber,
      ...saved.flatMap((address) => [address.addressLine, address.mobile])].flatMap(encodedForms);
    const ui = closureUi(page);
    const recorded = recordPage(page);
    const titles: string[] = [];
    const stored: string[] = [];
    const snapshot = async () => {
      titles.push(await page.title());
      stored.push(await storedText(page));
    };
    const outbox = outboxRowCount();
    const notice = page.getByRole('status').filter({ hasText: copyText(closureCopy.accountClosed) });

    await test.step('K signs in and follows Close account; the three bullets say deletion is straight away', async () => {
      await signIn(page, k.username, k.password);
      await expect(page).toHaveURL(closureRoutes.account);
      await closeAccountLink(page).click();
      await expect(page).toHaveURL(closureRoutes.page);
      await expect(ui.heading).toBeVisible();
      await expect(ui.bullets).toHaveCount(3);
      await expect(ui.noNewOrders).toBeVisible();
      await expect(ui.openWork(0)).toBeVisible();
      await expect(ui.deletion(0)).toBeVisible();
      await expect(ui.requested(0)).toHaveCount(0);
      await expectHeaderCount(page, f.cartLines.length);
      await snapshot();
    });

    await test.step('the password answers CLOSED; the home page shows the focused notice, signed out, with no cart count', async () => {
      await waitForHydration(ui.password);
      await expectClosedAnswer(await closeInPage(page, k.password));
      await expect(page).toHaveURL('/');
      await expect(notice).toBeVisible();
      await expect(notice).toBeFocused();
      await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
      // before any full page load, which would clear an old count anyway
      await expectHeaderCount(page, 0);
      expect(await storedQuantities(page), 'the tab cart is empty after the sign-out').toEqual({});
      await snapshot();
    });

    await test.step('the notice is gone after leaving the home page inside the app; the account pages send K to sign-in', async () => {
      // In-app navigation only (a full page load would reset the session state and prove nothing about the notice).
      await page.getByRole('banner').getByRole('link', { name: 'Sign in', exact: true }).click();
      await expect(page).toHaveURL(/\/sign-in/);
      await page.goBack();
      await expect(page).toHaveURL('/');
      await expect(notice, 'the notice is not repeated when K returns to the home page').toHaveCount(0);
      await settledGoto(page, closureRoutes.account);
      await expect(page).toHaveURL(/\/sign-in/);
      await settledGoto(page, closureRoutes.addresses);
      await expect(page).toHaveURL(/\/sign-in/);
    });

    await test.step('the cart is empty and the header cart count shows none', async () => {
      await settledGoto(page, closureRoutes.cart);
      await expect(cartUi(page).empty).toBeVisible();
      await expectHeaderCount(page, 0);
      await snapshot();
    });

    await test.step('signing in again with the same password is refused with the usual message and stays on sign-in', async () => {
      await signIn(page, k.username, k.password);
      await expect(page.getByRole('alert').filter({ hasText: copyText(closureCopy.authenticationFailed) })).toBeVisible();
      await expect(page).toHaveURL(/\/sign-in/);
      await snapshot();
    });

    await test.step('SQL: CLOSED, nothing left to remove, every session revoked, one audit row and no outbox row', async () => {
      expectCompleted(userId);
      expect(removedData(userId), 'completion removed the profile, addresses and cart').toEqual(removedAfterCompletion);
      const sessions = sessionStatesById(userId);
      expect(sessions.length > 0, 'K had sessions').toBe(true);
      expect(sessions.every((state) => state === 'account-closed'), 'every session was revoked by the completion').toBe(true);
      expect(outboxRowCount(), 'completion writes no outbox row').toBe(outbox);
    });

    await test.step('nothing private is in a URL, title, storage, cookie or the console', async () => {
      await recorded.settled();
      expect(holdsAny(recorded.urls.map(urlScanText).join('\n'), values), 'no value in a URL').toBe(false);
      expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
      expect(holdsAny(stored.join('\n'), values), 'no private value in storage or cookies').toBe(false);
      expect(holdsAny(recorded.console.join('\n'), values), 'no value in the console').toBe(false);
    });
  });

test('E2E-47-02 a closing account waits for its money, the sweep closes it, the open page ends on sign-in, and staff keep the Orders',
  { tag: ['@chrome-only', '@t47', '@t47-sweep', '@regression', '@cross-03-47', '@cross-26-47', '@cross-33-47', '@cross-34-47',
    '@cross-35-47', '@cross-36-47', '@cross-41-47', '@cross-42-47', '@cross-52-47'] },
  async ({ browser, page, actors, api, playwright }) => {
    test.skip(!process.env[closureSweepVariable], sweepOnly);
    test.setTimeout(360_000);
    const day = dhakaDay();
    const f = await finishingFixture({ api, actors, playwright });
    const { k, userId } = f;
    const ui = closureUi(page);
    const m = await staffContext(browser, 'moderator');
    const a = await staffContext(browser, 'admin');
    const s2 = await userContext(browser, k);
    const payable = storedOrderOf(f.refundable.trackingNumber).originalTotal;
    const resolving = [f.refundable.trackingNumber, f.uncollected.trackingNumber];
    const trackingNumbers = [...resolving, f.settled.trackingNumber];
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

      await test.step('a second session opens an Order; the settled Order\'s evidence is read before the others change', async () => {
        await openCustomerOrder(s2.page, f.settled);
        before = retainedEvidence(userId, { skip: resolving });
        expectSame(Object.keys(before), [f.settled.trackingNumber], 'the comparison holds the settled Order alone (non-empty)');
      });

      await test.step('M approves the refund in the staff Order detail', async () => {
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

      await test.step('after a sweep pass K is still closing on the uncollected Order, with nothing removed', async () => {
        const control = await controlAccountClosed({ api });
        expect(closureStateById(control).accountState, 'positive control: the pass completed the control account').toBe('CLOSED');
        const state = closureStateById(userId);
        expect(state.accountState, 'a pass ran after the refund and K is still closing').toBe('CLOSURE_REQUESTED');
        expect(state.closedAt, 'K has no closed_at').toBeNull();
        const kept = removedData(userId);
        expect(kept.hasMobile && kept.hasEmail, 'K keeps the mobile and the email').toBe(true);
        expect(kept.usernameForm, 'K keeps the registered username').toBe('other');
        expect(kept.passwordRetired, 'K keeps the password hash').toBe(false);
        expect(kept.savedAddresses, 'K keeps the saved addresses').toBeGreaterThan(0);
        expect(kept.cartLines, 'K keeps the saved cart').toBeGreaterThan(0);
        expect(completionAudits(userId), 'no ACCOUNT_CLOSED audit row').toEqual([]);
        await expectProfileClosing(page);
        await expectAddressesClosing(page);
        await reopenClosure(page);
        await expect(ui.requested(1)).toBeVisible();
        await expect(ui.requested(f.openItems)).toHaveCount(0);
      });

      await test.step('M records the collection on the delivered, uncollected Order', async () => {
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
        await expectNoAccountData(page, k, trackingNumbers, 'the open tab');
      });

      await test.step('a reload of either session ends on sign-in with no account data', async () => {
        for (const [label, tab] of [['the first session', page], ['the second session', s2.page]] as const) {
          await settledGoto(tab, tab.url());
          await expect(tab).toHaveURL(/\/sign-in/);
          await expectNoAccountData(tab, k, trackingNumbers, `${label} after the reload`);
        }
      });

      await test.step('K signing in is refused with the usual message', async () => {
        await signIn(page, k.username, k.password);
        await expect(page.getByRole('alert').filter({ hasText: copyText(closureCopy.authenticationFailed) })).toBeVisible();
        await expect(page).toHaveURL(/\/sign-in/);
      });

      await test.step('the retained evidence is unchanged by the completion', async () => {
        expectSame(retainedEvidence(userId, { skip: resolving }), before, 'the settled Order\'s evidence equals the read before the refund');
      });

      await test.step('M still opens every Order with snapshot and money', async () => {
        for (const order of [f.refundable, f.uncollected, f.settled]) {
          await expectRetainedOrder(m.page, order, storedOrderOf(order.trackingNumber).originalTotal);
        }
      });
    } finally {
      day.assertSameDay();
      await s2.context.close();
      await m.context.close();
      await a.context.close();
    }
  });

test('E2E-46-21 closing with open Orders works by keyboard, a wrong password is linked to its field, and it fits 375 and 1280 px',
  { tag: ['@t46', '@a11y', '@compat'] },
  async ({ page, actors, api, playwright }) => {
    test.setTimeout(240_000);
    const f = await closingFixture({ api, actors, playwright });
    await page.setViewportSize({ width: 375, height: 812 });

    await test.step('with open Orders: the Close account link has a 44 px target and the amber focus ring', async () => {
      await signIn(page, f.k.username, f.k.password);
      await expect(page).toHaveURL(closureRoutes.account);
      const accent = await accentColour(page);
      await expectTargets([closeAccountLink(page)]);
      await tabTo(page, closeAccountLink(page));
      expect(await outlineColour(closeAccountLink(page)), 'amber focus ring on Close account').toBe(accent);
      await expectNoOverflow(page, 'the account page');
    });

    const ui = closureUi(page);
    await test.step('the form: labelled field, 44 px targets, no overflow at 375 px and 1280 px', async () => {
      await reopenClosure(page);
      await expect(ui.password).toBeVisible();
      await expect(ui.password, 'the field is labelled').toHaveAccessibleName(closureCopy.password);
      await expectTargets([ui.password, ui.submit]);
      await expectNoOverflow(page, 'the closure form');
      await page.setViewportSize({ width: 1280, height: 900 });
      await expectNoOverflow(page, 'the closure form at 1280 px');
      await page.setViewportSize({ width: 375, height: 812 });
    });

    await test.step('Enter on an empty field, then a wrong password: each error is linked to the field', async () => {
      await waitForHydration(ui.password);
      await tabTo(page, ui.password, 40);
      await page.keyboard.press('Enter');
      await expectFieldError(ui.password, closureCopy.passwordRequired);
      await expect(ui.password).toBeFocused();
      expect(await outlineColour(ui.password), 'amber focus ring on the field').toBe(await accentColour(page));
      await page.keyboard.type('Synthetic-wrong-9');
      await page.keyboard.press('Enter');
      await expectFieldError(ui.password, closureCopy.passwordInvalid);
      await expect(ui.submit).toBeEnabled();
    });

    await test.step('keyboard only: type the password, Tab to Close my account, Enter; the closing warning is focused', async () => {
      await ui.password.fill(f.k.password);
      await ui.password.focus();
      await page.keyboard.press('Tab');
      await expect(ui.submit).toBeFocused();
      expect(await outlineColour(ui.submit), 'amber focus ring on Close my account').toBe(await accentColour(page));
      await page.keyboard.press('Enter');
      await expect(ui.requested(f.openItems)).toBeVisible();
      await expect(ui.requested(f.openItems)).toBeFocused();
      await expectNoOverflow(page, 'the closing warning');
    });

    await test.step('View them is reachable by keyboard with a 44 px target', async () => {
      await expectTargets([ui.viewOpen]);
      await tabTo(page, ui.viewOpen, 20);
      await expect(ui.viewOpen).toBeFocused();
    });

    await test.step('the closing profile, addresses, cart and checkout fit 375 px', async () => {
      for (const route of [closureRoutes.profile, closureRoutes.addresses, closureRoutes.cart]) {
        await settledGoto(page, route);
        await expectNoOverflow(page, route);
      }
      await expectCheckoutClosing(page);
      await expectNoOverflow(page, 'the closing checkout');
      await page.setViewportSize({ width: 1280, height: 900 });
      await reopenClosure(page);
      await expectNoOverflow(page, 'the closing page at 1280 px');
    });
  });

test('E2E-47-21 closing with nothing open works by keyboard, the closed notice is focused and announced, and it fits 375 and 1280 px',
  { tag: ['@t47', '@a11y', '@compat'] },
  async ({ browser, page, actors, api, playwright }) => {
    test.setTimeout(240_000);
    const h = await historyFixture({ api, actors, playwright }, { kinds: ['settled'] });
    const { k } = h;
    const form = closureUi(page);
    const closed = page.getByRole('status').filter({ hasText: copyText(closureCopy.accountClosed) });
    await page.setViewportSize({ width: 375, height: 812 });

    await test.step('with nothing open: the deletion bullet is read before the field and the button, and the form fits', async () => {
      await signIn(page, k.username, k.password);
      await expect(page).toHaveURL(closureRoutes.account);
      await reopenClosure(page);
      await expect(form.password).toBeVisible();
      await expect(form.password, 'the field is labelled').toHaveAccessibleName(closureCopy.password);
      const bullet = form.bullets.filter({ hasText: copyText(closureCopy.deletion(h.openItems)) });
      await expect(bullet, 'the deletion bullet is one item of the list').toHaveCount(1);
      expect(await precedes(bullet, form.submit), 'the deletion bullet is read before the button').toBe(true);
      expect(await precedes(bullet, form.password), 'the deletion bullet is read before the field').toBe(true);
      await expectTargets([form.password, form.submit]);
      await expectNoOverflow(page, 'the closure form');
      await page.setViewportSize({ width: 1280, height: 900 });
      await expectNoOverflow(page, 'the closure form at 1280 px');
      await page.setViewportSize({ width: 375, height: 812 });
    });

    await test.step('keyboard only: type the password, Tab to Close my account (amber focus ring), Enter', async () => {
      await waitForHydration(form.password);
      await tabTo(page, form.password, 40);
      expect(await outlineColour(form.password), 'amber focus ring on the field').toBe(await accentColour(page));
      await page.keyboard.type(k.password);
      await page.keyboard.press('Tab');
      await expect(form.submit).toBeFocused();
      expect(await outlineColour(form.submit), 'amber focus ring on Close my account').toBe(await accentColour(page));
      await page.keyboard.press('Enter');
    });

    await test.step('the closed outcome is on the home page in the focused status region, in text, and fits 375 px', async () => {
      await expect.poll(() => new URL(page.url()).pathname, { message: 'K lands on the home page' }).toBe('/');
      await expect(closed).toBeVisible();
      await expect(closed, 'the closed outcome is focused').toBeFocused();
      expect(closureStateById(h.userId).accountState, 'the stored account is CLOSED').toBe('CLOSED');
      await expectNoOverflow(page, 'the closed outcome on the home page');
    });

    await test.step('the sign-in refusal after closure is announced as an alert and the form fits', async () => {
      await signIn(page, k.username, k.password);
      const refusal = page.getByRole('alert').filter({ hasText: copyText(closureCopy.authenticationFailed) });
      await expect(refusal, 'the refusal is announced').toBeVisible();
      await expectNoOverflow(page, 'the sign-in page with its refusal');
    });

    await test.step('M opens the retained Order in the staff detail, which fits 375 px', async () => {
      const staff = await userContext(browser, h.mod.user, null);
      try {
        const order = required(h.settled, 'settled Order');
        await staff.page.setViewportSize({ width: 375, height: 812 });
        await expect(staff.page, 'M signed in').not.toHaveURL(/\/sign-in/);
        await settledGoto(staff.page, staffOrderRoutes.detailPage(order.orderId));
        await expect(staffDetailUi(staff.page).trackingHeading(order.trackingNumber)).toBeVisible();
        await expectNoOverflow(staff.page, 'the staff detail of a retained Order');
      } finally {
        await staff.context.close();
      }
    });
  });
