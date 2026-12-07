import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { holdNext, recordPage, storedText } from './accountRecoverySupport';
import { createCategory, expect, token } from './catalogSupport';
import {
  accountCartApi, addFromCard, cartApi, loadWithAccountCart, openCart, seedCartProduct, signInWithCart, signOutOfAccount,
  test,
} from './cartSupport';
import {
  checkoutTotal, checkoutUi, expectCheckoutError, fillRecipient, isPlacementRequest, loseCheckoutAnswer, lostBody,
  openCheckoutByLink, orderIdOf, placeAccountOrderThroughApi, placeGuestOrderThroughApi, ready, storedOrders,
  syntheticRecipient,
} from './checkoutSupport';
import {
  detailResponseWhere, detailUi, expectDetailResponse, expectHistoryResponse, expectSame, expectSameNotFound, historyApi,
  historyResponseWhere, historyUi, holdsAny, isDetailRequest, isHistoryRequest, openOrdersFromAccount, orderHistoryCopy,
  orderHistoryRoutes, orderSnapshot, rawAccountPlacement, seedAccountOrders,
} from './orderHistorySupport';
import { encodedForms, expectError, ProfileApi, setAccountState, syntheticMobile, urlScanText } from './profileSupport';
import { word } from './searchSupport';
import { completeLogLines, hasStatusLog, openStorefront, storefront } from './storefrontSupport';
import { registerThroughApi, syntheticCustomer } from './support';
import { apiLogPath, apiUrl } from './testApi';

/**
 * Ticket 33 T6 regression, security and recovery specs (E2E-33-10, 12, 15, 16) against the real jar, PostgreSQL and
 * the built Next server. Each test creates its own Products, Customers and Orders. No Tracking Number, Order id,
 * password, contact or recipient is written to a title, log or assertion message; messages name the step.
 *
 * Written test-first on 2026-12-07. Before the feature each test fails at its first positive control: the history
 * route answers 404 and `/account` has no **My orders** link.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t33', '@t33-T6', ...extra] });

const expiredStatus = 'Your session has expired. Please sign in again.';
const accountLink = (page: Page) => page.getByRole('banner').locator('a[href="/account"]');

/** Ends the browser's session on the server as a sign-out elsewhere (as `accountCartRegression.spec.ts` R-1). */
async function endSessionElsewhere(page: Page): Promise<void> {
  // The account link renders only after the session restore finished, so MW_REFRESH is no longer being rotated.
  await expect(accountLink(page)).toBeVisible();
  const { csrfToken } = await (await page.request.get(`${apiUrl}/api/auth/csrf`)).json() as { csrfToken: string };
  expect((await page.request.post(`${apiUrl}/api/auth/logout`, { headers: { 'X-XSRF-TOKEN': csrfToken } })).status(),
    'the sign-out elsewhere').toBe(204);
}

/** The private values of stored Orders: Tracking Numbers, recipients and product names. */
function orderValues(trackingNumbers: string[]): string[] {
  return storedOrders({ trackingNumbers }).flatMap((order) => [order.trackingNumber, order.recipientName, order.mobile,
    order.addressLine, order.originalTotal, ...order.lines.map((line) => line.name)]);
}

test.describe('E2E-33-10 R1 tampering reveals nothing; contacts never link Orders', () => {
  test('E2E-33-10 R1: foreign, guest, unknown and malformed ids answer one 404; a mobile change and reuse link no Order',
    t6('@regression', '@security', '@cross-02-33', '@cross-11-33', '@cross-25-33'),
    async ({ page, actors, api, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Tamper ${token()}`);
      const pa = await seedCartProduct(admin, category.id, `${word()} own`, '12.00');
      const pb = await seedCartProduct(admin, category.id, `${word()} foreign`, '14.00');
      const pg = await seedCartProduct(admin, category.id, `${word()} guest`, '16.00');
      const k = await registerThroughApi(api);
      const l = await registerThroughApi(api);
      const m1 = k.mobile;
      const [a] = await seedAccountOrders(api, k, 1, pa);
      const [b] = await seedAccountOrders(api, l, 1, pb);
      const bId = (await expectHistoryResponse(await historyApi(ProfileApi.forUser(api, l)).list(), { page: 0 })).items[0].id;
      const g = (await placeGuestOrderThroughApi(playwright, [{ productId: pg.id, quantity: 1 }],
        syntheticRecipient({ mobile: m1 }))).trackingNumber;
      const gId = orderIdOf(g);
      const unknown = randomUUID();
      const badId = 'not-a-uuid';
      const kAuth = ProfileApi.forUser(api, k);
      const kHistory = historyApi(kAuth);
      const [storedA] = storedOrders({ trackingNumbers: [a] });
      const aSnapshot = orderSnapshot([a]);
      const gSnapshot = orderSnapshot([g]);
      expect(gSnapshot[0].customerUsername, 'G is a guest Order').toBeNull();
      expect(gSnapshot[0].hasVerifier, 'G has its guest verifier').toBe(true);
      const foreign = [...orderValues([b, g]), bId, gId];
      const history = historyUi(page);
      const details = detailUi(page);
      let aId = '';

      await test.step('step 1: K reads A at the API; B, G, U and a malformed id answer one 404; userId is refused', async () => {
        const listed = await expectHistoryResponse(await kHistory.list(), { page: 0 });
        expect(listed.items.map((item) => item.trackingNumber), 'K\'s list is exactly A').toEqual([a]);
        aId = listed.items[0].id;
        await expectDetailResponse(await kHistory.detail(aId), storedA, { id: aId, placedAt: listed.items[0].placedAt });
        await expectSameNotFound([await kHistory.detail(bId), await kHistory.detail(gId), await kHistory.detail(unknown),
          await kHistory.detail(badId)], foreign);
        const refused = await kHistory.list(`?userId=${randomUUID()}`);
        expect(refused.status(), 'a userId parameter is refused').toBe(400);
        await expectError(refused, 400, 'INVALID_REQUEST');
      });

      await test.step('step 2: in the browser B, G and U show the same Order not found view with none of their values', async () => {
        await signInWithCart(page, k);
        const texts: string[] = [];
        for (const id of [bId, gId, unknown]) {
          const answered = detailResponseWhere(page);
          await page.goto(orderHistoryRoutes.detailPage(id));
          expect((await answered).status(), 'the tampered detail read answers 404').toBe(404);
          await expect(details.notFoundHeading).toBeVisible();
          await expect(details.notFoundText).toBeVisible();
          texts.push(await details.main.innerText());
        }
        expect(texts.every((text) => text === texts[0]), 'the three not-found views are identical').toBe(true);
        expect(holdsAny(texts.join('\n'), foreign), 'no foreign or guest value is shown').toBe(false);
      });

      const n = { ...syntheticCustomer(), mobile: m1 };
      await test.step('step 3: K changes the mobile and N registers with the old one; neither sees another Order', async () => {
        const m2 = syntheticMobile();
        expect((await kAuth.save({ mobile: m2 })).mobile, 'K\'s mobile is M2').toBe(m2);
        await registerThroughApi(api, n);
        await signInWithCart(page, k);
        await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
        await expect.poll(() => history.trackingNumbers(), 'K still sees exactly A').toEqual([a]);
        const after = await expectHistoryResponse(await kHistory.list(), { page: 0 });
        expect(after.items.map((item) => item.trackingNumber), 'K\'s API list is exactly A').toEqual([a]);
        expect(after.items[0].id === aId, 'A keeps its id').toBe(true);

        await signOutOfAccount(page);
        await signInWithCart(page, n);
        const empty = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
        expect(empty.totalItems, 'N has no Orders').toBe(0);
        await expect(history.empty).toBeVisible();
        await expect(history.rows).toHaveCount(0);
      });

      expectSame(orderSnapshot([g]), gSnapshot, 'G is unchanged: still a guest Order with its verifier');
      expectSame(orderSnapshot([a]), aSnapshot, 'A is unchanged');
    });
});

test.describe('E2E-33-12 signed out, ended and closing sessions', () => {
  test('E2E-33-12 signed out goes to sign-in; an ended session expires; a closing account reads its whole history read-only',
    t6('@security', '@cross-03-33', '@cross-11-33', '@cross-25-33'), async ({ page, actors, api }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Sessions ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} session`, '19.00');
      const k = await registerThroughApi(api);
      const [a2, a] = await seedAccountOrders(api, k, 2, p);
      const kAuth = ProfileApi.forUser(api, k);
      const kHistory = historyApi(kAuth);
      const listed = await expectHistoryResponse(await kHistory.list(), { page: 0 });
      const aId = listed.items.find((item) => item.trackingNumber === a)!.id;
      const history = historyUi(page);
      const details = detailUi(page);
      const recorded = recordPage(page);

      try {
        await test.step('step 1: signed out, both pages go to sign-in; the API answers 401 without or with a bad Bearer', async () => {
          for (const path of [orderHistoryRoutes.listPage, orderHistoryRoutes.detailPage(aId)]) {
            await page.goto(path);
            await expect(page, 'a signed-out history page goes to sign-in').toHaveURL('/sign-in');
          }
          await recorded.settled();
          expect(recorded.calls.filter((call) => call.path.startsWith(orderHistoryRoutes.list)), 'no history request')
            .toEqual([]);
          for (const path of [orderHistoryRoutes.list, orderHistoryRoutes.detail(aId)]) {
            for (const headers of [{}, { Authorization: 'Bearer not-a-token' }] as Record<string, string>[]) {
              const refused = await api.get(`${apiUrl}${path}`, { headers });
              expect(refused.status(), 'a signed-out history read is refused').toBe(401);
              await expectError(refused, 401, 'AUTHENTICATION_REQUIRED');
            }
          }
        });

        await test.step('step 2: K opens A; after a sign-out elsewhere My orders ends on sign-in with the expiry status', async () => {
          await signInWithCart(page, k);
          await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
          const opened = detailResponseWhere(page);
          await history.rowLink(a).click();
          expect((await opened).status(), 'A\'s details read').toBe(200);
          await expect(details.trackingHeading(a)).toBeVisible();
          await endSessionElsewhere(page);
          await details.backLink.click();
          await expect(page).toHaveURL('/sign-in');
          await expect(page.getByRole('status').filter({ hasText: expiredStatus })).toBeVisible();
          await expect(details.trackingHeading(a), 'A\'s details are gone').toHaveCount(0);
        });

        await test.step('step 3: while closing, details, list and API bodies are unchanged; placement answers 409', async () => {
          await signInWithCart(page, k);
          await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
          await expect.poll(() => history.trackingNumbers()).toEqual([a2, a]);
          const listText = await history.main.innerText();
          const opened = detailResponseWhere(page);
          await history.rowLink(a).click();
          expect((await opened).status(), 'A\'s details read (control)').toBe(200);
          await expect(details.trackingHeading(a)).toBeVisible();
          const detailText = await details.main.innerText();
          const apiList = await (await kHistory.list()).text();
          const apiDetail = await (await kHistory.detail(aId)).text();
          const lines = [{ productId: p.id, quantity: 1 }];
          await accountCartApi(api, k).seed(lines);
          const quote = await cartApi(api).quote(lines);

          setAccountState(k.username, 'CLOSURE_REQUESTED');
          const reread = detailResponseWhere(page);
          await page.reload();
          expect((await reread).status(), 'the closing account reads A').toBe(200);
          await expect(details.trackingHeading(a)).toBeVisible();
          expect(await details.main.innerText(), 'the details are unchanged while closing').toBe(detailText);
          const relisted = historyResponseWhere(page);
          await details.backLink.click();
          await expectHistoryResponse(await relisted, { page: 0 });
          await expect.poll(() => history.trackingNumbers()).toEqual([a2, a]);
          expect(await history.main.innerText(), 'the list is unchanged while closing').toBe(listText);
          expectSame(JSON.parse(await (await kHistory.list()).text()), JSON.parse(apiList), 'the API list is unchanged');
          expectSame(JSON.parse(await (await kHistory.detail(aId)).text()), JSON.parse(apiDetail), 'the API detail is unchanged');

          await expectCheckoutError(await rawAccountPlacement(api, kAuth, lines, syntheticRecipient(),
            checkoutTotal(quote.summary.items)), 409, 'ACCOUNT_CLOSING');
          const still = await expectHistoryResponse(await kHistory.list(), { page: 0 });
          expect(still.items.map((item) => item.trackingNumber), 'the list still holds A2 and A only').toEqual([a2, a]);
        });
      }
      finally {
        setAccountState(k.username, 'ACTIVE');
      }
    });
});

test.describe('E2E-33-15 private data stays out of URLs, titles, storage, console and logs', () => {
  test('E2E-33-15 Tracking Numbers, ids, recipients, contacts and tokens stay out of URLs, titles, storage, console and logs',
    t6('@security'), async ({ page, actors, api }) => {
      test.setTimeout(240_000);
      const logOffset = statSync(apiLogPath).size;
      const recorded = recordPage(page);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Private ${token()}`);
      const p1 = await seedCartProduct(admin, category.id, `${word()} private one`, '13.00');
      const p2 = await seedCartProduct(admin, category.id, `${word()} private two`, '15.00');
      const pb = await seedCartProduct(admin, category.id, `${word()} private other`, '17.00');
      const k = await registerThroughApi(api);
      const l = await registerThroughApi(api);
      const r1 = syntheticRecipient();
      const r2 = syntheticRecipient();
      const t1 = (await placeAccountOrderThroughApi(api, k, [{ productId: p1.id, quantity: 1 }], r1)).order.trackingNumber;
      const t2 = (await placeAccountOrderThroughApi(api, k, [{ productId: p2.id, quantity: 1 }], r2)).order.trackingNumber;
      const [b] = await seedAccountOrders(api, l, 1, pb);
      const bId = (await expectHistoryResponse(await historyApi(ProfileApi.forUser(api, l)).list(), { page: 0 })).items[0].id;
      const history = historyUi(page);
      const details = detailUi(page);
      const titles: string[] = [];
      const stored: string[] = [];
      const keep = async () => { titles.push(await page.title()); stored.push(await storedText(page)); };
      const ids: string[] = [];
      let notFoundText = '';
      let signOutId = '';

      await test.step('browse the list, both details and disclosures, reload, a foreign id, then sign out', async () => {
        await signInWithCart(page, k);
        const listed = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
        ids.push(...listed.items.map((item) => item.id));
        await expect.poll(() => history.trackingNumbers()).toEqual([t2, t1]);
        await keep();
        for (const trackingNumber of [t2, t1]) {
          const opened = detailResponseWhere(page);
          await history.rowLink(trackingNumber).click();
          expect((await opened).status(), 'a detail read').toBe(200);
          await expect(details.trackingHeading(trackingNumber)).toBeVisible();
          await expect(page, 'the details title').toHaveTitle(new RegExp(orderHistoryCopy.detailTitle));
          await details.disclosureSummary.click();
          await expect(details.placedTime).toBeVisible();
          await keep();
          const reread = detailResponseWhere(page);
          await page.reload();
          expect((await reread).status(), 'the detail read after a reload').toBe(200);
          await keep();
          const relisted = historyResponseWhere(page);
          await details.backLink.click();
          await relisted;
        }
        const missing = detailResponseWhere(page);
        await page.goto(orderHistoryRoutes.detailPage(bId));
        const response = await missing;
        expect(response.status(), 'the foreign id answers 404').toBe(404);
        notFoundText = await response.text();
        await expect(details.notFoundHeading).toBeVisible();
        await keep();
        const signedOut = page.waitForResponse((answer) => new URL(answer.url()).pathname === '/api/auth/logout');
        await signOutOfAccount(page);
        signOutId = (await signedOut).headers()['x-request-id'] ?? '';
        expect(signOutId, 'the sign-out carried an X-Request-ID').not.toBe('');
        await keep();
      });

      await recorded.settled();
      const trackingNumbers = [t1, t2, b];
      const recipients = [r1, r2].flatMap((recipient) => [recipient.recipientName, recipient.mobile, recipient.addressLine]);
      const productNames = [p1.name, p2.name, pb.name];
      const tokens = recorded.calls.filter((call) => ['/api/auth/login', '/api/auth/refresh'].includes(call.path)
        && call.status === 200 && call.text !== '').map((call) => (JSON.parse(call.text) as { accessToken: string }).accessToken);
      expect(tokens.length, 'positive control: an access token was issued to the page').toBeGreaterThan(0);
      const pageUrls = recorded.urls.map(urlScanText);
      const apiUrls = recorded.calls.map((call) => urlScanText(`${apiUrl}${call.path}${call.query}`));
      const urls = [...pageUrls, ...apiUrls].join('\n');
      const storage = stored.join('\n');
      const consoleText = recorded.console.join('\n');

      await test.step('Tracking Numbers appear in no URL, title, storage or console message', async () => {
        expect(pageUrls.some((url) => url.includes(orderHistoryRoutes.listPage)), 'positive control: URLs were recorded')
          .toBe(true);
        expect(titles.length, 'positive control: titles were read').toBeGreaterThan(0);
        for (const [what, text] of Object.entries({ URLs: urls, titles: titles.join('\n'), storage, console: consoleText })) {
          expect(holdsAny(text, trackingNumbers), `no Tracking Number in ${what}`).toBe(false);
        }
      });

      await test.step('Order ids appear only as the last path segment of the history routes', async () => {
        const all = [...recorded.urls, ...recorded.calls.map((call) => `${apiUrl}${call.path}${call.query}`)];
        expect(all.some((url) => holdsAny(url, ids)), 'positive control: an Order id was in a path').toBe(true);
        for (const url of all) {
          const parsed = new URL(url);
          for (const id of [...ids, bId]) {
            if (!url.includes(id)) continue;
            expect([orderHistoryRoutes.detailPage(id), orderHistoryRoutes.detail(id)], 'an id is only a last path segment')
              .toContain(parsed.pathname);
            expect(parsed.search.includes(id), 'an id is never in a query').toBe(false);
          }
        }
      });

      await test.step('recipients, contacts, the password, the token and product names stay out of URLs, storage and console', async () => {
        const secrets = [...recipients, k.email, k.password, ...tokens, ...productNames].flatMap(encodedForms);
        for (const [what, text] of Object.entries({ URLs: urls, storage, console: consoleText })) {
          expect(holdsAny(text, secrets), `no private value in ${what}`).toBe(false);
        }
        expect(holdsAny(storage, ids), 'web storage holds no history or details').toBe(false);
      });

      await test.step('responses: the list holds no delivery or line data; the foreign 404 holds none of B\'s values', async () => {
        const lists = recorded.calls.filter((call) => call.path === orderHistoryRoutes.list && call.status === 200);
        expect(lists.length, 'positive control: a list answer was recorded').toBeGreaterThan(0);
        expect(lists.some((call) => holdsAny(call.text, [...recipients, ...productNames])), 'no list holds line or delivery data')
          .toBe(false);
        expect(holdsAny(notFoundText, [...orderValues([b]), bId]), 'the 404 holds none of B\'s values').toBe(false);
      });

      await test.step('the API log after the offset holds the sign-out status line and none of the values', async () => {
        let slice = '';
        await expect.poll(() => {
          const log = readFileSync(apiLogPath);
          slice = completeLogLines(log.subarray(logOffset).toString('utf8'));
          return hasStatusLog(log.toString('utf8'), signOutId, 204);
        }, { message: 'the API log has the sign-out\'s correlated status line', timeout: 10_000 }).toBe(true);
        expect(hasStatusLog(slice, signOutId, 204), 'positive control: the slice holds the sign-out status line').toBe(true);
        expect(holdsAny(slice, [...trackingNumbers, ...ids, bId, ...recipients, ...productNames]), 'the log holds no Order value')
          .toBe(false);
      });
    });
});

test.describe('E2E-33-16 load failures, retry, freshness and a lost placement answer', () => {
  test('E2E-33-16 a failed list or details load offers Try again; reloads are fresh; a lost placement is listed once',
    t6('@outage', '@recovery', '@cross-25-33'), async ({ page, actors, api }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Outage ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} outage`, '21.00');
      const k = await registerThroughApi(api);
      const [first] = await seedAccountOrders(api, k, 1, p);
      const history = historyUi(page);
      const details = detailUi(page);
      const ui = checkoutUi(page);
      const isHistory = (request: { url(): string; method(): string }) => isHistoryRequest(new URL(request.url()), request.method());
      const isDetail = (request: { url(): string; method(): string }) => isDetailRequest(new URL(request.url()), request.method());
      await signInWithCart(page, k);
      await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });

      await test.step('step 1: a failed first load shows the alert with Try again beside it; Try again shows the rows', async () => {
        const release = await holdNext(page, isHistoryRequest);
        const requested = page.waitForRequest(isHistory);
        await page.reload();
        await requested;
        release(true);
        await expect(history.alert).toBeVisible();
        await expect(history.tryAgain).toBeVisible();
        await expect(history.alert.getByRole('button', { name: orderHistoryCopy.retry }), 'Try again is outside the alert')
          .toHaveCount(0);
        await expect(history.empty).toHaveCount(0);
        await expect(history.rows).toHaveCount(0);
        const retried = historyResponseWhere(page);
        await history.tryAgain.click();
        await expectHistoryResponse(await retried, { page: 0 });
        await expect(history.rowLink(first)).toBeVisible();
        await expect(history.alert).toHaveCount(0);
      });

      let newest = '';
      await test.step('step 2: an Order placed meanwhile is first after a reload', async () => {
        newest = (await placeAccountOrderThroughApi(api, k, [{ productId: p.id, quantity: 1 }], syntheticRecipient()))
          .order.trackingNumber;
        const listed = historyResponseWhere(page);
        await page.reload();
        await expectHistoryResponse(await listed, { page: 0 });
        await expect.poll(() => history.trackingNumbers(), 'the new Order is first').toEqual([newest, first]);
      });

      await test.step('step 3: a failed details load shows the alert, not the not-found view; a reload shows the details', async () => {
        const release = await holdNext(page, isDetailRequest);
        const requested = page.waitForRequest(isDetail);
        await history.rowLink(newest).click();
        await requested;
        release(true);
        await expect(details.alert).toBeVisible();
        await expect(details.tryAgain).toBeVisible();
        await expect(details.notFoundHeading).toHaveCount(0);
        const reread = detailResponseWhere(page);
        await page.reload();
        expect((await reread).status(), 'the detail read after the reload').toBe(200);
        await expect(details.trackingHeading(newest)).toBeVisible();
      });

      await test.step('step 4: a lost placement answer, Try again, then My orders from both routes lists it once, first', async () => {
        const before = storedOrders({ customer: k.username }).length;
        await loadWithAccountCart(page, () => openStorefront(page, `/categories/${category.id}`));
        await addFromCard(storefront(page).card(p.name), p.name);
        await openCart(page);
        await openCheckoutByLink(page);
        await ready(ui, { account: true, items: '21.00' });
        await fillRecipient(ui, syntheticRecipient());
        const lose = await loseCheckoutAnswer(page, isPlacementRequest);
        await ui.placeOrder.click();
        await lose.arrived();
        await lose.stop();
        expect(lose.answers[0].status, 'the server created the Order').toBe(201);
        const lost = lostBody(lose.answers[0]).order.trackingNumber;
        expect(storedOrders({ customer: k.username }), 'the server stored one more Order').toHaveLength(before + 1);
        await ui.tryAgain.click();
        await expect(ui.placedHeading).toBeVisible();
        await expect(ui.trackingCode, 'the replay shows the same Tracking Number').toHaveText(lost);

        const listed = historyResponseWhere(page);
        await ui.myOrders.click();
        await expect(page).toHaveURL(orderHistoryRoutes.listPage);
        await expectHistoryResponse(await listed, { page: 0 });
        await expect.poll(() => history.trackingNumbers(), 'listed once, first, from Order placed')
          .toEqual([lost, newest, first]);
        await page.goto('/account');
        await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
        await expect.poll(() => history.trackingNumbers(), 'listed once, first, from the account page')
          .toEqual([lost, newest, first]);
        expect(storedOrders({ customer: k.username }), 'the replay stored nothing more').toHaveLength(before + 1);
      });
    });
});
