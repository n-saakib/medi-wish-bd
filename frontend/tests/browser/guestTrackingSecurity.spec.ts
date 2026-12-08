import type { APIRequestContext, APIResponse } from '@playwright/test';
import { otherCode, recordPage } from './accountRecoverySupport';
import { createCategory, expect, token } from './catalogSupport';
import { seedCartProduct, test } from './cartSupport';
import {
  placeAccountOrderThroughApi, placeGuestOrderThroughApi, secretForms, storedOrders, syntheticRecipient, tablesContaining,
  type StoredOrder,
} from './checkoutSupport';
import {
  accessCookie, expectEmptyForm, expectOpened, expectRefusedTrack, expectSameRefusal, expectTracked, expectTrackedOrder,
  expectTrackedView, guestPromptLink, guestTrackingCopy, guestTrackingRoutes, isCurrentRequest, lookupAttemptLimit,
  trackingApi, trackingResponseWhere, trackingUi, trackOrder, unknownTrackingNumber, userCount, expectTextHolds,
} from './guestTrackingSupport';
import {
  expectHistoryResponse, expectSame, historyResponseWhere, historyUi, openOrdersFromAccount, orderHistoryRoutes,
  orderSnapshot,
} from './orderHistorySupport';
import { ProfileApi, syntheticFullName, syntheticMobile } from './profileSupport';
import { word } from './searchSupport';
import { register, registerThroughApi, syntheticCustomer } from './support';
import { apiUrl } from './testApi';

/**
 * Ticket 30 T6 security specs (E2E-30-11…14): enumeration, the per-Tracking-Number limit, no contact lookup or
 * claiming, and Order-scoped access, against the real jar, PostgreSQL and the built Next server. Each case keeps its
 * stated lookup budget (the limiter lives for the whole run). No Tracking Number, password, cookie value or recipient is
 * written to a title or log, and comparisons are booleans.
 *
 * Written test-first on 2026-12-08. Before the feature each test fails at its first positive control: `/track` answers
 * 404 or a correct pair does not open its Order.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t30', '@t30-T6', ...extra] });

type Placed = { trackingNumber: string; password: string; placedAt: string };

/** Request contexts opened by one test (one per browser session), all disposed by `close`. */
function sessions(playwright: { request: { newContext(options: { baseURL: string }): Promise<APIRequestContext> } }) {
  const contexts: APIRequestContext[] = [];
  return {
    async open(): Promise<APIRequestContext> {
      const http = await playwright.request.newContext({ baseURL: apiUrl });
      contexts.push(http);
      return http;
    },
    async close(): Promise<void> {
      for (const context of contexts) await context.dispose();
    },
  };
}

/** A successful API lookup of `order` in its own context: `204` and a `200` read of exactly that Order. */
async function expectApiOpens(http: APIRequestContext, order: Placed, stored: StoredOrder): Promise<void> {
  const api = trackingApi(http);
  await expectOpened(await api.lookup({ trackingNumber: order.trackingNumber, password: order.password }));
  const read = await api.current();
  expect(read.status(), 'the read after the lookup').toBe(200);
  expectTrackedOrder(await read.json(), stored, { placedAt: order.placedAt });
}

test.describe('E2E-30-11 enumeration', () => {
  test('E2E-30-11 crossed, wrong, unknown and account-Order pairs get one identical refusal at the API and on the page',
    t6('@security', '@cross-25-30', '@cross-33-30'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Enumerate ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} enumerate`, '14.00');
      const lines = [{ productId: p.id, quantity: 1 }];
      const mobile = syntheticMobile();
      const a = await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient({ mobile }));
      const b = await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient({ mobile }));
      const k = await registerThroughApi(api);
      const c = (await placeAccountOrderThroughApi(api, k, lines, syntheticRecipient())).order.trackingNumber;
      const u = unknownTrackingNumber();
      const wrong = otherCode(a.password);
      const [storedA] = storedOrders({ trackingNumbers: [a.trackingNumber] });
      const [storedB] = storedOrders({ trackingNumbers: [b.trackingNumber] });
      const pairs = [
        { trackingNumber: a.trackingNumber, password: b.password }, { trackingNumber: b.trackingNumber, password: a.password },
        { trackingNumber: a.trackingNumber, password: wrong }, { trackingNumber: u, password: a.password },
        { trackingNumber: c, password: a.password },
      ];
      const absent = [a.trackingNumber, b.trackingNumber, c, ...secretForms(a.password), ...secretForms(b.password)];
      const opened = sessions(playwright);

      try {
        await test.step('the five wrong pairs get one identical 401 at the API, with no value and no cookie', async () => {
          const api30 = trackingApi(await opened.open());
          const responses: APIResponse[] = [];
          const timings: string[] = [];
          for (const [index, pair] of pairs.entries()) {
            const started = performance.now();
            responses.push(await api30.lookup(pair));
            timings.push(`row ${index + 1}: ${Math.round(performance.now() - started)} ms`);
          }
          await expectSameRefusal(responses, { status: 401, code: 'AUTHENTICATION_FAILED' }, absent);
          // Known rows 1–3, unknown row 4, account row 5; equalization is owned by U-B4 and V4.
          test.info().annotations.push({ type: 'timing', description: timings.join(', ') });
        });

        await test.step('the page shows the same alert after each of the five, keeps /track and sets no cookie', async () => {
          const ui = trackingUi(page);
          await page.goto(guestTrackingRoutes.formPage);
          for (const [index, pair] of pairs.entries()) {
            await expectRefusedTrack(await trackOrder(page, pair.trackingNumber, pair.password), 401);
            await expect(ui.alertWith(guestTrackingCopy.mismatch), `the alert after pair ${index + 1}`).toBeVisible();
            if (index === 0) await expect(ui.alert, 'the first alert has focus').toBeFocused();
            await expect(page).toHaveURL(guestTrackingRoutes.formPage);
            expect(await accessCookie(page.context()) === null, `no cookie after pair ${index + 1}`).toBe(true);
          }
        });

        await test.step('positive control: A\'s and B\'s correct pairs open their own Order', async () => {
          await expectApiOpens(await opened.open(), a, storedA);
          await expectApiOpens(await opened.open(), b, storedB);
        });
      } finally {
        await opened.close();
      }
    });
});

test.describe('E2E-30-12 rate limit', () => {
  test('E2E-30-12 the attempt after the limit is 429 with the generic message, for known and unknown Tracking Numbers alike',
    t6('@security'), async ({ page, actors, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Limit ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} limit`, '11.00');
      const lines = [{ productId: p.id, quantity: 1 }];
      const a = await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient());
      const b = await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient());
      const [storedB] = storedOrders({ trackingNumbers: [b.trackingNumber] });
      const u = unknownTrackingNumber();
      const wrongs = Array.from({ length: 2 * lookupAttemptLimit + 1 }, () => otherCode(a.password));
      const ui = trackingUi(page);
      const opened = sessions(playwright);
      let limitedBody: Record<string, unknown> = {};

      try {
        await test.step('step 1: five wrong passwords for A fail; A\'s correct pair is then 429 with the A8 alert', async () => {
          await page.goto(guestTrackingRoutes.formPage);
          for (const wrong of wrongs.slice(0, lookupAttemptLimit)) {
            await expectRefusedTrack(await trackOrder(page, a.trackingNumber, wrong), 401);
            await expect(ui.alertWith(guestTrackingCopy.mismatch)).toBeVisible();
          }
          const limited = await trackOrder(page, a.trackingNumber, a.password);
          await expectRefusedTrack(limited, 429);
          const body = await limited.lookup.json() as Record<string, unknown>;
          expect(body.code, 'the limit code').toBe('TOO_MANY_ATTEMPTS');
          expect(Object.keys(body).sort(), 'the bounded envelope').toEqual(['code', 'message', 'requestId']);
          limitedBody = { ...body, requestId: undefined };
          await expect(ui.alertWith(guestTrackingCopy.tooManyAttempts)).toBeVisible();
          await expect(ui.alertWith(guestTrackingCopy.mismatch)).toHaveCount(0);
          await expect(ui.lines, 'no Order shows').toHaveCount(0);
          expect(await ui.trackingNumber.inputValue() === a.trackingNumber, 'the Tracking Number is kept').toBe(true);
          expect(await ui.password.inputValue() === a.password, 'the password is kept').toBe(true);
          expect(await accessCookie(page.context()) === null, 'no cookie is set').toBe(true);
        });

        await test.step('step 2: the unknown U answers the same 429 after five wrong lookups (no existence signal)', async () => {
          const api30 = trackingApi(await opened.open());
          const failures: APIResponse[] = [];
          for (const wrong of wrongs.slice(lookupAttemptLimit, 2 * lookupAttemptLimit)) {
            failures.push(await api30.lookup({ trackingNumber: u, password: wrong }));
          }
          await expectSameRefusal(failures, { status: 401, code: 'AUTHENTICATION_FAILED' }, [u]);
          const limited = await api30.lookup({ trackingNumber: u, password: wrongs[2 * lookupAttemptLimit] });
          await expectSameRefusal([limited], { status: 429, code: 'TOO_MANY_ATTEMPTS' }, [u]);
          expectSame({ ...await limited.json() as Record<string, unknown>, requestId: undefined }, limitedBody,
            'the unknown Tracking Number\'s 429 equals A\'s apart from requestId');
        });

        await test.step('step 3: B is unaffected (the limit is per Tracking Number)', async () => {
          await expectApiOpens(await opened.open(), b, storedB);
          expect(tablesContaining(wrongs.flatMap(secretForms)), 'no wrong password is stored').toEqual([]);
        });
      } finally {
        await opened.close();
      }
    });
});

test.describe('E2E-30-13 no contact lookup or claiming', () => {
  test('E2E-30-13 no contact lookup, no account and no claiming: a later account with the same mobile sees no guest Order',
    t6('@security', '@cross-02-30', '@cross-03-30', '@cross-33-30'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Claim ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} claim`, '16.00');
      const mobile = syntheticMobile();
      const recipient = syntheticRecipient({ mobile });
      const g = await placeGuestOrderThroughApi(playwright, [{ productId: p.id, quantity: 1 }], recipient);
      const [stored] = storedOrders({ trackingNumbers: [g.trackingNumber] });
      const o = await placeGuestOrderThroughApi(playwright, [{ productId: p.id, quantity: 1 }], syntheticRecipient());
      const [storedO] = storedOrders({ trackingNumbers: [o.trackingNumber] });
      const snapshot = orderSnapshot([g.trackingNumber]);
      const users = userCount();
      const k = { ...syntheticCustomer(), mobile };
      const recorded = recordPage(page);
      const ui = trackingUi(page);
      const history = historyUi(page);
      const opened = sessions(playwright);

      try {
        await test.step('step 1: signed out, /track has only the two fields and tracking G opens no account', async () => {
          await page.goto(guestTrackingRoutes.formPage);
          await expect(ui.inputs, 'exactly two inputs').toHaveCount(2);
          await expect(ui.main.getByLabel(/mobile|email|phone/i), 'no contact field').toHaveCount(0);
          await expectTracked(await trackOrder(page, g.trackingNumber, g.password), stored, g.placedAt);
          await expectTrackedView(page, stored, g.placedAt);
          expect(userCount(), 'no users row was added').toBe(users);
          const names = (await page.context().cookies()).map((cookie) => cookie.name);
          expect(names.some((name) => /refresh|session/i.test(name)), 'no session cookie').toBe(false);
          await expect(page.getByRole('link', { name: 'Sign in' }), 'the header still offers Sign in').toBeVisible();
        });

        await test.step('step 2: K registers with the same mobile and tracks G again; K\'s session is untouched', async () => {
          await register(page, k);
          await page.goto(guestTrackingRoutes.formPage);
          await expectTracked(await trackOrder(page, g.trackingNumber, g.password), stored, g.placedAt);
          await page.goto('/account');
          await expect(page.getByText(k.mobile, { exact: true }), 'K is still signed in').toBeVisible();
        });

        await test.step('step 3: My orders is empty with the guest prompt; the links lead to /track and back; G is unclaimed',
          async () => {
            const first = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
            expect(first.totalItems, 'K has no Orders').toBe(0);
            await expect(history.empty).toBeVisible();
            await expect(history.main).toContainText(guestTrackingCopy.guestPrompt);
            await guestPromptLink(page).click();
            await expectEmptyForm(page);
            await expect(ui.main, 'the /track prompt for account Orders').toContainText(guestTrackingCopy.signedInPrompt);
            const listed = historyResponseWhere(page);
            await ui.myOrders.click();
            await expect(page).toHaveURL(orderHistoryRoutes.listPage);
            const second = await expectHistoryResponse(await listed, { page: 0 });
            expect(second.totalItems, 'still no Orders').toBe(0);
            await expect(history.empty, 'still empty on the second visit').toBeVisible();
            await expect(history.main, 'the guest prompt on the second visit').toContainText(guestTrackingCopy.guestPrompt);
            await recorded.settled();
            expect(recorded.calls.filter((call) => call.path.startsWith(orderHistoryRoutes.list))
              .some((call) => call.text.includes(g.trackingNumber)), 'G is in no history response').toBe(false);
            expect(storedOrders({ trackingNumbers: [g.trackingNumber] })[0].customerUsername === null, 'G is unclaimed').toBe(true);
            expectSame(orderSnapshot([g.trackingNumber]), snapshot, 'G is unchanged');

            await ProfileApi.forUser(api, k).save({ fullName: syntheticFullName(), mobile: syntheticMobile() });
            const read = trackingResponseWhere(page, isCurrentRequest);
            await page.goto(guestTrackingRoutes.orderPage);
            const answer = await read;
            expect(answer.status(), 'G\'s access is still held').toBe(200);
            expectTrackedOrder(await answer.json(), stored, { placedAt: g.placedAt });
            await ui.disclosureSummary.click();
            await expectTextHolds(ui.disclosure, `${recipient.recipientName} · ${recipient.mobile}`, 'G\'s recipient and mobile');
          });

        await test.step('step 4: contact-only and contact-plus lookups are 400; GET current ignores a mobile query', async () => {
          const http = await opened.open();
          const api30 = trackingApi(http);
          for (const body of [{ mobile }, { email: k.email }, { trackingNumber: g.trackingNumber, mobile }]) {
            await expectSameRefusal([await api30.lookup(body)], { status: 400, code: 'INVALID_REQUEST' },
              [g.trackingNumber, recipient.recipientName]);
          }
          const plain = await api30.current();
          const queried = await api30.current(`?mobile=${mobile}`);
          expect(queried.status() === plain.status(), 'the query changes nothing').toBe(true);
          expect((await queried.text()).includes(g.trackingNumber), 'no Order is returned for a mobile').toBe(false);
          // With another Order's access held, the mobile query still reads only that Order, never G.
          const holder = await opened.open();
          await expectApiOpens(holder, o, storedO);
          const held = await trackingApi(holder).current(`?mobile=${mobile}`);
          expect((await held.text()).includes(g.trackingNumber), 'a held access never reads G for a mobile').toBe(false);
          expect(held.status(), 'the mobile query reads the held Order').toBe(200);
          expectTrackedOrder(await held.json(), storedO, { placedAt: o.placedAt });
          expect(userCount(), 'only K was added').toBe(users + 1);
        });
      } finally {
        await opened.close();
      }
    });
});

test.describe('E2E-30-14 order-scoped access', () => {
  test('E2E-30-14 one Order\'s access never opens another; one slot per browser',
    t6('@security'), async ({ page, actors, playwright }) => {
      test.setTimeout(180_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Scope ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} scoped`, '10.00');
      const q = await seedCartProduct(admin, category.id, `${word()} second`, '12.00');
      const a = await placeGuestOrderThroughApi(playwright, [{ productId: p.id, quantity: 1 }], syntheticRecipient());
      const b = await placeGuestOrderThroughApi(playwright, [{ productId: q.id, quantity: 2 }], syntheticRecipient());
      const [storedA] = storedOrders({ trackingNumbers: [a.trackingNumber] });
      const [storedB] = storedOrders({ trackingNumbers: [b.trackingNumber] });
      const opened = sessions(playwright);

      try {
        await test.step('step 1: A\'s access reads only A; a query or a crossed lookup never reaches B and keeps A', async () => {
          const http = await opened.open();
          const api30 = trackingApi(http);
          await expectApiOpens(http, a, storedA);
          const cookie = (await accessCookie(http))!.value;
          const queried = await api30.current(`?trackingNumber=${b.trackingNumber}`);
          expect((await queried.text()).includes(b.trackingNumber), 'the query form never returns B').toBe(false);
          expect(queried.status(), 'the query form reads A').toBe(200);
          expectTrackedOrder(await queried.json(), storedA, { placedAt: a.placedAt });
          await expectSameRefusal([await api30.lookup({ trackingNumber: b.trackingNumber, password: a.password })],
            { status: 401, code: 'AUTHENTICATION_FAILED' },
            [a.trackingNumber, b.trackingNumber, ...secretForms(a.password)]);
          expect((await accessCookie(http))?.value === cookie, 'a failed lookup leaves access unchanged').toBe(true);
          const read = await api30.current();
          expect(read.status(), 'A is still readable').toBe(200);
          expectTrackedOrder(await read.json(), storedA, { placedAt: a.placedAt });
        });

        await test.step('step 2: tab 1 tracks A, tab 2 tracks B; reloaded tab 1 shows exactly B (one slot)', async () => {
          const tab2 = await page.context().newPage();
          await page.goto(guestTrackingRoutes.formPage);
          await expectTracked(await trackOrder(page, a.trackingNumber, a.password), storedA, a.placedAt);
          await tab2.goto(guestTrackingRoutes.formPage);
          await expectTracked(await trackOrder(tab2, b.trackingNumber, b.password), storedB, b.placedAt);
          await expectTrackedView(page, storedA, a.placedAt);
          const read = trackingResponseWhere(page, isCurrentRequest);
          await page.reload();
          expect((await read).status(), 'tab 1 reads the slot').toBe(200);
          await expectTrackedView(page, storedB, b.placedAt);
          expect((await trackingUi(page).main.innerText()).includes(p.name), 'no A text in tab 1').toBe(false);
          await tab2.close();
        });
      } finally {
        await opened.close();
      }
    });
});
