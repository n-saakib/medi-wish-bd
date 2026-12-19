import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import type { BrowserContext } from '@playwright/test';
import {
  activeSessionCount, closeInPage, closingFixture, closureApi, closureCopy, closureFingerprint, closureRoutes,
  closureState, closureUi, countClosureCalls, expectCheckoutClosing, expectClosureError, expectClosureView,
  expectFieldError, expectFingerprint, expectProfileClosing, holdNextClosure, isClosureRead, isClosureRequest,
  microInstant, newStaleTabs, openStaleTabs, reopenClosure, requestedClosure, closureRequestResponseWhere,
  submitStaleTabs,
} from './accountClosureSupport';
import {
  loseFirstResponse, newPassword, recordCheck, recordPage, recoverForm, recoveryAuditRows,
  storedText,
} from './accountRecoverySupport';
import { storedAddresses } from './addressSupport';
import { ApiSession, apiCustomer, apiStaff } from './apiSession';
import {
  cartResponseWhere, cartTableCounts, isCartMerge, openCart, signInWithCart, storedAccountCart,
  storedQuantities, test, waitForHydration, accountCartUi, cartUi, seedCartProduct, addFromCard,
} from './cartSupport';
import { cancelUi } from './cancellationSupport';
import { expect } from './catalogSupport';
import {
  checkoutRoutes, checkoutTotal, expectCheckoutError, orderTableCounts, storedOrders, syntheticRecipient,
} from './checkoutSupport';
import { settledGoto, userContext } from './dispatchSupport';
import { plainOrder, seedReviewProducts } from './manualReviewSupport';
import { orderHistoryRoutes, holdsAny } from './orderHistorySupport';
import { encodedForms, storedProfile, urlScanText } from './profileSupport';
import { completeLogLines, openStorefront, storefront, watchForInjection } from './storefrontSupport';
import { signIn } from './support';
import { apiLogPath, apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 46 T6 regression, recovery and security specs (E2E-46-10 to 13). Every refusal is paired with an accepted
 * command or read; no password, mobile, email, address or Tracking Number is written to a title or message; R1 is
 * compared (`closureFingerprint`) before and after.
 *
 * Written test-first on 2026-12-16. Before the feature each case fails at its first request to `/api/user/me/closure`
 * or its first press of **Close account**.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t46', '@t46-T6', ...extra] });

const closureAnswer = /^\/api\/user\/me\/closure$/;

/** Records the `Cache-Control` of every closure answer any page of `contexts` receives. */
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

const json = { 'Content-Type': 'application/json' };

test.describe('E2E-46-10 guest cart merge and an old placement', () => {
  test('E2E-46-10 a guest cart is not merged into a closing account and an older session cannot place an Order',
    t6('@regression', '@cross-23-46', '@cross-24-46'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(240_000);
      const f = await closingFixture({ api, actors, playwright });
      const { k } = f;
      const admin = await actors('admin');
      const guestProduct = await seedCartProduct(admin, f.products.categoryId, `Closure guest ${k.username.slice(-6)}`, '33.00');
      const ui = cartUi(page);
      const more = accountCartUi(page);
      const savedNames = [f.products.flagged.name, f.products.plain.name];
      const s2 = await ApiSession.signIn(k);
      expect((await s2.call('GET', closureRoutes.api)).status(), 'positive control: S2 reads the progress').toBe(200);

      await test.step('a signed-out browser holds one guest line while K closes the account in S1', async () => {
        await openStorefront(page, `/categories/${f.products.categoryId}`);
        await addFromCard(storefront(page).card(guestProduct.name), guestProduct.name);
        await expect.poll(() => storedQuantities(page)).toEqual({ [guestProduct.id]: 1 });
        await requestedClosure(f);
      });

      const before = closureFingerprint(k.username);
      const counts = { cart: cartTableCounts(), orders: orderTableCounts(), stored: storedAccountCart(k.username) };

      await test.step('signing in as K: the merge answers 409 ACCOUNT_CLOSING, the saved lines read-only with the reason', async () => {
        const refused = cartResponseWhere(page, isCartMerge);
        await signInWithCart(page, k);
        const answer = await refused;
        await expectClosureError(answer, 409, 'ACCOUNT_CLOSING');
        await openCart(page);
        await expect(more.closing).toBeVisible();
        await expect(ui.lines).toHaveCount(2);
        await expect(ui.line(guestProduct.name), 'the guest line is not shown as saved').toHaveCount(0);
        for (const name of savedNames) {
          for (const control of [ui.increase(name), ui.decrease(name), ui.remove(name)]) await expect(control).toBeDisabled();
        }
        expect(await storedQuantities(page), 'the guest line stays in the tab').toEqual({ [guestProduct.id]: 1 });
        await expectCheckoutClosing(page);
      });

      await test.step('S2\'s older token cannot place an Order: 409 ACCOUNT_CLOSING and nothing is stored', async () => {
        // S2 signed in before the request, so its session and token predate it (as API-46-03).
        const answer = await s2.call('POST', checkoutRoutes.accountOrders, {
          data: JSON.stringify({
            placementId: randomUUID(), paymentMethod: 'COD', lines: f.cartLines, address: syntheticRecipient(),
            expectedTotal: checkoutTotal('64.00'),
          }),
          headers: json,
        });
        await expectCheckoutError(answer, 409, 'ACCOUNT_CLOSING');
        expect((await s2.call('GET', closureRoutes.api)).status(), 'positive control: the old session still reads').toBe(200);
      });

      expect(cartTableCounts(), 'no cart row was written').toEqual(counts.cart);
      expect(orderTableCounts(), 'no Order row was written').toEqual(counts.orders);
      expect(storedAccountCart(k.username)).toEqual(counts.stored);
      expect(storedOrders({ customer: k.username })).toHaveLength(4);
      expectFingerprint(closureFingerprint(k.username), before, 'the refused merge and placement changed nothing (R1)');
    });
});

test.describe('E2E-46-11 recovery keeps the closing state', () => {
  test('E2E-46-11 a recovered closing Customer signs in with the new password and is still closing at the same time',
    t6('@regression', '@cross-07-46'), async ({ browser, page, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const f = await closingFixture({ api, actors, playwright });
      const { k } = f;
      const admin = await apiStaff(api, 'ADMIN');
      const ui = closureUi(page);
      await requestedClosure(f);
      const requestedBefore = await expectClosureView(await closureApi(f.session).progress(), {
        state: 'CLOSURE_REQUESTED', openItems: f.openItems, requestedAt: 'present',
      });
      const storedBefore = closureState(k.username);
      const visitor = await browser.newContext({ baseURL: frontendUrl });
      try {
        let code = '';
        await test.step('an Admin verifies K and issues a recovery code', async () => {
          const issued = await recordCheck(admin.session, storedProfile(k.username).id, {
            method: 'VIDEO_CALL', outcome: 'VERIFIED', password: admin.user.password,
          });
          expect(issued.status(), 'the check').toBe(200);
          code = ((await issued.json()) as { recoveryCode: string }).recoveryCode;
        });

        const password = newPassword();
        await test.step('K completes the recovery at /recover-access; S1 is signed out at once', async () => {
          const form = recoverForm(await visitor.newPage());
          const recover = form.main.page();
          await recover.goto('/recover-access');
          await expect(form.heading).toBeVisible();
          await form.username.fill(k.username);
          await form.code.fill(code);
          await form.password.fill(password);
          await form.submit.click();
          await expect(form.success).toBeVisible();
          // The access token may be past its 10 s life, so check the session itself: its refresh is refused and no session is left.
          expect((await f.session.refresh()).status(), 'S1 can no longer refresh').toBe(401);
          expect(activeSessionCount(k.username), 'recovery revoked every session of K').toBe(0);
        });

        await test.step('K signs in with the new password: still closing, read-only, checkout blocked, Orders readable', async () => {
          await signIn(page, k.username, password);
          await expect(page).toHaveURL(closureRoutes.account);
          await reopenClosure(page);
          await expect(ui.requested(f.openItems)).toBeVisible();
          await expectProfileClosing(page);
          await expectCheckoutClosing(page);
          await settledGoto(page, orderHistoryRoutes.detailPage(f.placed.orderId));
          await expect(page.getByRole('main').getByRole('heading', { level: 1, name: f.placed.trackingNumber, exact: true }))
            .toBeVisible();
          await expect(cancelUi(page).action, 'Cancel is still offered').toBeVisible();
        });

        await test.step('the request time is the same at microsecond precision and the audit rows are Ticket 07\'s', async () => {
          const after = closureState(k.username);
          expect(after.closureRequestedAt, 'the stored request time').toBe(storedBefore.closureRequestedAt);
          const answered = await expectClosureView(await closureApi(await ApiSession.signIn({ ...k, password })).progress(), {
            state: 'CLOSURE_REQUESTED', openItems: f.openItems, requestedAt: 'present',
          });
          expect(microInstant(answered.requestedAt!)).toBe(microInstant(requestedBefore.requestedAt!));
          expect(recoveryAuditRows(k.username).map((row) => row.eventType)).toEqual(['ACCOUNT_RECOVERY_COMPLETED']);
        });
      } finally {
        await visitor.close();
      }
    });
});

test.describe('E2E-46-12 request recovery and races', () => {
  test('E2E-46-12 a held double press, a lost answer, a stale tab and a failed first read each end with one stored time',
    t6('@recovery', '@cross-11-46'), async ({ browser, page, api, actors }) => {
      test.setTimeout(360_000);
      const ui = closureUi(page);
      const recorder = recordPage(page);
      // Ticket 47: a request with nothing open completes the closure at once (46 A5/OQ6 superseded), so each K below keeps
      // one Placed Order and the Ticket 46 intent (one stored time, a conflict, a closing state) still holds; the closed
      // outcome of the same races is E2E-47-12.
      const products = await seedReviewProducts(await actors('admin'), 'Closure');

      await test.step('(a) a held request: the button is disabled and a second press sends nothing', async () => {
        const k = await apiCustomer(api);
        await plainOrder(api, k.user, products);
        await signIn(page, k.user.username, k.user.password);
        await expect(page).toHaveURL(closureRoutes.account);
        await reopenClosure(page);
        await waitForHydration(ui.password);
        const release = await holdNextClosure(page);
        await ui.password.fill(k.user.password);
        const answered = closureRequestResponseWhere(page);
        await ui.submit.click();
        await expect(ui.submit).toBeDisabled();
        await ui.submit.dispatchEvent('click');
        release();
        await expectClosureView(await answered, { state: 'CLOSURE_REQUESTED', openItems: 1 });
        await expect(ui.requested(1)).toBeVisible();
        await recorder.settled();
        expect(countClosureCalls(recorder.calls, 'POST'), 'one closure request').toBe(1);
        expect(closureState(k.user.username).closureRequestedAt, 'one stored time').not.toBeNull();
      });

      await test.step('(b) the answer is lost: pressing again answers 409 and the page shows closing with no error', async () => {
        const k = await apiCustomer(api);
        await plainOrder(api, k.user, products);
        const second = await browser.newContext({ baseURL: frontendUrl });
        try {
          const lost = await second.newPage();
          const lostUi = closureUi(lost);
          const answers = await loseFirstResponse(lost, isClosureRequest);
          const recorded = recordPage(lost);
          await signIn(lost, k.user.username, k.user.password);
          await expect(lost).toHaveURL(closureRoutes.account);
          await reopenClosure(lost);
          await waitForHydration(lostUi.password);
          await lostUi.password.fill(k.user.password);
          await lostUi.submit.click();
          // B-UI2: a lost answer (REQUEST_FAILED) is shown on the field, the typed password is kept and the button is usable.
          await expectFieldError(lostUi.password, closureCopy.genericError);
          expect((await lostUi.password.inputValue()) === k.user.password, 'the typed password is kept').toBe(true);
          await expect(lostUi.submit).toBeEnabled();
          const retried = await closeInPage(lost, k.user.password);
          await expectClosureError(retried, 409, 'ACCOUNT_CLOSING');
          await expect(lostUi.requested(1)).toBeVisible();
          await expect(lostUi.alerts).toHaveCount(0);
          await recorded.settled();
          expect(countClosureCalls(recorded.calls, 'POST'), 'two closure requests').toBe(2);
          expect(answers.map((answer) => answer.status), 'the first committed, the second was a conflict').toEqual([200, 409]);
          const stored = closureState(k.user.username).closureRequestedAt!;
          expect(microInstant((JSON.parse(answers[0].text) as { requestedAt: string }).requestedAt), 'one stored time')
            .toBe(microInstant(stored));
        } finally {
          await second.close();
        }
      });

      await test.step('(c) a second session\'s open form is refused with 409 and shows the first request\'s time', async () => {
        const k = await apiCustomer(api);
        await plainOrder(api, k.user, products);
        const s2 = await userContext(browser, k.user);
        try {
          const s2Ui = closureUi(s2.page);
          await reopenClosure(s2.page);
          await waitForHydration(s2Ui.password);
          await requestedClosure({ k: k.user, session: k.session, openItems: 1 });
          const answer = await closeInPage(s2.page, k.user.password);
          await expectClosureError(answer, 409, 'ACCOUNT_CLOSING');
          await expect(s2Ui.requested(1)).toBeVisible();
          await expect(s2Ui.alerts).toHaveCount(0);
          const view = await expectClosureView(await closureApi(k.session).progress(), {
            state: 'CLOSURE_REQUESTED', openItems: 1, requestedAt: 'present',
          });
          expect(microInstant(view.requestedAt!)).toBe(microInstant(closureState(k.user.username).closureRequestedAt!));
        } finally {
          await s2.context.close();
        }
      });

      await test.step('(d) a failed first read shows the load error with Try again; no form and no request sent; Try again shows the form', async () => {
        const k = await apiCustomer(api);
        const third = await browser.newContext({ baseURL: frontendUrl });
        try {
          const fresh = await third.newPage();
          const freshUi = closureUi(fresh);
          const freshRecorded = recordPage(fresh);
          await signIn(fresh, k.user.username, k.user.password);
          await expect(fresh).toHaveURL(closureRoutes.account);
          await fresh.waitForLoadState('networkidle');
          const lostReads = await loseFirstResponse(fresh, isClosureRead);
          await settledGoto(fresh, closureRoutes.page);
          await expect(freshUi.alert(closureCopy.genericError)).toBeVisible();
          await expect(freshUi.retry).toBeVisible();
          await expect(freshUi.password).toHaveCount(0);
          expect(lostReads, 'the first read reached the server and was lost').toHaveLength(1);
          await freshRecorded.settled();
          expect(countClosureCalls(freshRecorded.calls, 'POST'), 'no closure request').toBe(0);
          await freshUi.retry.click();
          await expect(freshUi.password).toBeVisible();
          await expect(freshUi.openWork(0)).toBeVisible();
          expect(closureState(k.user.username).closureRequestedAt).toBeNull();
        } finally {
          await third.close();
        }
      });
    });
});

test.describe('E2E-46-13 the password and Order data stay private', () => {
  test('E2E-46-13 no password, mobile, email, address or Tracking Number reaches a URL, title, storage, console or the log',
    t6('@security'), async ({ browser, page, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const logOffset = statSync(apiLogPath).size;
      const wrong = `Synthetic-wrong-${newPassword()}`;
      const f = await closingFixture({ api, actors, playwright });
      const { k } = f;
      const fresh = await apiCustomer(api);
      // Ticket 47: with nothing open the request completes the closure at once, so the fresh K keeps one Placed Order.
      await plainOrder(api, fresh.user, f.products);
      const s2 = await userContext(browser, k);
      const s1 = await browser.newContext({ baseURL: frontendUrl });
      const caching = recordClosureCaching([s1, s2.context, page.context()]);
      const freshRecorded = recordPage(page);
      const titles: string[] = [];
      const stored: string[] = [];
      let all: ReturnType<typeof recordPage>[] = [freshRecorded];
      try {
        const watch = watchForInjection(page);

        await test.step('a fresh K runs 46-04: a wrong password and the right password close the account', async () => {
          await signIn(page, fresh.user.username, fresh.user.password);
          await expect(page).toHaveURL(closureRoutes.account);
          await reopenClosure(page);
          const ui = closureUi(page);
          await waitForHydration(ui.password);
          expect((await closeInPage(page, wrong)).status(), 'the wrong password').toBe(400);
          await expectClosureView(await closeInPage(page, fresh.user.password), { state: 'CLOSURE_REQUESTED', openItems: 1 });
          titles.push(await page.title());
          stored.push(await storedText(page));
        });

        const s1Page = await s1.newPage();
        const s1Recorded = recordPage(s1Page);
        const s2Recorded = recordPage(s2.page);
        const tabs = await newStaleTabs(s2.context, s2.page);
        const profileRecorded = recordPage(tabs.profile);
        const addressRecorded = recordPage(tabs.address);
        all = [freshRecorded, s1Recorded, s2Recorded, profileRecorded, addressRecorded];
        const typed = await openStaleTabs(tabs);

        await test.step('K closes from S1; S2 presses its three commands and each is refused', async () => {
          await signIn(s1Page, k.username, k.password);
          await expect(s1Page).toHaveURL(closureRoutes.account);
          await reopenClosure(s1Page);
          await waitForHydration(closureUi(s1Page).password);
          await expectClosureView(await closeInPage(s1Page, k.password), { state: 'CLOSURE_REQUESTED', openItems: f.openItems });
          expect(await submitStaleTabs(tabs), 'each stale command is refused').toEqual([409, 409, 409]);
          for (const tab of [s1Page, tabs.checkout, tabs.profile, tabs.address]) {
            titles.push(await tab.title());
            stored.push(await storedText(tab));
          }
        });

        await test.step('nothing private is in a URL, title, storage, console or the API log; every closure answer is no-store', async () => {
          const saved = storedAddresses(k.username);
          expect(saved.length > 0, 'positive control: K has a saved address to scan for').toBe(true);
          const values = [wrong, fresh.user.password, k.password, k.mobile, k.email, fresh.user.mobile, fresh.user.email,
            f.placed.trackingNumber, f.refundable.trackingNumber, f.cancelled.trackingNumber, f.settled.trackingNumber,
            f.guest.trackingNumber, typed.address.addressLine, typed.address.mobile,
            ...saved.flatMap((address) => [address.addressLine, address.mobile])].flatMap(encodedForms);
          await Promise.all(all.map((recorded) => recorded.settled()));
          const urls = all.flatMap((recorded) => recorded.urls).map(urlScanText).join('\n');
          expect(holdsAny(urls, values), 'no value in a URL').toBe(false);
          expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
          expect(holdsAny(stored.join('\n'), values), 'no private value in storage or cookies').toBe(false);
          expect(holdsAny(all.flatMap((recorded) => recorded.console).join('\n'), values), 'no value in the console').toBe(false);
          expect(caching.length > 0, 'positive control: closure answers were recorded').toBe(true);
          for (const answer of caching) expect(answer.cacheControl, 'every closure answer is no-store').toBe('no-store');
          const slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
          expect(holdsAny(slice, values), 'the log holds no password, mobile, email or Tracking Number').toBe(false);
          await watch.assertInert();
          expect(watch.dialogs, 'no dialog opened').toEqual([]);
        });
      } finally {
        await s1.close();
        await s2.context.close();
      }
    });
});
