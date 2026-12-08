import { readFileSync, statSync } from 'node:fs';
import type { Browser, Route } from '@playwright/test';
import { holdNext, otherCode, recordPage, storedText } from './accountRecoverySupport';
import { ApiSession, apiSuperAdmin, changeRole, findUser, readUserRoles } from './apiSession';
import { expect } from './catalogSupport';
import { test } from './cartSupport';
import {
  formatMobile, guestOrderRoutes, guestOrdersApi, guestOrdersLink, guestOrdersUi,
  guestSearchResponseWhere, isGuestSearchRequest, placeAccountOrder, placeGuestOrder, recordSearchRequests, searchGuestOrders,
  seedGuestOrdersProduct,
} from './guestOrdersSupport';
import { trackingApi } from './guestTrackingSupport';
import { expectHistoryResponse, historyUi, holdsAny, openOrdersFromAccount } from './orderHistorySupport';
import { encodedForms, syntheticMobile, urlScanText } from './profileSupport';
import { expectStaffError } from './staffOrdersSupport';
import { completeLogLines, hasStatusLog } from './storefrontSupport';
import { registerThroughApi, signIn, signedInModerator } from './support';
import { apiLogPath, apiUrl, frontendUrl, grantRole } from './testApi';

/**
 * Ticket 44 T6 regression, security and recovery specs (E2E-44-10…14) against the real jar, PostgreSQL and the built Next
 * server. Each test gives its Orders a fresh unique mobile; the guest list is global, so exact sets are asserted only
 * under that mobile filter. No Tracking Number, mobile, password or recipient is written to a title, log or assertion
 * message; messages name the step. The API halves of E2E-44-11 and 12 are in `guestOrdersApi.spec.ts`.
 *
 * Written test-first on 2026-12-08. Before the feature each test fails at its first positive control: the search route
 * does not answer and `/staff` has no **Guest orders** link.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t44', '@t44-T6', ...extra] });
const expiredStatus = 'Your session has expired. Please sign in again.';

/** A Customer or DeliveryPerson in a fresh context: signed in, then sent away from the guest Order page. */
async function expectTurnedAway(browser: Browser, user: { username: string; password: string }, what: string):
  Promise<void> {
  const context = await browser.newContext({ baseURL: frontendUrl });
  try {
    const page = await context.newPage();
    const searches = recordSearchRequests(page);
    await signIn(page, user.username, user.password);
    await expect(page, `${what}: signed in`).not.toHaveURL(/\/sign-in(?:\?|$)/);
    await page.goto(guestOrderRoutes.page);
    await expect(page, `${what}: sent to the account page`).toHaveURL('/account');
    await expect(guestOrdersUi(page).table, `${what}: no list`).toHaveCount(0);
    await expect(guestOrdersLink(page), `${what}: no Guest orders link`).toHaveCount(0);
    expect(searches, `${what}: no search request`).toEqual([]);
  } finally {
    await context.close();
  }
}

test.describe('E2E-44-10 R1: no public or customer phone lookup, no combined history', () => {
  test('E2E-44-10 R1: anonymous and Customer callers get no list by mobile; a matching mobile never joins histories',
    t6('@regression', '@security', '@cross-30-44', '@cross-33-44'), async ({ page, browser, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const p = await seedGuestOrdersProduct(admin);
      const mobile = syntheticMobile();
      const k = await registerThroughApi(api);
      const a = await placeAccountOrder(api, k, p, mobile);
      const g1 = await placeGuestOrder(playwright, p, mobile);
      const g2 = (await placeGuestOrder(playwright, p, mobile)).trackingNumber;
      const searches = recordSearchRequests(page);

      await test.step('step 1: the API refuses an anonymous caller with 401 and a Customer with 403', async () => {
        for (const body of [{ mobile }, { trackingNumber: g1.trackingNumber }, {}]) {
          const anonymous = await searchGuestOrders(api, null, body);
          expect(anonymous.headers()['www-authenticate'] ?? '', 'the Bearer challenge').toMatch(/^Bearer/);
          await expectStaffError(anonymous, 401, 'AUTHENTICATION_REQUIRED');
          await expectStaffError(await searchGuestOrders(api, 'not-a-token', body), 401, 'AUTHENTICATION_REQUIRED');
        }
        const customer = await ApiSession.signIn(k);
        try {
          for (const body of [{ mobile }, { trackingNumber: g1.trackingNumber }]) {
            await expectStaffError(await guestOrdersApi(customer).search(body), 403, 'ACCESS_DENIED');
          }
        } finally {
          await customer.dispose();
        }
      });

      await test.step('step 2: an anonymous visitor and the Customer open /staff/guest-orders and see no list', async () => {
        await page.goto(guestOrderRoutes.page);
        await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
        await expect(guestOrdersUi(page).table).toHaveCount(0);
        expect(searches, 'no search request while signed out').toEqual([]);
        await expectTurnedAway(browser, k, 'the Customer');
      });

      await test.step('step 3: public guest tracking still needs the Tracking Number and password; no route takes a mobile', async () => {
        const tracking = trackingApi(api);
        const wrong = await tracking.lookup({ trackingNumber: g1.trackingNumber, password: otherCode(g1.password) });
        expect(wrong.status(), 'a wrong password is still refused').toBe(401);
        expect((await tracking.lookup({ mobile })).status(), 'a mobile alone is refused').toBe(400);
        expect((await tracking.lookup({ trackingNumber: g1.trackingNumber, mobile })).status(),
          'a mobile with a Tracking Number is refused').toBe(400);
        expect((await tracking.lookup({ mobile, password: g1.password })).status(), 'a mobile with a password is refused')
          .toBe(400);
      });

      await test.step('step 4: K\'s My orders lists only A, never G1 or G2, though the mobile matches', async () => {
        await signIn(page, k.username, k.password);
        await expect(page).not.toHaveURL(/\/sign-in(?:\?|$)/);
        const listed = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
        const numbers = listed.items.map((entry) => entry.trackingNumber);
        expect(numbers, 'only A').toEqual([a]);
        const history = historyUi(page);
        await expect(history.row(a)).toBeVisible();
        for (const other of [g1.trackingNumber, g2]) await expect(history.row(other)).toHaveCount(0);
        expect(searches, 'the Customer\'s pages sent no guest search').toEqual([]);
      });
    });
});

test.describe('E2E-44-11 wrong actors and a revoked staff session (browser)', () => {
  test('E2E-44-11 a DeliveryPerson sees no list; a demoted Moderator\'s next Filter answers 401 and signs the page out',
    t6('@security', '@cross-08-44'), async ({ page, browser, api }) => {
      test.setTimeout(300_000);
      const d = await registerThroughApi(api);
      grantRole(d.username, 'DELIVERY_PERSON');
      await test.step('step 1: the DeliveryPerson is sent away from /staff/guest-orders', async () => {
        await expectTurnedAway(browser, d, 'the DeliveryPerson');
      });

      const m = await signedInModerator(page);
      const owner = await apiSuperAdmin(api);
      const ui = guestOrdersUi(page);
      try {
        await test.step('step 2: M is demoted with the page open; the next Filter answers 401 and the page signs M out', async () => {
          await ui.load(() => guestOrdersLink(page).click());
          const statuses: number[] = [];
          page.on('response', (response) => {
            if (isGuestSearchRequest(new URL(response.url()), response.request().method())) statuses.push(response.status());
          });
          const id = (await findUser(owner.session, m.username)).id;
          await changeRole(owner.session, id, 'CUSTOMER', (await readUserRoles(owner.session, id)).rolesVersion);
          await ui.mobile.fill(syntheticMobile());
          await ui.filter.click();
          await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
          await expect(page.getByRole('status').filter({ hasText: expiredStatus })).toBeVisible();
          await expect(ui.table, 'no list after the sign-out').toHaveCount(0);
          expect(statuses.length, 'the search reached the server').toBeGreaterThan(0);
          expect(statuses.every((status) => status === 401), 'every search answer is 401, not 403').toBe(true);
        });
      } finally {
        await owner.session.dispose();
      }
    });
});

test.describe('E2E-44-12 invalid input (browser)', () => {
  test('E2E-44-12 an invalid mobile or Tracking Number shows an inline error with focus and sends no request',
    t6(), async ({ page }) => {
      await signedInModerator(page);
      const ui = guestOrdersUi(page);
      await ui.load(() => guestOrdersLink(page).click());
      const searches = recordSearchRequests(page);

      await test.step('both inputs turn browser autofill off', async () => {
        await expect(ui.mobile).toHaveAttribute('autocomplete', 'off');
        await expect(ui.tracking).toHaveAttribute('autocomplete', 'off');
      });

      await test.step('an invalid mobile: the inline error under the field, focus on it, no request', async () => {
        for (const bad of ['0171', '01711+000000', '0171.1000000']) {
          await ui.tracking.fill('');
          await ui.mobile.fill('');
          await ui.clearFilters();
          await expect(ui.mobileError, 'the previous error is gone').toHaveCount(0);
          searches.length = 0; // Clear itself reloads the unfiltered list; only the invalid Filter must send nothing.
          await ui.mobile.fill(bad);
          await ui.filter.click();
          await expect(ui.mobileError, 'the inline mobile error').toBeVisible();
          await expect(ui.mobile, 'focus moves to the invalid field').toBeFocused();
          const errorId = await ui.mobileError.getAttribute('id');
          expect(errorId, 'the error has an id').toBeTruthy();
          expect(((await ui.mobile.getAttribute('aria-describedby')) ?? '').split(/\s+/), 'the input names its error')
            .toContain(errorId);
        }
        expect(searches, 'no request was sent').toEqual([]);
      });

      await test.step('an invalid Tracking Number: the inline error, focus on it, no request', async () => {
        await ui.mobile.fill('');
        await ui.tracking.fill('MW-IIII-0000');
        await ui.filter.click();
        await expect(ui.trackingError, 'the inline Tracking Number error').toBeVisible();
        await expect(ui.tracking, 'focus moves to the invalid field').toBeFocused();
        const errorId = await ui.trackingError.getAttribute('id');
        expect(errorId, 'the error has an id').toBeTruthy();
        expect(((await ui.tracking.getAttribute('aria-describedby')) ?? '').split(/\s+/), 'the input names its error')
          .toContain(errorId);
        expect(searches, 'no request was sent').toEqual([]);
      });

      await test.step('a valid mobile then sends one request and clears the errors', async () => {
        const shown = await ui.filterBy({ mobile: syntheticMobile() });
        expect(shown.items, 'no Order under a fresh mobile').toEqual([]);
        await expect(ui.mobileError).toHaveCount(0);
        await expect(ui.trackingError).toHaveCount(0);
        await expect(ui.empty).toBeVisible();
        expect(searches.length, 'exactly one request was sent').toBe(1);
      });
    });
});

test.describe('E2E-44-13 private data stays out of URLs, titles, storage, console and logs', () => {
  test('E2E-44-13 the mobile and Tracking Number stay out of URLs, titles, storage, console and the API log',
    t6('@security'), async ({ page, actors, playwright }) => {
      test.setTimeout(300_000);
      const logOffset = statSync(apiLogPath).size;
      const recorded = recordPage(page);
      const admin = await actors('admin');
      const p = await seedGuestOrdersProduct(admin);
      const mobile = syntheticMobile();
      const g1 = (await placeGuestOrder(playwright, p, mobile)).trackingNumber;
      const titles: string[] = [];
      const stored: string[] = [];
      const keep = async () => { titles.push(await page.title()); stored.push(await storedText(page)); };
      let signOutId = '';
      await signedInModerator(page);
      const ui = guestOrdersUi(page);

      await test.step('browse, filter by the mobile, by the Tracking Number and by both, reload and sign out', async () => {
        await ui.load(() => guestOrdersLink(page).click());
        await keep();
        await ui.filterBy({ mobile: formatMobile(mobile) });
        await expect(ui.rowLink(g1)).toBeVisible();
        await keep();
        await ui.filterBy({ trackingNumber: g1 });
        await keep();
        await ui.filterBy({ mobile, trackingNumber: g1 });
        await keep();
        expect(new URL(page.url()).search, 'the page URL holds no query').toBe('');
        const reloadAnswer = guestSearchResponseWhere(page);
        const reloaded = await ui.reload();
        const reloadBody = JSON.parse((await reloadAnswer).request().postData() ?? '{}') as Record<string, unknown>;
        expect(reloaded.page, 'the reload shows page 0').toBe(0);
        expect('mobile' in reloadBody || 'trackingNumber' in reloadBody, 'the reload sends no filter').toBe(false);
        expect(reloadBody.page ?? 0, 'the reload asks for page 0').toBe(0);
        await expect(ui.mobile, 'empty inputs after a reload').toHaveValue('');
        await expect(ui.tracking).toHaveValue('');
        await keep();
        const signedOut = page.waitForResponse((answer) => new URL(answer.url()).pathname === '/api/auth/logout');
        await page.getByRole('button', { name: 'Sign out', exact: true }).click();
        signOutId = (await signedOut).headers()['x-request-id'] ?? '';
        expect(signOutId, 'the sign-out carried an X-Request-ID').not.toBe('');
        await keep();
      });

      await recorded.settled();
      const secrets = [mobile, formatMobile(mobile), `+88${mobile}`, `88${mobile}`, g1].flatMap(encodedForms);
      const searches = recorded.calls.filter((call) => call.path === guestOrderRoutes.search);

      await test.step('no mobile or Tracking Number in URLs, titles, storage or console', async () => {
        expect(searches.length, 'positive control: search calls were recorded').toBeGreaterThan(0);
        expect(titles.length, 'positive control: titles were read').toBeGreaterThan(0);
        const urls = [...recorded.urls.map(urlScanText),
          ...recorded.calls.map((call) => urlScanText(`${apiUrl}${call.path}${call.query}`))].join('\n');
        for (const [what, text] of Object.entries({
          URLs: urls, titles: titles.join('\n'), storage: stored.join('\n'), console: recorded.console.join('\n'),
        })) {
          expect(holdsAny(text, secrets), `no private value in ${what}`).toBe(false);
        }
      });

      await test.step('the API log after the offset holds the sign-out status line and neither value', async () => {
        let slice = '';
        await expect.poll(() => {
          const log = readFileSync(apiLogPath);
          slice = completeLogLines(log.subarray(logOffset).toString('utf8'));
          return hasStatusLog(log.toString('utf8'), signOutId, 204);
        }, { message: 'the API log has the sign-out\'s correlated status line', timeout: 10_000 }).toBe(true);
        expect(hasStatusLog(slice, signOutId, 204), 'positive control: the slice holds the sign-out status line').toBe(true);
        expect(holdsAny(slice, secrets), 'the log holds neither the mobile nor the Tracking Number').toBe(false);
      });
    });
});

test.describe('E2E-44-14 load failure and Try again', () => {
  test('E2E-44-14 a failed search shows Try again that repeats the filter; the last answer wins',
    t6('@outage', '@recovery'), async ({ page, actors, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const p = await seedGuestOrdersProduct(admin);
      const [m1, m2] = [syntheticMobile(), syntheticMobile()];
      const g1 = (await placeGuestOrder(playwright, p, m1)).trackingNumber;
      const g2 = (await placeGuestOrder(playwright, p, m2)).trackingNumber;
      await signedInModerator(page);
      const ui = guestOrdersUi(page);
      await ui.load(() => guestOrdersLink(page).click());

      await test.step('step 1: an aborted search shows the alert and Try again, no rows; Try again repeats the filter', async () => {
        const searchRoute = (url: URL) => url.origin === apiUrl && url.pathname === guestOrderRoutes.search;
        const abort = (route: Route) => route.abort('failed');
        await page.route(searchRoute, abort);
        await ui.mobile.fill(m1);
        await ui.tracking.fill('');
        await ui.filter.click();
        await expect(ui.alert).toBeVisible();
        await expect(ui.tryAgain).toBeVisible();
        await expect(ui.rows, 'no rows').toHaveCount(0);
        await expect(ui.empty, 'not the empty state').toHaveCount(0);
        await page.unroute(searchRoute, abort);
        const shown = await ui.load(() => ui.tryAgain.click());
        expect(shown.items.map((item) => item.trackingNumber), 'Try again repeats the same filter').toEqual([g1]);
        await expect(ui.alert).toHaveCount(0);
        await expect(ui.rowLink(g1)).toBeVisible();
      });

      await test.step('step 2: the first search is held, a second Filter is answered, and only the second\'s rows show', async () => {
        const release = await holdNext(page, isGuestSearchRequest);
        const requested = page.waitForRequest((request) => isGuestSearchRequest(new URL(request.url()), request.method()));
        await ui.mobile.fill(m1);
        await ui.tracking.fill('');
        await ui.filter.click();
        const held = await requested;
        const second = await ui.filterBy({ mobile: m2 });
        expect(second.items.map((item) => item.trackingNumber), 'the second answer lists G2').toEqual([g2]);
        await expect(ui.rowLink(g2)).toBeVisible();
        release();
        await held.response();
        await page.evaluate(() => new Promise((resolve) => { setTimeout(resolve, 300); }));
        expect(await ui.trackingNumbers(), 'the late first answer did not replace the page').toEqual([g2]);
        await expect(ui.alert, 'the late answer raised no error').toHaveCount(0);
        await expect(ui.rowLink(g2), 'the second answer\'s rows remain').toBeVisible();
        await expect(ui.rowLink(g1)).toHaveCount(0);
      });
    });
});
