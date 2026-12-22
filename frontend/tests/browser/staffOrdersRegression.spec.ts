import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import type { Browser, Page, Request } from '@playwright/test';
import { formatDateTime, holdNext, loseFirstResponse, recordPage, storedText } from './accountRecoverySupport';
import { AddressApi, syntheticAddress } from './addressSupport';
import { profileAccessRowIds, profileDetailFields } from './adminProfileSupport';
import {
  apiStaff, apiSuperAdmin, ApiSession, changeRole, expectError, findUser, listUsers, putRole, readUserRoles,
  storedRoles,
} from './apiSession';
import { createCategory, expect, getProduct, token } from './catalogSupport';
import { accountCartApi, loadWithAccountCart, seedCartProduct, signInWithCart, test } from './cartSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, isPlacementRequest, loseCheckoutAnswer, lostBody,
  orderIdOf, placeAccountOrderThroughApi, placeGuestOrderThroughApi, placementResponseWhere, ready, recipientOf,
  secretForms, storedOrders, syntheticRecipient,
} from './checkoutSupport';
import { allDiscounts, discountDraft } from './discountSupport';
import { expectTracked, guestTrackingRoutes, trackingUi, trackOrder } from './guestTrackingSupport';
import { holdsAny, orderHistoryCopy } from './orderHistorySupport';
import { encodedForms, ProfileApi, setAccountState, storedProfile, syntheticFullName, urlScanText } from './profileSupport';
import { customerMessagesPath } from './notificationFailuresSupport';
import { word } from './searchSupport';
import {
  confirmInPage, expectStaffDetailResponse, expectStaffError, expectStaleAnswer, findInQueue, isConfirmRequest,
  isQueueRequest, isStaffDetailRequest, openStaffDetail, orderEventCounts, queueHit, queueResponseWhere, queueUi,
  staffDetailResponseWhere,
  staffDetailUi, staffOrderRoutes, staffOrdersApi, staffOrdersCopy, staffOrdersLink, staffQueuePageSize, statusEvents,
  storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog } from './storefrontSupport';
import { registerThroughApi, signIn, signInStaff, signedInModerator } from './support';
import { apiLogPath, apiUrl, frontendUrl, grantRole } from './testApi';

/**
 * Ticket 34 T6 regression, security and recovery specs (E2E-34-10…16) against the real jar, PostgreSQL and the built
 * Next server. Each test creates its own Products, Customers, staff and Orders; the staff queue is global, so rows are
 * found through the API first. No Tracking Number, Order id, password, contact or recipient is written to a title, log
 * or assertion message; messages name the step.
 *
 * Written test-first on 2026-12-08. Before the feature each test fails at its first positive control: the staff Order
 * routes answer 404 and `/staff` has no **Orders** link.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t34', '@t34-T6', ...extra] });
const expiredStatus = 'Your session has expired. Please sign in again.';
const adminDenied = 'Only Admins can manage users.';
const discountsDenied = 'You don’t have permission to do that.';

/** Shows the row of `trackingNumber` under `filter`, checks it is on the page the API reports and returns that page. */
async function expectRowWhereApiSays(page: Page, session: ApiSession, trackingNumber: string,
  filter: 'PLACED' | 'CONFIRMED' | 'ALL', what: string): Promise<number> {
  const hit = await queueHit(session, trackingNumber, filter);
  const shown = await queueUi(page).showRow(trackingNumber, filter);
  expect(shown.pageIndex, `${what}: the row is on the page findInQueue reports`).toBe(hit.pageIndex);
  return shown.pageIndex;
}

/** The single audit row of an Order names `username` (a boolean check, so the username is never printed). */
function expectOneAuditRowBy(trackingNumber: string, username: string, what: string): void {
  const events = statusEvents(trackingNumber);
  expect(events, `${what}: one audit row`).toHaveLength(1);
  expect(events[0].actor === username, `${what}: the audit row names the expected actor`).toBe(true);
}

function isConfirm(request: Request): boolean {
  return isConfirmRequest(new URL(request.url()), request.method());
}

/**
 * Counts the page's confirm requests: every request sent (`sent`), and the outcomes that are not a `401` the session
 * client resends after a refresh (`outcomes`: a non-`401` answer or a network failure), by Order path.
 */
function countConfirms(page: Page) {
  const sent: string[] = [];
  const outcomes: string[] = [];
  page.on('request', (request) => { if (isConfirm(request)) sent.push(new URL(request.url()).pathname); });
  page.on('requestfailed', (request) => { if (isConfirm(request)) outcomes.push(new URL(request.url()).pathname); });
  page.on('requestfinished', (request) => {
    if (!isConfirm(request)) return;
    void request.response().then((response) => {
      if (response?.status() !== 401) outcomes.push(new URL(request.url()).pathname);
    });
  });
  return {
    sent: (orderId: string) => sent.filter((path) => path === staffOrderRoutes.confirm(orderId)).length,
    outcomes: (orderId: string) => outcomes.filter((path) => path === staffOrderRoutes.confirm(orderId)).length,
  };
}

/** A Customer or DeliveryPerson in a fresh context: signed in, then sent away from both staff Order pages. */
async function expectTurnedAway(browser: Browser, user: { username: string; password: string }, orderId: string,
  what: string): Promise<void> {
  const context = await browser.newContext({ baseURL: frontendUrl });
  try {
    const page = await context.newPage();
    const staffCalls: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith(staffOrderRoutes.queue)) staffCalls.push(request.method());
    });
    await signIn(page, user.username, user.password);
    await expect(page, `${what}: signed in`).not.toHaveURL(/\/sign-in(?:\?|$)/);
    for (const path of [staffOrderRoutes.queuePage, staffOrderRoutes.detailPage(orderId)]) {
      await page.goto(path);
      await expect(page, `${what}: sent to the account page`).toHaveURL('/account');
    }
    await expect(staffOrdersLink(page), `${what}: no Orders link`).toHaveCount(0);
    expect(staffCalls, `${what}: no staff Order request`).toEqual([]);
  } finally {
    await context.close();
  }
}

test.describe('E2E-34-10 R1 Moderator boundaries', () => {
  test('E2E-34-10 R1: a Moderator sees no address book or full profile and gains no pricing or user administration',
    t6('@regression', '@security', '@cross-08-34', '@cross-12-34', '@cross-13-34'), async ({ page, actors, api }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Boundary ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} boundary`, '25.00');
      const book = await AddressApi.register(api);
      const k = book.user;
      const [s1, s2, s3] = [syntheticAddress({ isDefault: true }), syntheticAddress({ label: 'Work' }),
        syntheticAddress({ label: 'Parents' })];
      for (const address of [s1, s2, s3]) expect((await book.create(address)).status(), 'K saves an address').toBe(201);
      const fullName = syntheticFullName();
      await ProfileApi.forUser(api, k).save({ fullName });
      const a = (await placeAccountOrderThroughApi(api, k, [{ productId: p.id, quantity: 1 }], recipientOf(s1)))
        .order.trackingNumber;
      const aId = orderIdOf(a);
      const kId = storedProfile(k.username).id;
      expect(s1.recipientName !== fullName && s1.mobile !== k.mobile, 'S1 differs from the profile').toBe(true);
      const accessBefore = profileAccessRowIds(kId);
      const recorded = recordPage(page);
      const queue = queueUi(page);
      const detail = staffDetailUi(page);
      const pageTexts: string[] = [];
      const m = await signedInModerator(page);
      const mSession = await ApiSession.signIn(m);
      const others = [s2, s3].flatMap((address) => [address.recipientName, address.mobile, address.addressLine]);
      const profileValues = [k.email, k.mobile, k.username, fullName, kId];
      const profileOnlyKeys = profileDetailFields.filter((key) => !['id', 'mobile'].includes(key));
      try {
        await test.step('step 1: M browses the queue and A\'s detail with every disclosure open, and reads both by API', async () => {
          await expect(staffOrdersLink(page), '/staff shows Orders').toBeVisible();
          await expect(page.getByRole('link', { name: 'Users and roles', exact: true })).toHaveCount(0);
          await expect(page.getByRole('link', { name: 'Discounts', exact: true })).toHaveCount(0);
          await queue.load(() => staffOrdersLink(page).click());
          await expectRowWhereApiSays(page, mSession, a, 'PLACED', 'A under Placed');
          pageTexts.push(await page.locator('body').innerText());
          const opened = staffDetailResponseWhere(page);
          await queue.rowLink(a).click();
          await expectStaffDetailResponse(await opened, storedOrderOf(a), { id: aId });
          for (const disclosure of [detail.deliveryDetails, detail.payment, detail.history]) await detail.open(disclosure);
          for (const value of Object.values(recipientOf(s1))) {
            await expect(detail.deliveryDetails, 'control: the delivery snapshot is S1').toContainText(value);
          }
          await expect(detail.main.locator('a[href^="/admin"], a[href^="/account"]'), 'no link to a profile or history')
            .toHaveCount(0);
          await expect(page.locator(`a[href*="${kId}"]`), 'no link naming K').toHaveCount(0);
          pageTexts.push(await page.locator('body').innerText());

          const texts = [await (await staffOrdersApi(mSession).detail(aId)).text(),
            await (await staffOrdersApi(mSession).queue('?status=PLACED&page=0')).text()];
          await recorded.settled();
          const staffAnswers = [...texts, ...recorded.calls
            .filter((call) => call.path.startsWith(staffOrderRoutes.queue)).map((call) => call.text)];
          expect(staffAnswers.length, 'positive control: the page\'s staff Order answers were recorded')
            .toBeGreaterThan(texts.length);
          const scanned = [...texts, ...recorded.calls.map((call) => call.text), ...pageTexts,
            ...recorded.urls.map(urlScanText)];
          expect(scanned.some((text) => holdsAny(text, others)), 'no unused saved address').toBe(false);
          expect(scanned.some((text) => holdsAny(text, profileValues)), 'no profile value of K').toBe(false);
          expect(staffAnswers.some((text) => profileOnlyKeys.some((key) => text.includes(`"${key}"`))),
            'no full-profile key in any staff Order answer').toBe(false);
        });

        await test.step('step 2: the admin pages show the access-denied state; /staff/discounts the permission alert', async () => {
          for (const path of ['/admin/users', `/admin/users/${kId}`]) {
            await page.goto(path);
            await expect(page.getByRole('alert').filter({ hasText: adminDenied })).toBeVisible();
            await expect(page.getByRole('table')).toHaveCount(0);
            await expect(page.getByText(k.username)).toHaveCount(0);
          }
          await page.goto('/staff/discounts');
          await expect(page.getByRole('main').getByRole('alert')).toHaveText(discountsDenied);
          await expect(page.getByRole('table')).toHaveCount(0);
        });

        await test.step('step 3: user search, full profile, pricing, a Discount and a role change answer 403', async () => {
          const product = await getProduct(admin, p.id);
          await expectError(await listUsers(mSession, { username: k.username }), 403, 'ACCESS_DENIED');
          await expectError(await mSession.call('GET', `/api/admin/users/${kId}/profile`), 403, 'ACCESS_DENIED');
          await expectError(await mSession.call('PUT', `/api/staff/products/${p.id}/pricing`,
            { data: { sellingPrice: '1.00', mrp: null, version: product.version } }), 403, 'ACCESS_DENIED');
          await expectError(await mSession.call('POST', '/api/staff/discounts', { data: discountDraft('PRODUCT', p.id) }),
            403, 'ACCESS_DENIED');
          await expectError(await putRole(mSession, kId, 'MODERATOR', 0), 403, 'ACCESS_DENIED');
          expect((await getProduct(admin, p.id)).sellingPrice, 'P\'s price is unchanged').toBe('25.00');
          for (const status of ['ACTIVE', 'SCHEDULED'] as const) {
            expect((await allDiscounts(admin, status)).some((discount) => discount.targetId === p.id),
              `no ${status} Discount on P`).toBe(false);
          }
          expect(storedRoles(k.username), 'K is still a Customer only').toEqual(['CUSTOMER']);
          expect(profileAccessRowIds(kId), 'no Ticket 13 profile access was recorded').toEqual(accessBefore);
        });
      } finally {
        await mSession.dispose();
      }
    });
});

test.describe('E2E-34-11 wrong actors and a revoked staff session', () => {
  test('E2E-34-11 signed-out callers, Customers and DeliveryPersons are refused; a demoted Moderator is signed out',
    t6('@security', '@cross-03-34', '@cross-08-34'), async ({ page, browser, actors, api }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Actors ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} actors`, '18.00');
      const c = await registerThroughApi(api);
      const a = (await placeAccountOrderThroughApi(api, c, [{ productId: p.id, quantity: 1 }], syntheticRecipient()))
        .order.trackingNumber;
      const aId = orderIdOf(a);
      const d = await registerThroughApi(api);
      grantRole(d.username, 'DELIVERY_PERSON');
      const json = { 'Content-Type': 'application/json' };

      await test.step('step 1: signed out, the pages go to sign-in and the API answers 401', async () => {
        const staffCalls: string[] = [];
        page.on('request', (request) => {
          if (new URL(request.url()).pathname.startsWith(staffOrderRoutes.queue)) staffCalls.push(request.method());
        });
        for (const path of [staffOrderRoutes.queuePage, staffOrderRoutes.detailPage(aId)]) {
          await page.goto(path);
          await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
        }
        expect(staffCalls, 'no staff Order request while signed out').toEqual([]);
        const callers: Record<string, string>[] = [{}, { Authorization: 'Bearer not-a-token' }];
        for (const headers of callers) {
          await expectStaffError(await api.get(staffOrderRoutes.queue, { headers }), 401, 'AUTHENTICATION_REQUIRED');
          await expectStaffError(await api.get(staffOrderRoutes.detail(aId), { headers }), 401, 'AUTHENTICATION_REQUIRED');
          await expectStaffError(await api.post(staffOrderRoutes.confirm(aId),
            { headers: { ...json, ...headers }, data: '{"version":0}' }), 401, 'AUTHENTICATION_REQUIRED');
        }
      });

      await test.step('step 2: C and D are sent to /account in the browser and refused with 403 by the API', async () => {
        await expectTurnedAway(browser, c, aId, 'the Customer');
        await expectTurnedAway(browser, d, aId, 'the DeliveryPerson');
        for (const user of [c, d]) {
          const session = await ApiSession.signIn(user);
          try {
            const calls = staffOrdersApi(session);
            await expectStaffError(await calls.queue(), 403, 'ACCESS_DENIED');
            await expectStaffError(await calls.detail(aId), 403, 'ACCESS_DENIED');
            await expectStaffError(await calls.confirm(aId, 0), 403, 'ACCESS_DENIED');
          } finally {
            await session.dispose();
          }
        }
        expect(storedOrderOf(a).status, 'C cannot confirm C\'s own Order').toBe('PLACED');
      });

      const m = await signedInModerator(page);
      const owner = await apiSuperAdmin(api);
      const mId = (await findUser(owner.session, m.username)).id;
      let demoted = false;
      try {
        await test.step('step 3: M is demoted with A open; the confirm answers 401 and the page signs M out', async () => {
          const opened = await openStaffDetail(page, aId, storedOrderOf(a));
          expect(opened.status, 'A is Placed').toBe('PLACED');
          const statuses: number[] = [];
          page.on('response', (response) => { if (isConfirm(response.request())) statuses.push(response.status()); });
          await changeRole(owner.session, mId, 'CUSTOMER', (await readUserRoles(owner.session, mId)).rolesVersion);
          demoted = true;
          const ui = staffDetailUi(page);
          await ui.confirm.click();
          await expect(ui.dialog).toBeVisible();
          await ui.dialogConfirm.click();
          await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
          await expect(page.getByRole('status').filter({ hasText: expiredStatus })).toBeVisible();
          expect(statuses.length, 'the confirm reached the server').toBeGreaterThan(0);
          expect(statuses.every((status) => status === 401), 'every confirm answer is 401, not 403').toBe(true);
          expect(storedOrderOf(a).status, 'A stays Placed').toBe('PLACED');
          expect(statusEvents(a), 'no audit row').toEqual([]);
          expect(orderEventCounts(a), 'no confirmation event').toEqual({ ORDER_PLACED: 1 });
        });
      } finally {
        if (demoted) {
          await changeRole(owner.session, mId, 'MODERATOR', (await readUserRoles(owner.session, mId)).rolesVersion);
        }
        await owner.session.dispose();
      }

      await test.step('step 4: M, a Moderator again, signs in with the password and confirms A once', async () => {
        await signInStaff(page, m);
        await openStaffDetail(page, aId, storedOrderOf(a));
        const body = await expectStaffDetailResponse(await confirmInPage(page), storedOrderOf(a), { id: aId });
        expect(body.status, 'A is Confirmed').toBe('CONFIRMED');
        expectOneAuditRowBy(a, m.username, 'A');
      });
    });
});

test.describe('E2E-34-12 already confirmed and unknown Orders', () => {
  test('E2E-34-12 a confirmed Order offers no Confirm and refuses a repeat; a closing account\'s Order confirms; unknown ids show not found',
    t6('@security'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Again ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} again`, '16.00');
      const lines = [{ productId: p.id, quantity: 1 }];
      const a = (await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient())).trackingNumber;
      const l = await registerThroughApi(api);
      const b = (await placeAccountOrderThroughApi(api, l, lines, syntheticRecipient())).order.trackingNumber;
      const [aId, bId] = [orderIdOf(a), orderIdOf(b)];
      const mod = await apiStaff(api, 'MODERATOR');
      const detail = staffDetailUi(page);
      setAccountState(l.username, 'CLOSURE_REQUESTED');
      try {
        await expectStaffDetailResponse(await staffOrdersApi(mod.session).confirm(aId, 0), storedOrderOf(a), { id: aId });
        await signedInModerator(page);

        await test.step('A, freshly opened, offers no Confirm; a repeat confirm by API answers 409 and changes nothing', async () => {
          const opened = await openStaffDetail(page, aId, storedOrderOf(a));
          expect([opened.status, opened.version], 'Confirmed at version 1').toEqual(['CONFIRMED', 1]);
          await expect(detail.statusChip('CONFIRMED')).toBeVisible();
          await expect(detail.confirm, 'no Confirm control').toHaveCount(0);
          const before = { events: statusEvents(a), outbox: orderEventCounts(a) };
          await expectStaleAnswer(await staffOrdersApi(mod.session).confirm(aId, opened.version));
          expect({ events: statusEvents(a), outbox: orderEventCounts(a) }, 'audit and events unchanged').toEqual(before);
        });

        await test.step('B of a closing account is listed under Placed and confirms with 200', async () => {
          const queue = queueUi(page);
          await queue.open();
          await expectRowWhereApiSays(page, mod.session, b, 'PLACED', 'B under Placed');
          const opened = staffDetailResponseWhere(page);
          await queue.rowLink(b).click();
          await expectStaffDetailResponse(await opened, storedOrderOf(b), { id: bId });
          const body = await expectStaffDetailResponse(await confirmInPage(page), storedOrderOf(b), { id: bId });
          expect(body.status, 'B is Confirmed').toBe('CONFIRMED');
          await expect(detail.success).toBeVisible();
        });

        await test.step('an unknown and a malformed id show the not-found view, before and after a reload', async () => {
          const unknown = staffOrderRoutes.detailPage(randomUUID());
          const missing = staffDetailResponseWhere(page);
          await page.goto(unknown);
          await expectStaffError(await missing, 404, 'NOT_FOUND');
          await expect(detail.notFound).toBeVisible();
          await expect(detail.ordersLink).toHaveAttribute('href', staffOrderRoutes.queuePage);
          const again = staffDetailResponseWhere(page);
          await page.reload();
          expect((await again).status(), 'the reload answers 404 again').toBe(404);
          await expect(detail.notFound).toBeVisible();
          for (const load of [() => page.goto(staffOrderRoutes.detailPage('not-a-uuid')), () => page.reload()]) {
            await load();
            await expect(detail.notFound, 'the malformed id shows the same view').toBeVisible();
            await expect(detail.confirm).toHaveCount(0);
          }
        });
      } finally {
        setAccountState(l.username, 'ACTIVE');
        await mod.session.dispose();
      }
    });
});

test.describe('E2E-34-13 double submit and a lost confirm answer', () => {
  test('E2E-34-13 a double click sends one confirm; a lost answer reloads to Confirmed; a failed send offers Try again',
    t6('@recovery', '@cross-26-34'), async ({ page, actors, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Twice ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} twice`, '14.00');
      const lines = [{ productId: p.id, quantity: 1 }];
      const [b, c, e] = [
        (await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient())).trackingNumber,
        (await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient())).trackingNumber,
        (await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient())).trackingNumber,
      ];
      const [bId, cId, eId] = [orderIdOf(b), orderIdOf(c), orderIdOf(e)];
      const m = await signedInModerator(page);
      const confirms = countConfirms(page);
      // Detail reads that reached an answer: a 401 the session client refreshes and resends is not counted.
      const detailReads: string[] = [];
      page.on('response', (response) => {
        const url = new URL(response.url());
        if (response.status() !== 401 && isStaffDetailRequest(url, response.request().method())) {
          detailReads.push(url.pathname);
        }
      });
      const detail = staffDetailUi(page);

      await test.step('step 1: B held, a double click sends one confirm; after the release B is Confirmed', async () => {
        await openStaffDetail(page, bId, storedOrderOf(b));
        const release = await holdNext(page, isConfirmRequest);
        await detail.confirm.click();
        await expect(detail.dialog).toBeVisible();
        const requested = page.waitForRequest(isConfirm);
        await detail.dialogConfirm.dblclick();
        await requested;
        await expect(detail.dialogConfirm, 'disabled while the confirm is pending').toBeDisabled();
        expect(confirms.sent(bId), 'one confirm request while held').toBe(1);
        const answered = page.waitForResponse((response) => isConfirm(response.request()) && response.status() !== 401);
        release();
        const body = await expectStaffDetailResponse(await answered, storedOrderOf(b), { id: bId });
        expect(body.status, 'B is Confirmed').toBe('CONFIRMED');
        await expect(detail.success).toBeVisible();
        await expect(detail.statusChip('CONFIRMED')).toBeVisible();
        await expect.poll(() => confirms.outcomes(bId), 'one confirm reached an answer').toBe(1);
        await page.unrouteAll({ behavior: 'wait' });
      });

      await test.step('step 2: C\'s answer is lost; one detail reload shows Confirmed and the went-through alert', async () => {
        await openStaffDetail(page, cId, storedOrderOf(c));
        const answers = await loseFirstResponse(page, isConfirmRequest);
        const readsBefore = detailReads.length;
        const reloaded = staffDetailResponseWhere(page);
        await detail.confirm.click();
        await expect(detail.dialog).toBeVisible();
        await detail.dialogConfirm.click();
        const shown = await expectStaffDetailResponse(await reloaded, storedOrderOf(c), { id: cId });
        expect(answers.map((answer) => answer.status), 'the server confirmed once').toEqual([200]);
        expect(shown.history[1]?.actor === m.username, 'the reload shows M\'s confirmation').toBe(true);
        await expect(detail.dialog).toBeHidden();
        await expect(detail.wentThrough, 'Your confirmation went through.').toBeVisible();
        await expect(detail.statusChip('CONFIRMED')).toBeVisible();
        await expect(detail.tryAgain, 'no Try again after a confirmation that went through').toHaveCount(0);
        await expect(detail.confirm).toHaveCount(0);
        expect(detailReads.length - readsBefore, 'one detail GET reloaded the page').toBe(1);
        await expect.poll(() => confirms.outcomes(cId), 'the one lost confirm, and no second one').toBe(1);
        await page.unrouteAll({ behavior: 'wait' });
      });

      await test.step('step 3: E\'s confirm fails before the server; Try again reloads only; the next confirm succeeds', async () => {
        await openStaffDetail(page, eId, storedOrderOf(e));
        const release = await holdNext(page, isConfirmRequest);
        const requested = page.waitForRequest(isConfirm);
        await detail.confirm.click();
        await expect(detail.dialog).toBeVisible();
        await detail.dialogConfirm.click();
        await requested;
        const reloaded = staffDetailResponseWhere(page);
        release(true);
        const shown = await expectStaffDetailResponse(await reloaded, storedOrderOf(e), { id: eId });
        expect(shown.status, 'the reload still shows Placed').toBe('PLACED');
        await expect(detail.dialog).toBeHidden();
        await expect(detail.alert.filter({ hasNotText: staffOrdersCopy.stale }), 'the failure alert').toBeVisible();
        await expect(detail.tryAgain).toBeVisible();
        await expect(detail.statusChip('PLACED')).toBeVisible();
        expect(storedOrderOf(e).status, 'E is still Placed in the database').toBe('PLACED');

        const sentBefore = confirms.sent(eId);
        const readsBefore = detailReads.length;
        const again = staffDetailResponseWhere(page);
        await detail.tryAgain.click();
        expect((await again).status(), 'Try again reloads the detail').toBe(200);
        expect(detailReads.length - readsBefore, 'one detail GET').toBe(1);
        expect(confirms.sent(eId), 'Try again sends no confirm').toBe(sentBefore);
        const body = await expectStaffDetailResponse(await confirmInPage(page), storedOrderOf(e), { id: eId });
        expect(body.status, 'E is Confirmed').toBe('CONFIRMED');
        await expect(detail.success).toBeVisible();
      });

      await test.step('B, C and E: one audit row each and, as guest Orders, no confirmation event', async () => {
        for (const [trackingNumber, what] of [[b, 'B'], [c, 'C'], [e, 'E']]) {
          expectOneAuditRowBy(trackingNumber, m.username, what);
          expect(orderEventCounts(trackingNumber), `${what}: no ORDER_CONFIRMED`).toEqual({ ORDER_PLACED: 1 });
        }
      });
    });
});

test.describe('E2E-34-14 private data stays out of URLs, titles, storage, console and logs', () => {
  test('E2E-34-14 Tracking Numbers, recipients, contacts and passwords stay out of URLs, titles, storage, console and logs',
    t6('@security'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(240_000);
      const logOffset = statSync(apiLogPath).size;
      const recorded = recordPage(page);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Private ${token()}`);
      const pa = await seedCartProduct(admin, category.id, `${word()} private one`, '13.00');
      const pg = await seedCartProduct(admin, category.id, `${word()} private two`, '15.00');
      const k = await registerThroughApi(api);
      const [ra, rg] = [syntheticRecipient(), syntheticRecipient()];
      const a = (await placeAccountOrderThroughApi(api, k, [{ productId: pa.id, quantity: 1 }], ra)).order.trackingNumber;
      const guest = await placeGuestOrderThroughApi(playwright, [{ productId: pg.id, quantity: 1 }], rg);
      const g = guest.trackingNumber;
      const ids = [orderIdOf(a), orderIdOf(g)];
      const queue = queueUi(page);
      const detail = staffDetailUi(page);
      const titles: string[] = [];
      const stored: string[] = [];
      const keep = async () => { titles.push(await page.title()); stored.push(await storedText(page)); };
      let signOutId = '';

      const m = await signedInModerator(page);
      const mSession = await ApiSession.signIn(m);
      try {
        await test.step('browse the queue, both details and disclosures, confirm A, reload and sign out', async () => {
          const firstRead = queueResponseWhere(page);
          const served = await page.goto(staffOrderRoutes.queuePage);
          expect(served?.headers()['cache-control'], 'the queue page').toBe('no-store');
          // The page's first read, and the session refresh it can start, must end before the reload: a reload that
          // cuts a refresh short loses the rotated token and signs the Moderator out ("Your session has expired").
          await firstRead;
          await queue.load(() => page.reload());
          for (const [trackingNumber, id] of [[a, ids[0]], [g, ids[1]]]) {
            await expectRowWhereApiSays(page, mSession, trackingNumber, 'PLACED', 'the Order under Placed');
            await keep();
            const opened = staffDetailResponseWhere(page);
            await queue.rowLink(trackingNumber).click();
            await expectStaffDetailResponse(await opened, storedOrderOf(trackingNumber), { id });
            for (const disclosure of [detail.deliveryDetails, detail.payment, detail.history]) await detail.open(disclosure);
            await keep();
            if (trackingNumber === a) {
              await expectStaffDetailResponse(await confirmInPage(page), storedOrderOf(a), { id });
              const reread = staffDetailResponseWhere(page);
              const reloaded = await page.reload();
              expect(reloaded?.headers()['cache-control'], 'the detail page').toBe('no-store');
              expect((await reread).status(), 'the detail after a reload').toBe(200);
              await keep();
            }
            await queue.load(() => detail.ordersLink.click());
          }
          const signedOut = page.waitForResponse((answer) => new URL(answer.url()).pathname === '/api/auth/logout');
          await page.getByRole('button', { name: 'Sign out', exact: true }).click();
          signOutId = (await signedOut).headers()['x-request-id'] ?? '';
          expect(signOutId, 'the sign-out carried an X-Request-ID').not.toBe('');
          await keep();
        });
      } finally {
        await mSession.dispose();
      }

      await recorded.settled();
      const trackingNumbers = [a, g];
      const recipients = [ra, rg].flatMap((recipient) => [recipient.recipientName, recipient.mobile, recipient.addressLine]);
      const productNames = [pa.name, pg.name];
      const passwordForms = secretForms(guest.password);
      const staffCalls = recorded.calls.filter((call) => call.path.startsWith(staffOrderRoutes.queue));
      const pageUrls = recorded.urls.map(urlScanText);
      const apiUrls = recorded.calls.map((call) => urlScanText(`${apiUrl}${call.path}${call.query}`));
      const urls = [...pageUrls, ...apiUrls].join('\n');
      const storage = stored.join('\n');
      const consoleText = recorded.console.join('\n');

      await test.step('no Tracking Number, recipient, contact, password or product name in URLs, titles, storage or console', async () => {
        expect(staffCalls.length, 'positive control: staff Order calls were recorded').toBeGreaterThan(0);
        expect(titles.length, 'positive control: titles were read').toBeGreaterThan(0);
        const secrets = [...trackingNumbers, ...recipients, ...productNames, k.email, ...passwordForms].flatMap(encodedForms);
        for (const [what, text] of Object.entries({ URLs: urls, titles: titles.join('\n'), storage, console: consoleText })) {
          expect(holdsAny(text, secrets), `no private value in ${what}`).toBe(false);
        }
        expect(holdsAny(storage, ids), 'web storage holds no Order id').toBe(false);
      });

      await test.step('Order ids appear only as the {orderId} segment of the staff routes, never in a query', async () => {
        const all = [...recorded.urls, ...recorded.calls.map((call) => `${apiUrl}${call.path}${call.query}`)];
        expect(all.some((url) => holdsAny(url, ids)), 'positive control: an Order id was in a path').toBe(true);
        for (const url of all) {
          const parsed = new URL(url);
          for (const id of ids) {
            if (!url.includes(id)) continue;
            expect([staffOrderRoutes.detailPage(id), staffOrderRoutes.detail(id), staffOrderRoutes.confirm(id),
              customerMessagesPath(id)], 'an id is only the {orderId} segment').toContain(parsed.pathname);
            expect(parsed.search.includes(id), 'an id is never in a query').toBe(false);
          }
        }
      });

      await test.step('the API log after the offset holds the sign-out status line and none of the values', async () => {
        let slice = '';
        await expect.poll(() => {
          const log = readFileSync(apiLogPath);
          slice = completeLogLines(log.subarray(logOffset).toString('utf8'));
          return hasStatusLog(log.toString('utf8'), signOutId, 204);
        }, { message: 'the API log has the sign-out\'s correlated status line', timeout: 10_000 }).toBe(true);
        expect(hasStatusLog(slice, signOutId, 204), 'positive control: the slice holds the sign-out status line').toBe(true);
        expect(holdsAny(slice, [...trackingNumbers, ...recipients, ...productNames, k.email, ...passwordForms]),
          'the log holds no Order value or password form').toBe(false);
      });
    });
});

test.describe('E2E-34-15 load failures, Try again and freshness', () => {
  test('E2E-34-15 a failed queue or detail load offers Try again; reloads show new and confirmed Orders',
    t6('@outage', '@recovery'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Fresh ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} fresh`, '22.00');
      const lines = [{ productId: p.id, quantity: 1 }];
      const a = (await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient())).trackingNumber;
      const aId = orderIdOf(a);
      await signedInModerator(page);
      const m = await apiStaff(api, 'MODERATOR');
      const x = await apiStaff(api, 'ADMIN');
      const queue = queueUi(page);
      const detail = staffDetailUi(page);
      const matches = (match: typeof isQueueRequest) => (request: Request) =>
        match(new URL(request.url()), request.method());
      try {
        await queue.open();

        await test.step('step 1: a failed queue load shows the alert and Try again, no rows; Try again shows rows', async () => {
          const release = await holdNext(page, isQueueRequest);
          const requested = page.waitForRequest(matches(isQueueRequest));
          await page.reload();
          await requested;
          release(true);
          await expect(queue.alert).toBeVisible();
          await expect(queue.tryAgain).toBeVisible();
          await expect(queue.rows, 'no rows').toHaveCount(0);
          await expect(queue.empty('PLACED'), 'not the empty state').toHaveCount(0);
          const shown = await queue.load(() => queue.tryAgain.click());
          expect(shown.items.length, 'rows follow').toBeGreaterThan(0);
          await expect(queue.alert).toHaveCount(0);
        });

        await test.step('step 2: a new Order N shows after a reload on the page findInQueue reports', async () => {
          const n = (await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient())).trackingNumber;
          await queue.reload();
          await expectRowWhereApiSays(page, m.session, n, 'PLACED', 'N under Placed');
          const hit = await queueHit(m.session, n, 'PLACED');
          expect(hit.pageIndex, 'oldest first: N is on the last page')
            .toBe(Math.ceil(hit.page.totalItems / staffQueuePageSize) - 1);
        });

        await test.step('step 3: a failed detail load shows the alert, not the not-found view; the reload shows A', async () => {
          const release = await holdNext(page, isStaffDetailRequest);
          const requested = page.waitForRequest(matches(isStaffDetailRequest));
          await page.goto(staffOrderRoutes.detailPage(aId));
          await requested;
          release(true);
          await expect(detail.alert).toBeVisible();
          await expect(detail.tryAgain).toBeVisible();
          await expect(detail.notFound).toHaveCount(0);
          const answered = staffDetailResponseWhere(page);
          await page.reload();
          await expectStaffDetailResponse(await answered, storedOrderOf(a), { id: aId });
          await expect(detail.trackingHeading(a)).toBeVisible();
        });

        await test.step('step 4: an Admin confirms A; the reloaded queue and A\'s detail are fresh', async () => {
          await queue.open();
          const shownOn = await expectRowWhereApiSays(page, m.session, a, 'PLACED', 'A under Placed');
          await expectStaffDetailResponse(await staffOrdersApi(x.session).confirm(aId, 0), storedOrderOf(a), { id: aId });
          await queue.reload();
          expect(await findInQueue(m.session, a, 'PLACED'), 'A has left Placed').toBeNull();
          for (let index = 0; index < shownOn && await queue.next.isVisible() && await queue.next.isEnabled(); index += 1) {
            await queue.nextPage();
          }
          await expect(queue.rowLink(a), 'A is gone from the page it was shown on').toHaveCount(0);
          const shown = await openStaffDetail(page, aId, storedOrderOf(a));
          expect(shown.status, 'A is Confirmed').toBe('CONFIRMED');
          expect(shown.history[1].actor === x.user.username, 'by the Admin').toBe(true);
          await expect(detail.statusChip('CONFIRMED')).toBeVisible();
          await expect(detail.confirm).toHaveCount(0);
          await detail.open(detail.history);
          await expect(detail.history)
            .toContainText(staffOrdersCopy.confirmedEntry(formatDateTime(shown.history[1].at), x.user.username));
        });
      } finally {
        await m.session.dispose();
        await x.session.dispose();
      }
    });
});

test.describe('E2E-34-16 a placement replay after confirmation', () => {
  test('E2E-34-16 a placement replay after confirmation shows the same Order and keeps it Confirmed',
    t6('@recovery', '@cross-25-34'), async ({ page, actors, api }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Replay ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} replay`, '21.00');
      const k = await registerThroughApi(api);
      await accountCartApi(api, k).seed([{ productId: p.id, quantity: 1 }]);
      const mod = await apiStaff(api, 'MODERATOR');
      const ui = checkoutUi(page);
      try {
        await signInWithCart(page, k);
        await loadWithAccountCart(page, () => page.goto(checkoutPath));
        await ready(ui, { account: true, items: '21.00' });
        await fillRecipient(ui, syntheticRecipient());
        const before = storedOrders({ customer: k.username }).length;

        const lose = await loseCheckoutAnswer(page, isPlacementRequest);
        await ui.placeOrder.click();
        await lose.arrived();
        expect(lose.answers[0].status, 'the server created the Order').toBe(201);
        const lost = lostBody(lose.answers[0]).order.trackingNumber;
        const lostId = orderIdOf(lost);
        const confirmed = await expectStaffDetailResponse(await staffOrdersApi(mod.session).confirm(lostId, 0),
          storedOrderOf(lost), { id: lostId });
        expect(confirmed.status, 'the Moderator confirmed the stored Order').toBe('CONFIRMED');

        await lose.stop();
        const replayed = placementResponseWhere(page);
        await ui.tryAgain.click();
        // Ticket 38 D18: the replay answers the stored status, Confirmed here.
        const answer = await expectPlacementResponse(await replayed, { status: 200, guest: false, orderStatus: 'CONFIRMED' });
        expect(answer.replayed, 'a replay').toBe(true);
        expect(answer.order.trackingNumber === lost, 'the replay answers the same Order').toBe(true);
        await expect(ui.placedHeading).toBeVisible();
        await expect(ui.trackingCode, 'the replay shows the same Tracking Number').toHaveText(lost);
        expect(storedOrders({ customer: k.username }), 'one Order in total').toHaveLength(before + 1);
        expect(storedOrderOf(lost).status, 'still Confirmed').toBe('CONFIRMED');
        expect(orderEventCounts(lost), 'one placement and one confirmation event')
          .toEqual({ ORDER_PLACED: 1, ORDER_CONFIRMED: 1 });
      } finally {
        await mod.session.dispose();
      }
    });
});

test.describe('E2E-34-22 a guest tracks a confirmed Order', () => {
  test('E2E-34-22 after staff confirmation the guest tracking view shows Confirmed and no staff identity',
    t6('@regression', '@cross-30-34'), async ({ page, actors, api, playwright }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Cross 30 ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} cross`, '22.00');
      const g = await placeGuestOrderThroughApi(playwright, [{ productId: p.id, quantity: 1 }], syntheticRecipient());
      const mod = await apiStaff(api, 'MODERATOR');
      try {
        const confirmed = await staffOrdersApi(mod.session).confirm(orderIdOf(g.trackingNumber), 0);
        expect(confirmed.status(), 'the staff confirm').toBe(200);
        const stored = storedOrderOf(g.trackingNumber);
        expect(stored.status, 'stored as Confirmed').toBe('CONFIRMED');

        await page.goto(guestTrackingRoutes.formPage);
        const body = await expectTracked(await trackOrder(page, g.trackingNumber, g.password), stored, g.placedAt);
        expect(body.status, 'the tracked Order answer').toBe('CONFIRMED');
        expect(JSON.stringify(body), 'no staff identity in the answer').not.toContain(mod.user.username);
        const ui = trackingUi(page);
        await expect(ui.chip).toHaveText(orderHistoryCopy.statusConfirmed);
        await expect(page.locator('main'), 'no staff identity on the page').not.toContainText(mod.user.username);
      } finally {
        await mod.session.dispose();
      }
    });
});
