import { readFileSync, statSync } from 'node:fs';
import type { APIRequestContext, Response } from '@playwright/test';
import { holdNext, loseFirstResponse, otherCode, recordPage } from './accountRecoverySupport';
import { createCategory, expect, token } from './catalogSupport';
import { seedCartProduct, test, waitForHydration, watchStorageWrites } from './cartSupport';
import {
  bindingCookieName, checkoutRoutes, csrfToken, orderIdOf, placeGuestOrderThroughApi, secretForms, storedOrders,
  syntheticRecipient, tablesContaining,
} from './checkoutSupport';
import {
  accessCookie, browserStoreText, bumpCredentialVersion, credentialVersion, endTracking, expectAccessNotice,
  expectEmptyForm, expectOpened, expectRefusedTrack, expectSameRefusal, expectTracked, expectTrackedOrder,
  expectTrackedView, guestAccessCookieName, guestTrackingCopy, guestTrackingRoutes, isCurrentRequest, isEndRequest,
  isLookupRequest, placeGuestOrderInBrowser, rotateGuestCredential, setCookies, trackingApi, trackingResponseWhere,
  trackingUi, trackOrder, expectTextHolds, expectTrackingHeading,
} from './guestTrackingSupport';
import { expectSame, holdsAny, orderHistoryCopy, orderSnapshot } from './orderHistorySupport';
import { encodedForms, urlScanText } from './profileSupport';
import { word } from './searchSupport';
import { completeLogLines, hasStatusLog, serverHtml } from './storefrontSupport';
import { apiLogPath, apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 30 T6 regression, privacy and recovery specs (E2E-30-10, 15, 16, 17) against the real jar, PostgreSQL and
 * the built Next server. Each test places its own guest Orders and keeps within its lookup budget; no Tracking Number,
 * password, cookie value, Order id or recipient is written to a title or log, and comparisons are booleans.
 *
 * Written test-first on 2026-12-08. Before the feature each test fails at its first positive control: a lookup that
 * should open an Order does not answer `204`, or `/track` answers 404.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t30', '@t30-T6', ...extra] });

test.describe('E2E-30-10 R1 placement key', () => {
  test('E2E-30-10 R1: a placement key alone retrieves no password, no Order details and no other Order',
    t6('@regression', '@security', '@cross-25-30'), async ({ page, actors, playwright }) => {
      test.setTimeout(180_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Placement ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} placement`, '17.00');
      const lines = [{ productId: p.id, quantity: 1 }];
      const recipient = syntheticRecipient();
      const g = await placeGuestOrderInBrowser(page, category.id, p, recipient);
      const bindingCookie = (await page.context().cookies()).find((cookie) => cookie.name === bindingCookieName);
      expect(bindingCookie !== undefined, 'the binding cookie of G is held').toBe(true);
      const binding = bindingCookie!.value;
      const h = await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient());
      const [storedG] = storedOrders({ trackingNumbers: [g.trackingNumber] });
      const contexts: APIRequestContext[] = [];
      const fresh = async () => {
        const http = await playwright.request.newContext({ baseURL: apiUrl });
        contexts.push(http);
        return http;
      };
      const gValues = [g.trackingNumber, ...secretForms(g.password), g.placementId, recipient.recipientName, recipient.mobile];
      const hValues = [h.trackingNumber, ...secretForms(h.password)];
      const texts: string[] = [];

      try {
        const http = await fresh();
        const api = trackingApi(http);
        await test.step('step 1: a body with placementId, with or without a Tracking Number, is 400 and opens nothing', async () => {
          for (const body of [{ trackingNumber: g.trackingNumber, placementId: g.placementId }, { placementId: g.placementId }]) {
            const response = await api.lookup(body);
            texts.push(await response.text());
            await expectSameRefusal([response], { status: 400, code: 'INVALID_REQUEST' }, [...gValues, ...hValues]);
          }
        });

        await test.step('step 2: the placementId, binding cookie or request id as the password is 400; H\'s password is the generic 401',
          async () => {
            for (const password of [g.placementId, binding, g.requestId]) {
              const response = await api.lookup({ trackingNumber: g.trackingNumber, password });
              texts.push(await response.text());
              await expectSameRefusal([response], { status: 400, code: 'INVALID_REQUEST' },
                [...gValues, binding, ...hValues]);
            }
            const crossed = await api.lookup({ trackingNumber: g.trackingNumber, password: h.password });
            texts.push(await crossed.text());
            await expectSameRefusal([crossed], { status: 401, code: 'AUTHENTICATION_FAILED' }, [...gValues, ...hValues]);
            expect(await accessCookie(http) === null, 'no refused lookup opened access').toBe(true);
          });

        await test.step('step 3: replaying G\'s placement with its binding cookie and CSRF grants no access', async () => {
          const browserApi = page.request;
          const replay = await browserApi.post(`${apiUrl}${checkoutRoutes.guestOrders}`, {
            headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': await csrfToken(browserApi) },
            data: JSON.stringify(g.body),
          });
          expect(replay.status(), 'the replay is answered as a replay (Ticket 25)').toBe(200);
          expect((await setCookies(replay)).some((cookie) => cookie.name === guestAccessCookieName),
            'the replay sets no access cookie').toBe(false);
          const read = await trackingApi(browserApi).current();
          texts.push(await read.text());
          expect(read.status(), 'GET current after the replay').toBe(401);
        });

        await test.step('step 4: positive control: G\'s real pair opens G only; no answer held H\'s values', async () => {
          await expectOpened(await api.lookup({ trackingNumber: g.trackingNumber, password: g.password }));
          const read = await api.current();
          const text = await read.text();
          texts.push(text);
          expect(read.status(), 'G\'s read').toBe(200);
          expectTrackedOrder(JSON.parse(text), storedG, { placedAt: g.placedAt });
          expect(texts.some((answer) => holdsAny(answer, hValues)), 'no answer of the test holds H\'s values').toBe(false);
        });

        await test.step('step 5: no table holds either password; the positive control finds G in orders', () => {
          expect(tablesContaining([...secretForms(g.password), ...secretForms(h.password)]), 'no stored password').toEqual([]);
          expect(tablesContaining([g.trackingNumber]), 'positive control').toContain('orders');
        });
      } finally {
        for (const context of contexts) await context.dispose();
      }
    });
});

test.describe('E2E-30-15 credential version', () => {
  test('E2E-30-15 the current credential version controls derived access: revocation and simulated regeneration',
    t6('@security', '@recovery'), async ({ page, browser, actors, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Version ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} version`, '15.00');
      const lines = [{ productId: p.id, quantity: 1 }];
      const [a, b, c] = [
        await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient()),
        await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient()),
        await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient()),
      ];
      const [storedA] = storedOrders({ trackingNumbers: [a.trackingNumber] });
      const [storedB] = storedOrders({ trackingNumbers: [b.trackingNumber] });
      const [storedC] = storedOrders({ trackingNumbers: [c.trackingNumber] });
      const others = orderSnapshot([b.trackingNumber, c.trackingNumber]);
      const otherVersions = [credentialVersion(b.trackingNumber), credentialVersion(c.trackingNumber)];
      const ui = trackingUi(page);
      const other = await browser.newContext({ baseURL: frontendUrl });
      const page2 = await other.newPage();
      const http = await playwright.request.newContext({ baseURL: apiUrl });

      const page2StillReadsC = async () => {
        const read = trackingResponseWhere(page2, isCurrentRequest);
        await page2.reload();
        expect((await read).status(), 'page 2 still reads C').toBe(200);
        await expectTrackedView(page2, storedC);
      };
      const reloadShowsNotice = async () => {
        const read = trackingResponseWhere(page, isCurrentRequest);
        await page.reload();
        expect((await read).status(), 'the read with the stale version').toBe(401);
        await expectAccessNotice(page);
        await expect(ui.lines, 'no A data').toHaveCount(0);
      };

      try {
        await page.goto(guestTrackingRoutes.formPage);
        await expectTracked(await trackOrder(page, a.trackingNumber, a.password), storedA, a.placedAt);
        await page2.goto(guestTrackingRoutes.formPage);
        await expectTracked(await trackOrder(page2, c.trackingNumber, c.password), storedC, c.placedAt);

        await test.step('step 1: a version bump revokes A\'s access; the 401 read keeps the cookie', async () => {
          const before = credentialVersion(a.trackingNumber);
          const cookie = (await accessCookie(page.context()))!.value;
          expect(bumpCredentialVersion(a.trackingNumber), 'the bump returns the new version').toBe(before + 1);
          await reloadShowsNotice();
          expect(credentialVersion(a.trackingNumber), 'A\'s version rose by one').toBe(before + 1);
          expect((await accessCookie(page.context()))?.value === cookie, 'a 401 read does not clear the cookie').toBe(true);
          await page2StillReadsC();
        });

        await test.step('step 2: A\'s password opens A again in place, on the same URL', async () => {
          await expectTracked(await trackOrder(page, a.trackingNumber, a.password), storedA, a.placedAt);
          await expectTrackedView(page, storedA, a.placedAt);
        });

        await test.step('step 3: a simulated regeneration revokes A; the old password fails and C\'s password opens A', async () => {
          rotateGuestCredential(a.trackingNumber, c.trackingNumber);
          await reloadShowsNotice();
          await expectRefusedTrack(await trackOrder(page, a.trackingNumber, a.password), 401);
          await expect(ui.alertWith(guestTrackingCopy.mismatch)).toBeVisible();
          await expectTracked(await trackOrder(page, a.trackingNumber, c.password), storedA, a.placedAt);
          await expectTrackedView(page, storedA, a.placedAt);
          await expectTextHolds(ui.main, c.trackingNumber, 'A, not C', false);
          await page2StillReadsC();
        });

        await test.step('B and C are unaffected: B\'s pair opens B, and their rows and versions are unchanged', async () => {
          const api = trackingApi(http);
          await expectOpened(await api.lookup({ trackingNumber: b.trackingNumber, password: b.password }));
          const read = await api.current();
          expect(read.status(), 'B\'s read').toBe(200);
          expectTrackedOrder(await read.json(), storedB, { placedAt: b.placedAt });
          expectSame(orderSnapshot([b.trackingNumber, c.trackingNumber]), others, 'B and C are unchanged');
          expectSame([credentialVersion(b.trackingNumber), credentialVersion(c.trackingNumber)], otherVersions,
            'B\'s and C\'s versions are unchanged');
        });
      } finally {
        await http.dispose();
        await other.close();
      }
    });
});

test.describe('E2E-30-16 privacy', () => {
  test('E2E-30-16 credentials and Order data stay out of URLs, storage, caches, titles, console and the API log',
    t6('@security'), async ({ page, browser, actors, playwright }) => {
      test.setTimeout(240_000);
      const logOffset = statSync(apiLogPath).size;
      const recorded = recordPage(page);
      const writes = await watchStorageWrites(page);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Private ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} private`, '12.00');
      const q = await seedCartProduct(admin, category.id, `${word()} hidden`, '8.00');
      const recipient = syntheticRecipient();
      const g = await placeGuestOrderThroughApi(playwright,
        [{ productId: p.id, quantity: 1 }, { productId: q.id, quantity: 3 }], recipient);
      const [stored] = storedOrders({ trackingNumbers: [g.trackingNumber] });
      const orderId = orderIdOf(g.trackingNumber);
      const ui = trackingUi(page);
      const credentials = [g.trackingNumber, orderId, ...secretForms(g.password)];
      const forms = [...credentials, ...secretForms(g.password).flatMap(encodedForms), ...encodedForms(g.trackingNumber)];
      const recipientValues = [recipient.recipientName, recipient.mobile, recipient.addressLine];
      const privateValues = [...new Set([...forms, ...recipientValues, p.name, q.name])];
      const samples: string[] = [];
      const titles: string[] = [];
      const sample = async () => {
        samples.push(await browserStoreText(page));
        titles.push(await page.title());
      };
      const documents: Response[] = [];
      let lookupRequestId = '';
      let cookieValue = '';

      await test.step('a wrong lookup, then G\'s pair; the disclosure, a reload, Back and Forward', async () => {
        documents.push((await page.goto(guestTrackingRoutes.formPage))!);
        await sample();
        await expectRefusedTrack(await trackOrder(page, g.trackingNumber, otherCode(g.password)), 401);
        const answer = await trackOrder(page, g.trackingNumber, g.password);
        await expectTracked(answer, stored, g.placedAt);
        lookupRequestId = answer.lookup.headers()['x-request-id'] ?? '';
        expect((await answer.current!.text()).includes(orderId), 'the GET current body holds no Order id').toBe(false);
        for (const response of [answer.lookup, answer.current!]) {
          expect(response.headers()['cache-control'] ?? '', 'API answers are no-store').toMatch(/(^|[\s,])no-store($|[\s,])/);
        }
        await ui.disclosureSummary.click();
        await expectTextHolds(ui.disclosure, recipient.addressLine, 'the address');
        await sample();
        const cookie = await accessCookie(page.context());
        expect(cookie !== null && cookie.httpOnly && cookie.sameSite === 'Strict', 'the access cookie is HttpOnly, Strict')
          .toBe(true);
        cookieValue = cookie!.value;
        expect(holdsAny(cookieValue, [g.trackingNumber, ...secretForms(g.password), ...recipientValues]),
          'the cookie holds no Tracking Number, password or recipient value').toBe(false);
        expect(await page.evaluate(() => document.cookie).then((text) => text.includes(guestAccessCookieName)),
          'page scripts cannot read the access cookie').toBe(false);
        const reread = trackingResponseWhere(page, isCurrentRequest);
        documents.push((await page.reload())!);
        expect((await reread).status(), 'the read after the reload').toBe(200);
        await page.goBack();
        await expect(page).toHaveURL(guestTrackingRoutes.formPage);
        await sample();
        await page.goForward();
        await expectTrackedView(page, stored, g.placedAt);
      });

      await test.step('Track another order ends access; /track/order then shows the notice', async () => {
        const ended = await endTracking(page);
        expect(ended.headers()['cache-control'] ?? '', 'DELETE current is no-store').toMatch(/(^|[\s,])no-store($|[\s,])/);
        await page.goto(guestTrackingRoutes.orderPage);
        await expectAccessNotice(page);
        await sample();
      });

      await test.step('both HTML documents are no-store; the server HTML and a fresh context hold no G data', async () => {
        for (const document of documents) {
          expect(document.headers()['cache-control'] ?? '', `${new URL(document.url()).pathname} is no-store`)
            .toMatch(/(^|[\s,])no-store($|[\s,])/);
        }
        const html = await serverHtml(browser, guestTrackingRoutes.orderPage);
        expect(holdsAny(html.html, privateValues), 'the server-rendered /track/order holds no G data').toBe(false);
        const fresh = await browser.newContext({ baseURL: frontendUrl });
        try {
          const other = await fresh.newPage();
          const read = trackingResponseWhere(other, isCurrentRequest);
          await other.goto(guestTrackingRoutes.orderPage);
          expect((await read).status(), 'a fresh context has no access').toBe(401);
          await expectAccessNotice(other);
          expect(holdsAny(await other.locator('body').innerText(), privateValues), 'no shared cache').toBe(false);
        } finally {
          await fresh.close();
        }
      });

      await test.step('without JavaScript the form posts nothing to a URL and nothing reaches the API', async () => {
        const noScript = await browser.newContext({ baseURL: frontendUrl, javaScriptEnabled: false });
        try {
          const plain = await noScript.newPage();
          const apiRequests: string[] = [];
          plain.on('request', (request) => { if (request.url().startsWith(apiUrl)) apiRequests.push(request.method()); });
          await plain.goto(guestTrackingRoutes.formPage);
          const plainUi = trackingUi(plain);
          await plainUi.trackingNumber.fill(g.trackingNumber);
          await plainUi.password.fill(g.password);
          const posted = plain.waitForRequest((request) => request.method() === 'POST'
            && new URL(request.url()).pathname === guestTrackingRoutes.formPage);
          await plainUi.track.click();
          const request = await posted;
          expect(new URL(request.url()).search, 'the submit URL has no query').toBe('');
          expect(holdsAny(request.postData() ?? '', [g.trackingNumber, ...secretForms(g.password), ...forms]),
            'the submit carries neither value (nameless inputs)').toBe(false);
          await plain.waitForLoadState();
          expect(new URL(plain.url()).search, 'the page lands on no URL with a query').toBe('');
          expect(apiRequests, 'no request from the page reached the API').toEqual([]);
        } finally {
          await noScript.close();
        }
      });

      await test.step('no URL, title, console line, history state, stored value or storage write holds G\'s data', async () => {
        await recorded.settled();
        const scanned = [
          ...recorded.urls.map(urlScanText),
          ...recorded.calls.map((call) => urlScanText(`${apiUrl}${call.path}${call.query}`)),
          ...titles, ...recorded.console, ...writes.map((write) => `${write.key}=${write.value}`),
        ];
        expect(scanned.some((text) => holdsAny(text, privateValues)), 'no URL, title, console line or write holds G data')
          .toBe(false);
        // The access cookie carries the Order UUID inside its signed payload by design (D2); the stored text is scanned
        // for everything else, and for the id in clear.
        expect(samples.some((text) => holdsAny(text, privateValues)), 'no browser store sample holds G data').toBe(false);
      });

      await test.step('the API log slice holds the lookup status line and none of G\'s values', async () => {
        let slice = '';
        await expect.poll(() => {
          const log = readFileSync(apiLogPath);
          slice = completeLogLines(log.subarray(logOffset).toString('utf8'));
          return hasStatusLog(slice, lookupRequestId, 204);
        }, { message: 'the lookup status line is logged', timeout: 15_000 }).toBe(true);
        expect(holdsAny(slice, [...privateValues, cookieValue]), 'the API log holds no G value or cookie').toBe(false);
        expect(tablesContaining(secretForms(g.password)), 'only the verifier is stored').toEqual([]);
      });
    });
});

test.describe('E2E-30-17 dependency failure', () => {
  test('E2E-30-17 a failed lookup, read or end shows the retry alert, keeps the state and recovers; a double submit is one lookup',
    t6('@outage', '@recovery'), async ({ page, actors, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Outage ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} outage`, '9.00');
      const g = await placeGuestOrderThroughApi(playwright, [{ productId: p.id, quantity: 1 }], syntheticRecipient());
      const [stored] = storedOrders({ trackingNumbers: [g.trackingNumber] });
      const snapshot = orderSnapshot([g.trackingNumber]);
      const recorded = recordPage(page);
      const ui = trackingUi(page);
      const unavailable = ui.alertWith(guestTrackingCopy.unavailable);
      const fill = async () => {
        await waitForHydration(ui.track);
        await ui.trackingNumber.fill(g.trackingNumber);
        await ui.password.fill(g.password);
      };
      const fieldsKept = async () => {
        expect(await ui.trackingNumber.inputValue() === g.trackingNumber, 'the Tracking Number is kept').toBe(true);
        expect(await ui.password.inputValue() === g.password, 'the password is kept').toBe(true);
      };
      const pressTrack = async () => {
        const looked = trackingResponseWhere(page, isLookupRequest);
        const read = trackingResponseWhere(page, isCurrentRequest);
        await ui.track.click();
        return { lookup: await looked, current: await read };
      };

      await test.step('step 1: a lookup lost to the network shows the retry alert with both fields; Track again opens G', async () => {
        await page.goto(guestTrackingRoutes.formPage);
        const release = await holdNext(page, isLookupRequest);
        await fill();
        await ui.track.click();
        await expect(ui.track).toBeDisabled();
        await expect(ui.track).toHaveAttribute('aria-busy', 'true');
        await expect(ui.track).toHaveText(guestTrackingCopy.submitting);
        release(true);
        await expect(unavailable).toBeVisible();
        await expect(ui.alertWith(guestTrackingCopy.mismatch)).toHaveCount(0);
        await fieldsKept();
        await expectTracked(await pressTrack(), stored, g.placedAt);
        await expectTrackedView(page, stored, g.placedAt);
      });

      await test.step('step 2: a failed read shows the alert with Try again, not the form or Order not found; Try again shows G',
        async () => {
          const release = await holdNext(page, isCurrentRequest);
          await page.reload();
          await expect(ui.loading).toBeVisible();
          release(true);
          await expect(unavailable).toBeVisible();
          await expect(ui.tryAgain).toBeVisible();
          await expect(ui.formHeading).toHaveCount(0);
          await expect(ui.main).not.toContainText(orderHistoryCopy.notFoundTitle);
          const read = trackingResponseWhere(page, isCurrentRequest);
          await ui.tryAgain.click();
          expect((await read).status(), 'the retried read').toBe(200);
          await expectTrackedView(page, stored, g.placedAt);
        });

      await test.step('step 3: a failed end keeps G and its access; a reload still shows G; the second end lands on /track',
        async () => {
          const cookie = (await accessCookie(page.context()))!.value;
          const release = await holdNext(page, isEndRequest);
          await ui.trackAnother.click();
          release(true);
          await expect(unavailable).toBeVisible();
          await expect(page).toHaveURL(guestTrackingRoutes.orderPage);
          await expectTrackingHeading(page, g.trackingNumber);
          expect((await accessCookie(page.context()))?.value === cookie, 'the access cookie is unchanged').toBe(true);
          await recorded.settled();
          const lookupsBefore = recorded.calls.filter((call) => call.path === guestTrackingRoutes.lookup).length;
          const read = trackingResponseWhere(page, isCurrentRequest);
          await page.reload();
          expect((await read).status(), 'the read after the failed end').toBe(200);
          await expectTrackedView(page, stored, g.placedAt);
          await recorded.settled();
          expect(recorded.calls.filter((call) => call.path === guestTrackingRoutes.lookup).length, 'no lookup on reload')
            .toBe(lookupsBefore);
          await endTracking(page);
        });

      await test.step('step 4: a double click on Track sends exactly one lookup', async () => {
        await expectEmptyForm(page);
        await recorded.settled();
        const lookupsBefore = recorded.calls.filter((call) => call.path === guestTrackingRoutes.lookup).length;
        await fill();
        const looked = trackingResponseWhere(page, isLookupRequest);
        await ui.track.dblclick();
        await expectOpened(await looked);
        await expectTrackedView(page, stored, g.placedAt);
        await recorded.settled();
        expect(recorded.calls.filter((call) => call.path === guestTrackingRoutes.lookup).length - lookupsBefore,
          'one lookup request').toBe(1);
      });

      await test.step('step 5: a lost 204 shows the retry alert with both fields; Track again opens G', async () => {
        await endTracking(page);
        const answers = await loseFirstResponse(page, isLookupRequest);
        await fill();
        await ui.track.click();
        await expect(unavailable).toBeVisible();
        await expect.poll(() => answers.map((answer) => answer.status), 'the server answered the lost lookup').toEqual([204]);
        test.info().annotations.push({ type: 'evidence',
          description: `lost Set-Cookie stored by route.fetch: ${await accessCookie(page.context()) !== null}` });
        // The retry must reach the API unrouted: a fulfilled response hides its Set-Cookie from the page.
        await page.unrouteAll({ behavior: 'wait' });
        await fieldsKept();
        await expectTracked(await pressTrack(), stored, g.placedAt);
        await expectTrackedView(page, stored, g.placedAt);
      });

      expectSame(orderSnapshot([g.trackingNumber]), snapshot, 'lookups wrote nothing to G');
    });
});
