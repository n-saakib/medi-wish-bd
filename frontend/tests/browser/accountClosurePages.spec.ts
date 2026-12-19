import type { Page } from '@playwright/test';
import {
  auditCount, closeAccountLink, closeInPage, closingFixture, closureCopy, closureFingerprint, closureRoutes,
  closureState, closureUi, countClosureCalls, expectAddressesClosing, expectCartClosing, expectCheckoutClosing,
  expectClosureView, expectFieldError, expectFingerprint, expectProfileClosing, openStaleTabs,
  reopenClosure, requestedClosure,
} from './accountClosureSupport';
import { recordPage } from './accountRecoverySupport';
import { apiCustomer, apiStaff } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test, waitForHydration } from './cartSupport';
import {
  cancelInPage, cancelUi, expectCancelState, expectCancelledDetail, guestSession, isGuestCancelRequest,
  openCustomerOrder, cancellationRow,
} from './cancellationSupport';
import {
  checkoutUi, expectCheckoutError, orderTableCounts, placementResponseWhere, recordCheckout, storedOrders,
  syntheticRecipient,
} from './checkoutSupport';
import { deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { guestOrdersUi } from './guestOrdersSupport';
import { guestPasswordUi, regenerateInPage, syntheticNote } from './guestPasswordSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts } from './manualReviewSupport';
import {
  customerStatusText, detailUi, historyUi, orderHistoryRoutes, type CustomerOrderStatus,
} from './orderHistorySupport';
import { recordProfileCalls, storedProfile } from './profileSupport';
import {
  dhakaDay, refundApi, refundRequestUi, refundRecordBody, refundRows, reviewBody, syntheticDecisionReason,
  syntheticRefundReason, syntheticRefundReference,
} from './refundSupport';
import { copyText } from './searchSupport';
import {
  confirmInPage, staffDetailUi, staffOrderRoutes, storedOrderOf, orderVersion,
} from './staffOrdersSupport';
import { signIn } from './support';
import { apiUrl } from './testApi';

/**
 * Ticket 46 T5 browser journeys (E2E-46-01 to 06): requesting closure from the page and the closing state on every
 * account page, existing Orders and refunds, a stale tab, invalid input, who sees what and guest independence. Every case
 * runs on Chrome and Edge. Page copy is read from `messages/en.json` through `closureCopy`; refusals are paired with an
 * accepted command or read, and no password, Tracking Number, mobile or id is written to a title or message.
 *
 * Written test-first on 2026-12-16. Before the feature each case fails at its first step: `/account` has no
 * **Close account** link and `/account/closure` does not exist.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t46', '@t46-T5', ...extra] });

/** Counts the requests `page` sends to `method path` (a `401` retry included: callers use routes that do not refresh). */
function countSent(page: Page, method: string, pathPattern: RegExp): () => number {
  let sent = 0;
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin === apiUrl && request.method() === method && pathPattern.test(url.pathname)) sent += 1;
  });
  return () => sent;
}

test.describe('E2E-46-01 request closure and see the closing state everywhere', () => {
  test('E2E-46-01 K requests closure from the account page and every account page then shows the closing state',
    t5('@cross-11-46', '@cross-12-46', '@cross-24-46', '@cross-25-46', '@cross-33-46'),
    async ({ page, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const f = await closingFixture({ api, actors, playwright });
      const { k } = f;
      const ui = closureUi(page);
      const calls = recordCheckout(page);
      const before = closureFingerprint(k.username);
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

      await test.step('the password and Close my account answer 200 and the form becomes the closing warning, focused', async () => {
        await waitForHydration(ui.password);
        const answer = await closeInPage(page, k.password);
        await expectClosureView(answer, { state: 'CLOSURE_REQUESTED', openItems: f.openItems });
        await expect(ui.requested(f.openItems)).toBeVisible();
        await expect(ui.requested(f.openItems)).toBeFocused();
        await expect(ui.password).toHaveCount(0);
        await expect(ui.viewOpen).toBeVisible();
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
        await expectAddressesClosing(page);
        await expectCartClosing(page, [f.products.flagged.name, f.products.plain.name]);
        await expectCheckoutClosing(page);
        expect(calls.placements(), 'no placement request was sent').toHaveLength(0);
      });

      await test.step('SQL: the request time is set; nothing else of K changed (R1) and no outbox row was written', async () => {
        const stored = closureState(k.username);
        expect(stored.accountState).toBe('CLOSURE_REQUESTED');
        expect(stored.closureRequestedAt, 'the request time is set').not.toBeNull();
        expectFingerprint(closureFingerprint(k.username), before, 'the request changed nothing but the account state and time');
        expect(orderTableCounts().outbox, 'no outbox row').toBe(outbox);
      });
    });
});

test.describe('E2E-46-02 existing Orders and refunds still work', () => {
  test('E2E-46-02 a closing Customer cancels, requests a refund and receives one, and the open count follows',
    t5('@cross-35-46', '@cross-36-46', '@cross-38-46', '@cross-33-46'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const f = await closingFixture({ api, actors, playwright }, { extended: true });
      const { k } = f;
      const adm = await apiStaff(api, 'ADMIN');
      const day = dhakaDay();
      const ui = closureUi(page);
      await requestedClosure(f);
      const requestedAt = closureState(k.username).closureRequestedAt;

      try {
        await test.step('K signs in; the closing warning counts the four open items', async () => {
          await signIn(page, k.username, k.password);
          await expect(page).toHaveURL(closureRoutes.account);
          await reopenClosure(page);
          await expect(ui.requested(4)).toBeVisible();
        });

        await test.step('K cancels the Placed Order from its detail: Cancelled, and the count is 3', async () => {
          await openCustomerOrder(page, f.placed, 'SELF_SERVICE');
          await expectCancelledDetail(await cancelInPage(page), f.placed);
          await expect(cancelUi(page).chip('CANCELLED')).toBeVisible();
          await reopenClosure(page);
          await expect(ui.requested(3)).toBeVisible();
        });

        await test.step('K requests a refund on the settled Order (Ticket 35): pending, and the count is back to 4', async () => {
          await settledGoto(page, orderHistoryRoutes.detailPage(f.settled.orderId));
          const refund = refundRequestUi(page);
          await expect(refund.requestButton).toBeVisible();
          await refund.open();
          expect((await refund.submit(syntheticRefundReason())).status(), 'the refund request').toBe(200);
          await expect(refund.chipRequested).toBeVisible();
          expect(refundRows(f.settled.trackingNumber).map((row) => row.state)).toEqual(['PENDING_REVIEW']);
          await reopenClosure(page);
          await expect(ui.requested(4)).toBeVisible();
        });

        await test.step('M approves and A records the earlier refund (Ticket 36): Refunded with Sent on, and the count is 3', async () => {
          const payable = storedOrderOf(f.refundable.trackingNumber).originalTotal;
          const approved = await refundApi(f.mod.session).review(f.refundable.orderId, reviewBody({
            version: orderVersion(f.refundable.trackingNumber), outcome: 'APPROVE', amount: payable,
            reason: syntheticDecisionReason(),
          }));
          expect(approved.status(), 'the approval').toBe(200);
          const recorded = await refundApi(adm.session).record(f.refundable.orderId, refundRecordBody({
            version: orderVersion(f.refundable.trackingNumber), amount: payable, refundedOn: day.today,
            reference: syntheticRefundReference(), note: null,
          }));
          expect(recorded.status(), 'the record').toBe(200);
          await settledGoto(page, orderHistoryRoutes.detailPage(f.refundable.orderId));
          const refund = refundRequestUi(page);
          await expect(refund.chipRefunded(payable)).toBeVisible();
          await expect(refund.anySentOn).toBeVisible();
          expect(refundRows(f.refundable.trackingNumber).map((row) => row.state)).toEqual(['COMPLETED']);
          await reopenClosure(page);
          await expect(ui.requested(3)).toBeVisible();
        });

        await test.step('the Out Order, past the default cutoff, shows the ordinary support line and no Cancel', async () => {
          await openCustomerOrder(page, f.out!, 'SUPPORT');
          await expectCancelState(page, 'SUPPORT');
          await expect(detailUi(page).main).not.toContainText(closureCopy.accountClosing);
        });

        await test.step('closure added no entitlement and caused no cancellation or approval', async () => {
          expect(storedOrderOf(f.placed2!.trackingNumber).status, 'the second Placed Order is untouched').toBe('PLACED');
          expect(cancellationRow(f.placed.trackingNumber)?.byCustomer, 'the cancellation is K\'s own').toBe(true);
          expect(closureState(k.username).closureRequestedAt, 'the request time never moves').toBe(requestedAt);
          expect(storedOrderOf(f.out!.trackingNumber).status, 'the Out Order is untouched').toBe('OUT_FOR_DELIVERY');
        });
      } finally {
        day.assertSameDay();
      }
    });
});

test.describe('E2E-46-03 stale tab and old session', () => {
  test('E2E-46-03 a second session\'s open checkout, profile edit and address dialog are refused after the request, with reload',
    t5('@regression', '@cross-11-46', '@cross-12-46', '@cross-25-46'), async ({ browser, page, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const f = await closingFixture({ api, actors, playwright });
      const { k } = f;
      const s2 = await userContext(browser, k);
      const tabOrders = await s2.context.newPage();
      const tabCheckout = s2.page;
      const tabProfile = await s2.context.newPage();
      const tabAddress = await s2.context.newPage();
      try {
        const checkoutCalls = recordCheckout(tabCheckout);
        const profileCalls = recordProfileCalls(tabProfile);
        const addressCalls = countSent(tabAddress, 'POST', /^\/api\/user\/me\/addresses$/);
        const checkout = checkoutUi(tabCheckout);

        await test.step('S2 opens checkout with the cart filled, a profile edit and the add-address dialog with valid input', async () => {
          await openStaleTabs({ checkout: tabCheckout, profile: tabProfile, address: tabAddress });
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

        await test.step('S2 presses Place order: 409 ACCOUNT_CLOSING, checkout.closing, no Order and the cart kept', async () => {
          const answered = placementResponseWhere(tabCheckout);
          await checkout.placeOrder.click();
          await expectCheckoutError(await answered, 409, 'ACCOUNT_CLOSING');
          await expect(checkout.text(closureCopy.checkoutClosing)).toBeVisible();
          await expect(checkout.placeOrder).toBeDisabled();
          expect(checkoutCalls.placements(), 'exactly one placement was sent').toHaveLength(1);
        });

        await test.step('S2 presses Save changes: 409, the page turns read-only with the focused closing warning', async () => {
          const answered = tabProfile.waitForResponse((response) => response.request().method() === 'PUT'
            && new URL(response.url()).pathname.endsWith('/profile') && response.status() !== 401);
          await tabProfile.getByRole('button', { name: closureCopy.profileSave, exact: true }).click();
          expect((await answered).status(), 'the profile save is refused').toBe(409);
          const warning = tabProfile.getByRole('status').filter({ hasText: copyText(closureCopy.accountClosing) });
          await expect(warning).toBeVisible();
          await expect(warning).toBeFocused();
          expect(profileCalls.filter((call) => call.method === 'PUT'), 'exactly one save was sent').toHaveLength(1);
        });

        await test.step('S2 presses Save address: 409, the dialog closes with the closing notice', async () => {
          const answered = tabAddress.waitForResponse((response) => response.request().method() === 'POST'
            && new URL(response.url()).pathname === '/api/user/me/addresses' && response.status() !== 401);
          await tabAddress.getByRole('dialog').getByRole('button', { name: closureCopy.address.save, exact: true }).click();
          expect((await answered).status(), 'the address create is refused').toBe(409);
          await expect(tabAddress.getByRole('dialog')).toHaveCount(0);
          await expect(tabAddress.getByRole('main').getByText(copyText(closureCopy.accountClosing)).first()).toBeVisible();
          expect(addressCalls(), 'exactly one address create was sent').toBe(1);
        });

        await test.step('after a reload all three tabs stay closing', async () => {
          await expectCheckoutClosing(tabCheckout);
          await expectProfileClosing(tabProfile);
          await expectAddressesClosing(tabAddress);
        });

        await test.step('positive control: S2 opens the Orders and an Order detail (200)', async () => {
          await settledGoto(tabOrders, orderHistoryRoutes.listPage);
          await expect(historyUi(tabOrders).rows).toHaveCount(4);
          await openCustomerOrder(tabOrders, f.settled);
        });

        expect(storedOrders({ customer: k.username }), 'no Order was created').toHaveLength(4);
        expectFingerprint(closureFingerprint(k.username), before, 'the refused commands changed nothing (R1)');
      } finally {
        await s2.context.close();
      }
    });
});

test.describe('E2E-46-04 invalid input', () => {
  test('E2E-46-04 an empty, whitespace-only and wrong password are refused and nothing changes; the right one closes',
    t5('@cross-11-46'), async ({ page, api, actors }) => {
      test.setTimeout(240_000);
      const k = await apiCustomer(api);
      // Ticket 47: a request with nothing open now completes the closure at once, so K keeps one Placed Order and the
      // positive control below still ends in the closing warning (46 A5/OQ6 superseded by 47; the closed outcome is E2E-47-01).
      await plainOrder(api, k.user, await seedReviewProducts(await actors('admin'), 'Closure'));
      const ui = closureUi(page);
      const recorder = recordPage(page);

      await test.step('K opens the closure page (one open Order: the form says so)', async () => {
        await signIn(page, k.user.username, k.user.password);
        await expect(page).toHaveURL(closureRoutes.account);
        await reopenClosure(page);
        await expect(ui.openWork(1)).toBeVisible();
        await waitForHydration(ui.password);
      });

      await test.step('(1) an empty and a whitespace-only password send no request and show the field error, focused', async () => {
        await ui.submit.click();
        await expectFieldError(ui.password, closureCopy.passwordRequired);
        await expect(ui.password).toBeFocused();
        await ui.password.fill('   ');
        await ui.submit.click();
        await expectFieldError(ui.password, closureCopy.passwordRequired);
        await expect(ui.password).toBeFocused();
        await recorder.settled();
        expect(countClosureCalls(recorder.calls, 'POST'), 'no closure request was sent').toBe(0);
        expect(closureState(k.user.username)).toEqual({ accountState: 'ACTIVE', closureRequestedAt: null });
      });

      await test.step('(2) a wrong password sends one request and shows the field error; the form stays', async () => {
        const answer = await closeInPage(page, 'Synthetic-wrong-4');
        expect(answer.status(), 'the wrong password').toBe(400);
        await expectFieldError(ui.password, closureCopy.passwordInvalid);
        await expect(ui.submit).toBeEnabled();
        await recorder.settled();
        expect(countClosureCalls(recorder.calls, 'POST'), 'one closure request was sent').toBe(1);
        expect(closureState(k.user.username)).toEqual({ accountState: 'ACTIVE', closureRequestedAt: null });
      });

      await test.step('(3) after a reload it is still the request form and the profile is still editable', async () => {
        await reopenClosure(page);
        await expect(ui.password).toBeVisible();
        await settledGoto(page, closureRoutes.profile);
        await expect(page.getByLabel(closureCopy.profileFullName)).toBeEnabled();
      });

      await test.step('(4) positive control: the right password closes the account; the warning has count 1 and View them', async () => {
        await reopenClosure(page);
        await waitForHydration(ui.password);
        await expectClosureView(await closeInPage(page, k.user.password), { state: 'CLOSURE_REQUESTED', openItems: 1 });
        await expect(ui.requested(1)).toBeVisible();
        await expect(ui.viewOpen).toBeVisible();
        expect(closureState(k.user.username).closureRequestedAt, 'the request time is set').not.toBeNull();
        expect(auditCount(k.user.username).CURRENT_PASSWORD_FAILED, 'one counted wrong password').toBe(1);
      });
    });
});

test.describe('E2E-46-05 who sees what', () => {
  test('E2E-46-05 only a signed-in Customer sees the link and the form; staff see access denied; an Admin sees Closure requested',
    t5('@security', '@cross-08-46', '@cross-13-46', '@cross-34-46'), async ({ browser, page, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const f = await closingFixture({ api, actors, playwright });
      const k2 = await apiCustomer(api);
      const d1 = await deliveryPerson(api);
      await requestedClosure(f);
      const closureCalls = recordPage(page);

      await test.step('a signed-out visitor is sent to sign in and no closure request is sent', async () => {
        await page.goto(closureRoutes.page);
        await expect(page).toHaveURL(/\/sign-in/);
        await closureCalls.settled();
        expect(countClosureCalls(closureCalls.calls, 'POST'), 'no closure request').toBe(0);
        expect(countClosureCalls(closureCalls.calls, 'GET'), 'no closure read').toBe(0);
      });

      await test.step('K2 (ACTIVE) sees the Close account link and the request form', async () => {
        await signIn(page, k2.user.username, k2.user.password);
        await expect(page).toHaveURL(closureRoutes.account);
        await expect(closeAccountLink(page)).toBeVisible();
        await reopenClosure(page);
        await expect(closureUi(page).password).toBeVisible();
        await expect(closureUi(page).requested(0)).toHaveCount(0);
      });

      const staff: { label: string; open: () => Promise<{ page: Page; close: () => Promise<void> }> }[] = [
        {
          label: 'Moderator',
          open: async () => { const m = await staffContext(browser, 'moderator'); return { page: m.page, close: () => m.context.close() }; },
        },
        {
          label: 'Admin',
          open: async () => { const a = await staffContext(browser, 'admin'); return { page: a.page, close: () => a.context.close() }; },
        },
        {
          label: 'DeliveryPerson',
          open: async () => { const d = await userContext(browser, d1.user); return { page: d.page, close: () => d.context.close() }; },
        },
      ];
      for (const member of staff) {
        await test.step(`${member.label} sees no Close account link and access denied with no form`, async () => {
          const opened = await member.open();
          try {
            await settledGoto(opened.page, closureRoutes.account);
            await expect(opened.page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
            await expect(closeAccountLink(opened.page)).toHaveCount(0);
            await settledGoto(opened.page, closureRoutes.page);
            const ui = closureUi(opened.page);
            await expect(ui.alert(closureCopy.accessDenied)).toBeVisible();
            await expect(ui.password).toHaveCount(0);
            await expect(ui.submit).toHaveCount(0);
          } finally {
            await opened.close();
          }
        });
      }

      await test.step('an Admin reads K\'s profile as Closure requested; a Moderator still confirms K\'s Placed Order', async () => {
        const admin = await staffContext(browser, 'admin');
        const moderator = await staffContext(browser, 'moderator');
        try {
          await settledGoto(admin.page, `/admin/users/${storedProfile(f.k.username).id}`);
          await expect(admin.page.getByRole('region', { name: 'Profile', exact: true })).toContainText(closureCopy.adminClosing);
          await settledGoto(moderator.page, staffOrderRoutes.detailPage(f.placed.orderId));
          const detail = staffDetailUi(moderator.page);
          await expect(detail.trackingHeading(f.placed.trackingNumber)).toBeVisible();
          await expect(detail.confirm, 'Confirm order is offered for the Placed Order').toBeEnabled();
          expect((await confirmInPage(moderator.page)).status(), 'the Moderator confirms K\'s Placed Order').toBe(200);
          expect(storedOrderOf(f.placed.trackingNumber).status, 'the Order is Confirmed').toBe('CONFIRMED');
          expect(closureState(f.k.username).accountState, 'K is still closing').toBe('CLOSURE_REQUESTED');
        } finally {
          await admin.context.close();
          await moderator.context.close();
        }
      });
    });
});

test.describe('E2E-46-06 guest credentials stay independent', () => {
  test('E2E-46-06 after K closes a guest tracks, has the password regenerated, cancels, and staff find the guest Orders only',
    t5('@cross-30-46', '@cross-44-46', '@cross-45-46'), async ({ browser, page, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const f = await closingFixture({ api, actors, playwright });
      await requestedClosure(f);
      const profile = storedProfile(f.k.username);
      const closed = closureState(f.k.username);
      const moderator = await staffContext(browser, 'moderator');
      let regenerated = '';

      try {
        await test.step('G tracks the guest Order with its Tracking Number and password (no closure wording)', async () => {
          await page.goto(guestTrackingRoutes.formPage);
          const answer = await trackOrder(page, f.guest.trackingNumber, f.guest.password);
          expect(answer.lookup.status(), 'the guest lookup').toBe(204);
          expect(answer.current?.status(), 'the guest read').toBe(200);
          await expect(page.getByRole('main')).not.toContainText(closureCopy.accountClosing);
        });

        await test.step('M regenerates the password (Ticket 45); the old one is refused and the new one tracks', async () => {
          await settledGoto(moderator.page, staffOrderRoutes.detailPage(f.guest.orderId));
          const guestUi = guestPasswordUi(moderator.page);
          await expect(guestUi.sectionHeading).toBeVisible();
          const result = await regenerateInPage(moderator.page, { methods: ['PRODUCTS'], outcome: 'VERIFIED', note: syntheticNote });
          expect(result.response.status(), 'the regeneration').toBe(200);
          expect(result.password !== null, 'a fresh password was shown').toBe(true);
          regenerated = result.password!;
          await page.goto(guestTrackingRoutes.formPage);
          const refused = await trackOrder(page, f.guest.trackingNumber, f.guest.password);
          expect(refused.lookup.status(), 'the old password is refused').not.toBe(204);
          await page.goto(guestTrackingRoutes.formPage);
          const accepted = await trackOrder(page, f.guest.trackingNumber, regenerated);
          expect(accepted.lookup.status(), 'the new password tracks').toBe(204);
        });

        await test.step('G cancels the guest Order inside the cutoff with the new password', async () => {
          const answer = await cancelInPage(page, isGuestCancelRequest);
          expect(answer.status(), 'the guest cancel').toBe(200);
          await expect(cancelUi(page).chip('CANCELLED')).toBeVisible();
          await expect(page.getByRole('main')).not.toContainText(closureCopy.accountClosing);
          expect(storedOrderOf(f.guest.trackingNumber).status).toBe('CANCELLED');
        });

        await test.step('a signed-out guest checks out with K\'s mobile and gets an Order with its own password', async () => {
          const products = await seedReviewProducts(await actors('admin'), 'Closure guest');
          const second = await guestReviewOrder(playwright, 'plain', products, syntheticRecipient({ mobile: f.k.mobile }));
          const http = await guestSession(playwright, second);
          try {
            expect((await http.get(`${apiUrl}${guestTrackingRoutes.current}`)).status(), 'the new guest Order is readable').toBe(200);
          } finally {
            await http.dispose();
          }
          const search = guestOrdersUi(moderator.page);
          await search.open();
          await search.filterBy({ mobile: f.k.mobile });
          expect((await search.trackingNumbers()).sort(), 'the guest Orders are listed, never K\'s account Orders')
            .toEqual([f.guest.trackingNumber, second.trackingNumber].sort());
          expect(second.password !== regenerated && second.password !== f.guest.password, 'its own password').toBe(true);
        });

        expect(storedProfile(f.k.username), 'K\'s user row is unchanged').toEqual(profile);
        expect(closureState(f.k.username), 'K is still closing with the same request time').toEqual(closed);
      } finally {
        await moderator.context.close();
      }
    });
});
