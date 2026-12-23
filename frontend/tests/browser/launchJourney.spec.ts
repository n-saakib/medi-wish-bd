import { randomBytes } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import type { Browser, BrowserContext, Page, Request } from '@playwright/test';
import {
  activeSessionCountById, closeInPage, closureCopy, closureStateById, closureUi, expectClosedAnswer,
  expectCompleted, expectFieldError, removedAfterCompletion, removedData, reopenClosure, retainedEvidence, userIdOf,
} from './accountClosureSupport';
import { AddressApi, syntheticAddress } from './addressSupport';
import { ApiSession, apiCustomer, apiStaff } from './apiSession';
import { capturedFor, hasBengali, lookUpGuestOrder, shownAmounts } from './banglaJourneySupport';
import {
  addFromCard, addFromProductPage, cartCopy, cartUi, accountCartApi, expectHeaderCount, expectNoGuestCart, loadWithAccountCart,
  openCart, productCart, seedCartProduct, storedAccountCart, storedMergeId, storedQuantities, test, waitForHydration,
} from './cartSupport';
import { createCategory, expect, staffContext, token } from './catalogSupport';
import { approveInPage, type FixtureOrder } from './manualReviewSupport';
import { cancelInPage, expectCancelledDetail, isCustomerCancelRequest } from './cancellationSupport';
import {
  checkoutCopy, checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, isPlacementRequest, openCheckoutByLink, orderIdOf,
  placeGuestOrderThroughApi, placementResponseWhere, ready, secretForms, storedOrders, syntheticRecipient, tablesContaining,
  trackingNumberPattern,
} from './checkoutSupport';
import { collectedOrder, collectionApi, collectionRows, deliveredAt, minuteFloor, recordBody } from './codCollectionSupport';
import {
  reportDelta, expectedDelta, figuresOf, openReports, choosePreset, reportApi, reportUi, downloadReport, expectReportCsv,
  type ReportFigures,
} from './reportsSupport';
import { queueDelta, queueNames, workQueuesApi } from './dashboardSupport';
import { outcomeUi, retryInPage, syntheticNote as failureNote } from './deliveryOutcomeSupport';
import {
  assignmentRows, dispatchApi, dispatchUi, deliveryPerson, deliveryUi, markReadyInPage, pickUpInPage, settledGoto, userContext,
} from './dispatchSupport';
import {
  captureDirectory, emailsToOthers, expectPasswordEmail, expectSendResult, passwordEmailUi, passwordEmailsTo, pressSend,
  settingAdmin, syntheticCheckoutEmail, withGuestEmailOption,
} from './guestPasswordEmailSupport';
import {
  expectRegenerationResponse, guestLookupStatus, guestPasswordUi, regenerateInPage, regenerateResponseWhere,
  syntheticNote as passwordNote,
} from './guestPasswordSupport';
import {
  expectAccessNotice, expectOpened, expectRefusedTrack, expectTracked, expectTrackedView, guestTrackingRoutes, isCurrentRequest,
  trackOrder, trackingResponseWhere,
} from './guestTrackingSupport';
import { banglaContext, banglaCopy } from './localeSupport';
import { captureDirectoryFiles, type CapturedFile } from './notificationStatus';
import { customerStatusText, detailUi, expectSame, holdsAny, orderHistoryRoutes } from './orderHistorySupport';
import {
  dhakaDateOf, recordRefundUi, refundApi, refundRecordBody, refundRequestUi, refundRows, reviewBody, staffRefundUi, submitBody,
  submitResponseWhere, syntheticDecisionReason, syntheticRefundReason, syntheticRefundReference,
} from './refundSupport';
import {
  approveRevisedInPage, expectedRevisedTotals, expectRevisedCustomerView, reviseInPage, seedRevisionProducts, storedRevisionNumber,
  syntheticAgreementNote,
} from './revisionSupport';
import { openSearch, searchUi, typeQuery, word } from './searchSupport';
import {
  confirmInPage, expectStaffError, expectStaleAnswer, openStaffDetail, orderVersion, staffDetailResponseWhere, staffOrderRoutes,
  staffOrdersApi, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, openStorefront, storefront } from './storefrontSupport';
import { register, signIn, syntheticCustomer } from './support';
import { accessTokenLifetimeMs, apiLogPath, apiUrl, checkedTarget, frontendUrl, psql } from './testApi';

/**
 * Ticket 56 T2 launch journeys (E2E-56-01, 56-02 and 56-04): the whole story of an Order through the real pages and API,
 * from the guest's search to the report, and of an account Customer from registration to closing the account, and the
 * Bangla guest journey's password and refund steps. Each journey ends with the spec-local secret and log gate of X-56-01
 * (`secretGate`): no password, access token or session cookie in any table, the API log slice, page URLs, titles, web
 * storage, the console or a captured message (the one password email excepted); no ERROR line, no 5xx and no personal
 * text in the log slice; and the case's own request ids are found in it (the positive control). The gate is given every
 * password the journey knows and every API session it opens, except the `settingAdmin` Admin's password (the helper does not
 * return it; its access token is registered). Failure messages name
 * the rule and the place, never the value. Passwords and Tracking Numbers are never in a locator or a message.
 *
 * Deviations from the case text (recorded in `docs/ticket-56-e2e.md`): K's saved default address is added through the API
 * (the address form is not what the case checks); K's cart for Order B is seeded through the API (Order A emptied it); the
 * closed account's profile is read through the API (the 404 is the check); the three-unit guest cart is placed by this
 * file's own steps (the shared browser placement helper adds one unit); the notice order is checked as an ordered
 * subsequence of the Order's outbox events; staff contexts that are already signed in reload once after the gate
 * attaches, to see a refreshed access token.
 *
 * Written test-first on 2026-12-22.
 */
const t2 = (...extra: string[]) => ({ tag: ['@t56', '@t56-T2', '@regression', ...extra] });
/** The `@cross-NN-56` tags of the spec stories a journey joins (the smaller story number first). */
const joined = (...stories: number[]) => stories.map((story) => {
  const number = String(story).padStart(2, '0');
  return story < 56 ? `@cross-${number}-56` : `@cross-56-${number}`;
});
const journeyTimeout = 900_000;

// ───────────────────────────────────────────── Dhaka midnight ─────────────────────────────────────────────

/**
 * Report deltas are read on the Dhaka day, so a journey must not cross Dhaka midnight (18:00 UTC): waits until 5 minutes
 * after it when the clock is within 5 minutes of it or the journey could still be running at it; the wait is added to the
 * test's timeout.
 */
async function waitOutDhakaMidnight(): Promise<void> {
  const day = 86_400_000;
  const guard = 300_000;
  const sinceMidnight = ((Date.now() % day) - 18 * 3_600_000 + day) % day;
  const untilMidnight = day - sinceMidnight;
  let wait = 0;
  if (sinceMidnight <= guard) wait = guard + 1_000 - sinceMidnight;
  else if (untilMidnight <= journeyTimeout + guard) wait = untilMidnight + guard + 1_000;
  if (wait === 0) return;
  const info = test.info();
  info.setTimeout(info.timeout + wait);
  await new Promise<void>((resolve) => setTimeout(resolve, wait));
}

// ───────────────────────────────────────────── X-56-01: the secret and log gate ─────────────────────────────────────────────

const tokenLike = /^[A-Za-z0-9_.~+/=@-]{4,200}$/;
const jwtShape = /eyJ[\w-]+\.[\w-]+\.[\w-]+/;
const sessionCookies = ['MW_REFRESH', 'MW_GUEST_ORDER', 'MW_GUEST_CHECKOUT'];
const storageKeys = ['mediwish.search', 'mediwish.cart', 'mediwish.cartMerge', 'mediwish.checkout'];

/** What a table scan can look for: a value URL-decoded, a JWT as its signature only; `null` when it is not token-like. */
function scanForm(value: string): string | null {
  let text = value;
  try {
    text = decodeURIComponent(value);
  } catch {
    // the value is not URL-encoded: scan it as it is
  }
  const parts = text.split('.');
  const form = text.startsWith('eyJ') && parts.length === 3 ? parts[2] : text;
  return tokenLike.test(form) ? form : null;
}

function levelOf(line: string): string {
  try {
    const record = JSON.parse(line) as { 'log.level'?: string; log?: { level?: string }; level?: string };
    return String(record['log.level'] ?? record.log?.level ?? record.level ?? '').toUpperCase();
  } catch {
    return '';
  }
}

/**
 * The gate of one journey: attach it to every browser context, tell it every password and API session, then `check` it
 * at the end. It records response request ids and access tokens (the `/api/auth/*` answers), page URLs and the console;
 * every `Set-Cookie` session value; the cookies still alive are read again at check time.
 */
function secretGate() {
  const logOffset = statSync(apiLogPath).size;
  const contexts = new Set<BrowserContext>();
  const sessions: ApiSession[] = [];
  const secrets = new Set<string>();
  const personal = new Set<string>();
  const urls = new Set<string>();
  const consoleText: string[] = [];
  const answered: { requestId: string; status: number }[] = [];
  const watchPage = (page: Page) => {
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) urls.add(frame.url());
    });
  };
  const slice = () => completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));

  return {
    /** Listens to `context` (its pages, console and API answers). */
    watch(context: BrowserContext): void {
      contexts.add(context);
      context.pages().forEach(watchPage);
      context.on('page', watchPage);
      context.on('console', (message) => { consoleText.push(message.text()); });
      context.on('response', (response) => {
        if (!response.url().startsWith(apiUrl)) return;
        const requestId = response.headers()['x-request-id'];
        if (requestId) answered.push({ requestId, status: response.status() });
        // Every session cookie value the API ever set (a replaced refresh token or guest cookie is gone by the end read).
        void response.headerValues('set-cookie').then((lines) => {
          for (const line of lines.flatMap((header) => header.split('\n'))) {
            const pair = /^\s*(MW_REFRESH|MW_GUEST_ORDER|MW_GUEST_CHECKOUT)=([^;]*)/.exec(line);
            if (pair && pair[2] !== '') secrets.add(pair[2]);
          }
        }).catch(() => undefined);
        if (!new URL(response.url()).pathname.startsWith('/api/auth/')) return;
        void response.json().then((body: { accessToken?: unknown }) => {
          if (typeof body.accessToken === 'string') secrets.add(body.accessToken);
        }).catch(() => undefined);
      });
    },
    /** A password typed or read in the journey (wrong ones included), in every form it could leak in. */
    password(value: string): void {
      secretForms(value).forEach((form) => secrets.add(form));
    },
    /** An API session whose access token is read at check time. */
    session(session: ApiSession): void {
      sessions.push(session);
    },
    /** Text the log slice must never hold: recipient, mobile, address, Tracking Number, note, reason or search text. */
    personal(...values: string[]): void {
      values.filter((value) => value !== '').forEach((value) => personal.add(value));
    },
    /** Runs the whole gate over what the journey produced; `allowed` names captured files that may hold a secret. */
    async check(messages: CapturedFile[] = [], allowed: string[] = []): Promise<void> {
      const found = new Set(secrets);
      sessions.forEach((session) => found.add(session.accessToken));
      for (const context of contexts) {
        const cookies = await context.cookies().catch(() => []);
        for (const cookie of cookies) if (sessionCookies.includes(cookie.name)) found.add(cookie.value);
      }
      expect([...found].filter((value) => scanForm(value) === null).length,
        'X-56-01: a collected secret has a form the table scan cannot search').toBe(0);
      const forms = [...found].flatMap((value) => {
        const scan = scanForm(value);
        return scan === null || scan === value ? [value] : [value, scan];
      });
      const stored = [...new Set([...found].map(scanForm).filter((form): form is string => form !== null))];
      if (stored.length > 0) expect(tablesContaining(stored), 'X-56-01: a secret is stored in a table of the run schema').toEqual([]);

      const places: { where: string; text: string }[] = [];
      urls.forEach((url) => places.push({ where: 'a page URL', text: url }));
      consoleText.forEach((text) => places.push({ where: 'the console', text }));
      for (const page of [...contexts].flatMap((context) => context.pages())) {
        if (page.isClosed()) continue;
        places.push({ where: 'a page URL', text: page.url() });
        places.push({ where: 'a page title', text: await page.title().catch(() => '') });
        const storage = await page.evaluate(() => [...Object.entries(localStorage), ...Object.entries(sessionStorage)])
          .catch(() => [] as [string, string][]);
        for (const [key, value] of storage) {
          expect(storageKeys.includes(key), 'X-56-01: web storage holds only the four journey keys').toBe(true);
          places.push({ where: 'web storage', text: value });
        }
      }
      expect(places.filter((place) => forms.some((form) => place.text.includes(form))).map((place) => place.where),
        'X-56-01: a secret appears in a URL, title, storage or the console').toEqual([]);
      expect(places.filter((place) => jwtShape.test(place.text)).map((place) => place.where),
        'X-56-01: a token-shaped value appears in a URL, title, storage or the console').toEqual([]);

      // Positive control, first: wait until the log holds the case's own last answered requests, so the checks below read a complete slice.
      const own = answered.filter((entry, index, all) => all.findIndex((other) => other.requestId === entry.requestId) === index).slice(-3);
      expect(own.length > 0, 'X-56-01: the journey saw answered API requests').toBe(true);
      for (const entry of own) {
        await expect.poll(() => hasStatusLog(slice(), entry.requestId, entry.status), {
          message: 'X-56-01: the API log slice holds the status line of one of the journey\'s own requests', timeout: 10_000,
        }).toBe(true);
      }

      const log = slice();
      expect(forms.filter((form) => log.includes(form)).length, 'X-56-01: a secret appears in the API log slice').toBe(0);
      expect(jwtShape.test(log), 'X-56-01: a token-shaped value appears in the API log slice').toBe(false);
      expect(holdsAny(log, [...personal]), 'X-56-01: the API log slice holds a recipient, address, Tracking Number, note, reason or search text')
        .toBe(false);
      const lines = log.split(/\r?\n/).filter((line) => line !== '');
      expect(lines.filter((line) => line.startsWith('{') ? levelOf(line) === 'ERROR' : /\bERROR\b/.test(line)).length,
        'X-56-01: the API log slice holds an ERROR line').toBe(0);
      expect(lines.map((line) => /HTTP response status=(\d+)/.exec(line)?.[1]).filter((status) => status !== undefined && Number(status) >= 500).length,
        'X-56-01: the API log slice holds a 5xx answer').toBe(0);
      for (const file of messages.filter((message) => !allowed.includes(message.file))) {
        expect(forms.some((form) => file.text.includes(form)), 'X-56-01: a captured message holds a secret').toBe(false);
      }
    },
  };
}
type Gate = ReturnType<typeof secretGate>;

// ───────────────────────────────────────────── shared helpers ─────────────────────────────────────────────

/** The names of the files in the capture directory (a `.tmp` still being written included). */
function capturedNames(): Set<string> {
  return new Set(captureDirectoryFiles(captureDirectory()).map((file) => file.file));
}

/** Every file in the capture directory that was not there at case start, raw, so the secret scan misses nothing. */
function capturedSince(before: Set<string>): CapturedFile[] {
  return captureDirectoryFiles(captureDirectory()).filter((file) => !before.has(file.file));
}

/** `text` has Bengali script; the taka sign `৳`, which English pages also show, is not counted. */
const hasBengaliScript = (text: string): boolean => hasBengali(text.replace(/৳/g, ''));

/** The Order's outbox event types, in the order they were written. */
function outboxEvents(trackingNumber: string): string[] {
  if (!trackingNumberPattern.test(trackingNumber)) throw new Error('outboxEvents accepts only a Tracking Number');
  const schema = checkedTarget('outboxEvents');
  const types = psql(`SELECT coalesce(string_agg(event_type, ',' ORDER BY created_at, id), '') FROM ${schema}.outbox_events`
    + ` WHERE order_id = (SELECT id FROM ${schema}.orders WHERE tracking_number = '${trackingNumber}');`);
  return types === '' ? [] : types.split(',');
}

/** `expected` appears in `actual` in order (other events may lie between them). */
function expectInOrder(actual: string[], expected: string[], what: string): void {
  let at = 0;
  for (const type of actual) if (type === expected[at]) at += 1;
  expect(at, `${what}: the notice events appear in the expected order`).toBe(expected.length);
}

/** The status of a staff detail read. */
async function statusOf(session: ApiSession, orderId: string): Promise<string> {
  return ((await (await staffOrdersApi(session).detail(orderId)).json()) as { status: string }).status;
}

async function disposeAll(contexts: BrowserContext[]): Promise<void> {
  for (const context of contexts) await context.close().catch(() => undefined);
}

/**
 * Opens `orderId`'s staff detail and waits for its answered read (`200`). Used where the Order is collected or has a refund:
 * those steps check the money and refund states on the page and through the API themselves, so only the answer is checked
 * here (`openStaffDetail` expects an uncollected Order without refunds unless it is told the state).
 */
async function openDetailPage(page: Page, orderId: string): Promise<void> {
  const answered = staffDetailResponseWhere(page);
  await page.goto(staffOrderRoutes.detailPage(orderId));
  expect((await answered).status(), 'the staff detail answers 200').toBe(200);
}

/** A staff context from `staffContext`, watched by `gate` and reloaded once so the gate sees a refreshed access token. */
async function watchedStaff(browser: Browser, role: 'admin' | 'moderator', gate: Gate, contexts: BrowserContext[]) {
  const staff = await staffContext(browser, role);
  contexts.push(staff.context);
  gate.watch(staff.context);
  gate.password(staff.user.password);
  await staff.page.reload();
  // A refresh cut off after the server consumed its token would revoke the session (REFRESH_REPLAY).
  await staff.page.waitForLoadState('networkidle');
  return staff;
}

/** A signed-in `userContext` that `gate` listens to from before the sign-in, so its first access token and refresh cookie are collected. */
async function watchedUser(browser: Browser, user: Parameters<typeof userContext>[1], gate: Gate, contexts: BrowserContext[]) {
  const context = await browser.newContext({ baseURL: frontendUrl });
  contexts.push(context);
  gate.watch(context);
  const page = await context.newPage();
  await signIn(page, user.username, user.password);
  await expect(page, 'signed in and landed').toHaveURL('/account');
  return { context, page };
}

// ───────────────────────────────────────────── E2E-56-01 ─────────────────────────────────────────────

test.describe('E2E-56-01 the guest journey from search to report', () => {
  test('E2E-56-01 a guest searches, places a flagged Order and gets the password by email; staff review, revise, '
    + 'regenerate, dispatch and collect it; a refund is approved and recorded; the report and the log agree',
  t2('@security', ...joined(19, 23, 25, 26, 30, 32, 34, 35, 36, 37, 39, 40, 41, 42, 45, 48, 50, 51)),
  async ({ page, browser, actors, api, playwright }) => {
    test.setTimeout(journeyTimeout);
    await waitOutDhakaMidnight();
    const admin = await actors('admin');
    const products = await seedRevisionProducts(admin, 'Launch');
    const flagged = products.flagged;
    const moderator = await apiStaff(api, 'MODERATOR');
    const mSession = moderator.session;
    const d1 = await deliveryPerson(api);
    const d2 = await deliveryPerson(api);
    const settings = await settingAdmin(playwright);
    const gate = secretGate();
    const contexts: BrowserContext[] = [];
    gate.session(settings.session);
    gate.password(admin.user.password);
    const recipient = syntheticRecipient({ email: syntheticCheckoutEmail() });
    const email = recipient.email!;
    gate.watch(page.context());
    gate.session(mSession);
    gate.session(d1.session);
    gate.session(d2.session);
    gate.password(moderator.user.password);
    gate.password(d1.user.password);
    gate.password(d2.user.password);
    gate.personal(recipient.recipientName, recipient.mobile, recipient.addressLine, email, flagged.name, passwordNote);
    const guestNotices = ['ORDER_PLACED', 'ORDER_REVISED', 'ORDER_OUT_FOR_DELIVERY', 'ORDER_DELIVERED', 'REFUND_REQUESTED',
      'REFUND_APPROVED', 'REFUND_COMPLETED'];

    const journey = async (): Promise<void> => {
      let tn = '';
      let orderId = '';
      let placedAt = '';
      let password = '';
      /** What `openStaffDetail` expects once the flagged line was revised from three units to two (step 7). */
      const revisedOnce = () => ({ revised: { revisions: 1, quantities: [2] }, version: orderVersion(tn) });
      const sibling = await placeGuestOrderThroughApi(playwright, [{ productId: products.plain.id, quantity: 1 }],
        syntheticRecipient({ mobile: recipient.mobile }));
      gate.password(sibling.password);
      gate.personal(sibling.trackingNumber);
      const beforeReport = figuresOf(await reportApi(mSession).read({ period: 'TODAY' }));
      const beforeQueues = await workQueuesApi(mSession).read();
      const baselineMessages = capturedNames();
      const ui = checkoutUi(page);
      let placements = 0;
      page.on('request', (request: Request) => { if (isPlacementRequest(request)) placements += 1; });

      await test.step('1-2 the guest searches the flagged Product, adds three and sees them after a reload', async () => {
        await openSearch(page, '/');
        await typeQuery(page, flagged.name);
        await searchUi(page).submit.click();
        await searchUi(page).cardLink(flagged.name).click();
        await addFromProductPage(page, flagged.name, 3);
        await expect(productCart(page, flagged.name).message(cartCopy.added)).toBeVisible();
        await openCart(page);
        await page.reload();
        await expect.poll(() => cartUi(page).count(flagged.name)).toBe(3);
      });

      await test.step('3 blank fields place nothing; the filled form places 95.25 and shows the password once', async () => {
        await openCheckoutByLink(page);
        await ready(ui);
        await ui.placeOrder.click();
        for (const field of ui.fields) await expectFieldError(field, checkoutCopy.fieldInvalid);
        expect(placements, 'a blank form sends no placement request').toBe(0);
        await fillRecipient(ui, recipient);
        const answered = placementResponseWhere(page);
        await ui.placeOrder.click();
        const placed = await expectPlacementResponse(await answered, { status: 201, guest: true, passwordEmail: true });
        expect(placed.order.summary.total, 'three flagged units and the delivery fee').toBe('95.25');
        tn = placed.order.trackingNumber;
        placedAt = placed.order.placedAt;
        password = placed.guestPassword!;
        gate.password(password);
        gate.personal(tn);
        orderId = orderIdOf(tn);
        await expect(ui.placedHeading).toBeVisible();
        expect(storedOrders({ trackingNumbers: [tn] }).length, 'one Order for the Tracking Number').toBe(1);
      });

      await test.step('4 the password email goes once to the checkout address only; after a reload nothing offers it again', async () => {
        const beforeSend = capturedNames();
        const sent = await pressSend(page);
        await expectSendResult(sent, { outcome: 'SENT', replayed: false }, [password]);
        const mails = passwordEmailsTo(captureDirectory(), email);
        expect(mails.length, 'one password email to the checkout address').toBe(1);
        expectPasswordEmail(mails[0], { recipient: email, password, trackingNumber: tn });
        expect(emailsToOthers(captureDirectory(), beforeSend, [email]).length, 'no other address got an email').toBe(0);
        await page.reload();
        // The reloaded view must have settled (hydrated, its reads answered) before "nothing is offered" can mean anything.
        await page.waitForLoadState('networkidle');
        await expect(page.getByRole('main')).toBeVisible();
        await expect(passwordEmailUi(page).action, 'the password is not offered again').toHaveCount(0);
        expect((await page.getByRole('main').innerText()).includes(password), 'the page no longer shows the password').toBe(false);
      });

      await test.step('5 the sibling Order\'s password is refused; the right one tracks the Order', async () => {
        await page.goto(guestTrackingRoutes.formPage);
        await expectRefusedTrack(await trackOrder(page, tn, sibling.password), 401);
        const tracked = await trackOrder(page, tn, password);
        await expectTracked(tracked, storedOrderOf(tn), placedAt);
        await expectTrackedView(page, storedOrderOf(tn), placedAt);
      });

      const m = await watchedStaff(browser, 'moderator', gate, contexts);
      const mApi = await ApiSession.signIn(m.user);
      gate.session(mApi);

      await test.step('6 M confirms and approves the flagged Order; the guest sees Confirmed and no staff name', async () => {
        await openStaffDetail(m.page, orderId, storedOrderOf(tn));
        expect((await confirmInPage(m.page)).status(), 'confirm answers 200').toBe(200);
        expect((await approveInPage(m.page)).status(), 'approve answers 200').toBe(200);
        await page.reload();
        await expectTrackedView(page, storedOrderOf(tn), placedAt);
        expect((await page.getByRole('main').innerText()).includes(m.user.username), 'no staff username on the guest page').toBe(false);
      });

      await test.step('7 a stale tab cannot mark a revised Order ready', async () => {
        await openStaffDetail(m.page, orderId, storedOrderOf(tn), { review: 'APPROVED' });
        const second = await m.context.newPage();
        await openStaffDetail(second, orderId, storedOrderOf(tn), { review: 'APPROVED' });
        const agreement = syntheticAgreementNote();
        gate.personal(agreement);
        const figures = expectedRevisedTotals(storedOrderOf(tn), [2]);
        const revised = await reviseInPage(m.page, { [flagged.name]: 2 }, agreement, 2);
        expect(revised.status(), 'the revision answers 200').toBe(200);
        const detail = (await (await staffOrdersApi(mApi).detail(orderId)).json()) as { summary: { total: string }; review: string };
        expect(detail.summary.total, 'two flagged units and the fee').toBe('69.25');
        expect(detail.review, 'the revision is pending review').toBe('PENDING');
        expect(storedRevisionNumber(tn), 'the stored revision number').toBe(2);
        await page.reload();
        await expectRevisedCustomerView(page, { names: [flagged.name], originals: [3], quantities: [2], figures,
          forbidden: [m.user.username, agreement] });
        const stale = await markReadyInPage(second, d1.user.username);
        await expectStaleAnswer(stale);
        await expect(dispatchUi(second).stale).toBeVisible();
        expect(assignmentRows(tn).length, 'the stale tab assigned nobody').toBe(0);
        expect(await statusOf(mApi, orderId), 'the Order is still Confirmed').toBe('CONFIRMED');
        await second.close();
      });

      await test.step('8 M approves the revised Order', async () => {
        await openStaffDetail(m.page, orderId, storedOrderOf(tn), revisedOnce());
        expect((await approveRevisedInPage(m.page, 2)).status(), 'the revised approval answers 200').toBe(200);
      });

      await test.step('9 M regenerates the password with the guest page open; only the new one and the sibling still open', async () => {
        await openStaffDetail(m.page, orderId, storedOrderOf(tn), { ...revisedOnce(), review: 'APPROVED' });
        const done = await regenerateInPage(m.page, { methods: ['CALLBACK'], outcome: 'VERIFIED', note: passwordNote });
        const { password: fresh } = await expectRegenerationResponse(done.response, { outcome: 'VERIFIED', replayed: false, version: 2 });
        expect(fresh !== null && fresh === done.password, 'the panel shows the answered password').toBe(true);
        gate.password(fresh!);
        await guestPasswordUi(m.page).done.click();
        await expect(guestPasswordUi(m.page).dialog).toBeHidden();
        const reread = trackingResponseWhere(page, isCurrentRequest);
        await page.reload();
        expect((await reread).status(), 'the open guest page loses access').toBe(401);
        await expectAccessNotice(page);
        await page.goto(guestTrackingRoutes.formPage);
        await expectRefusedTrack(await trackOrder(page, tn, password), 401);
        const lookup = await trackOrder(page, tn, fresh!);
        await expectOpened(lookup.lookup);
        expect(lookup.current?.status(), 'the new password reads the Order').toBe(200);
        expect(await guestLookupStatus(playwright, sibling.trackingNumber, sibling.password), 'the sibling Order still opens').toBe(204);
      });

      await test.step('10 M marks it ready; another DeliveryPerson cannot see or act on it; D1 picks up and delivers', async () => {
        await openStaffDetail(m.page, orderId, storedOrderOf(tn), { ...revisedOnce(), review: 'APPROVED' });
        expect((await markReadyInPage(m.page, d1.user.username)).status(), 'mark ready answers 200').toBe(200);
        expect(assignmentRows(tn).length, 'one assignment').toBe(1);
        const other = await watchedUser(browser, d2.user, gate, contexts);
        const otherList = deliveryUi(other.page);
        await otherList.openFromAccount();
        const listed = await otherList.selectTab('READY_FOR_DELIVERY');
        expect(listed.items.some((item) => item.id === orderId), 'D2\'s Ready list does not hold the Order').toBe(false);
        expect((await other.page.getByRole('main').innerText()).includes(tn), 'D2\'s page does not show the Order').toBe(false);
        // Not the assignee: the same 404 an unknown id gets (dispatch contract, D12 order of checks).
        await expectStaffError(await dispatchApi(d2.session).pickup(orderId, orderVersion(tn)), 404, 'NOT_FOUND');

        const driver = await watchedUser(browser, d1.user, gate, contexts);
        const outcomes = outcomeUi(driver.page);
        await outcomes.openFromAccount();
        await outcomes.selectTab('READY_FOR_DELIVERY');
        expect((await pickUpInPage(driver.page, tn)).status(), 'pick-up answers 200').toBe(200);
        await outcomes.selectTab('OUT_FOR_DELIVERY');
        expect((await outcomes.deliver(tn)).answer.status(), 'delivered answers 200').toBe(200);
      });

      await test.step('11 the cash is collected once, for the revised total', async () => {
        const recorded = await collectionApi(mApi).record(orderId, recordBody({
          version: orderVersion(tn), amount: '69.25', collectedAt: minuteFloor(deliveredAt(tn)),
        }));
        expect(recorded.status(), 'the collection answers 200').toBe(200);
        const rows = collectionRows(tn).filter((row) => !row.voided);
        expect(rows.map((row) => row.amount), 'one active collection of the total').toEqual(['69.25']);
      });

      const a = await watchedStaff(browser, 'admin', gate, contexts);
      await test.step('12 the guest requests a refund; M approves 20.00; Admin records it; the guest sees each state', async () => {
        await page.reload();
        const reason = syntheticRefundReason();
        const decision = syntheticDecisionReason();
        const reference = syntheticRefundReference();
        gate.personal(reason, decision, reference);
        const request = refundRequestUi(page);
        await request.open();
        expect((await request.submit(reason)).status(), 'the refund request answers 200').toBe(200);
        await expect(request.chipRequested).toBeVisible();
        await openDetailPage(m.page, orderId);
        const reviewed = await staffRefundUi(m.page).review({ outcome: 'APPROVE', amount: '20.00', reason: decision });
        expect(reviewed.status(), 'the approval answers 200').toBe(200);
        await page.reload();
        await expect(request.chipApproved('20.00')).toBeVisible();
        await openDetailPage(a.page, orderId);
        const recording = recordRefundUi(a.page);
        await recording.open();
        expect((await recording.record({ reference }, '20.00')).status(), 'the record answers 200').toBe(200);
        await page.reload();
        await expect(request.chipRefunded('20.00')).toBeVisible();
      });

      await test.step('13 the Today report and the Dashboard moved by exactly this Order; the CSV agrees', async () => {
        const afterBody = await reportApi(mSession).read({ period: 'TODAY' });
        const after = figuresOf(afterBody);
        expect(reportDelta(beforeReport, after), 'one Order, 95.25 original, 69.25 collected, 20.00 refunded, net 49.25')
          .toEqual(expectedDelta({ orders: 1, original: '95.25', collected: '69.25', refunded: '20.00' }));
        const queues = queueDelta(beforeQueues, await workQueuesApi(mSession).read());
        for (const name of queueNames.filter((queue) => queue !== 'MESSAGES')) {
          expect(queues[name].count, `the ${name} queue holds nothing new`).toBe(0);
        }
        await openReports(a.page);
        await choosePreset(a.page, 'TODAY');
        await reportUi(a.page).expectShows(after);
        const downloaded = await downloadReport(a.page, () => reportUi(a.page).download.click());
        expectReportCsv(downloaded.row, afterBody);
      });

      await test.step('14 the stored rows, the notice order and the messages agree', async () => {
        expect(storedOrders({ trackingNumbers: [tn] }).length, 'one Order').toBe(1);
        expect(collectionRows(tn).filter((row) => !row.voided).length, 'one active collection').toBe(1);
        const refunds = refundRows(tn);
        expect(refunds.map((row) => [row.state, row.approvedAmount]), 'one completed refund of 20.00').toEqual([['COMPLETED', '20.00']]);
        expectInOrder(outboxEvents(tn), guestNotices, 'the guest Order');
        // Every notice reaches the guest by SMS, so one captured SMS per notice (polled: the worker sends them).
        await expect.poll(async () => (await capturedFor(tn)).filter((message) => message.channel === 'SMS').length, {
          message: 'one captured SMS for each guest notice', timeout: 30_000,
        }).toBeGreaterThanOrEqual(guestNotices.length);
        const mine = await capturedFor(tn);
        expect(mine.some((message) => hasBengaliScript(message.text) || hasBengaliScript(message.subject ?? '')),
          'every captured message is English').toBe(false);
        const passwordMail = passwordEmailsTo(captureDirectory(), email).map((file) => file.file);
        await gate.check(capturedSince(baselineMessages), passwordMail);
      });
    };

    try {
      await withGuestEmailOption(settings.session, true, journey);
    } finally {
      await settings.http.dispose();
      await disposeAll(contexts);
    }
  });
});

// ───────────────────────────────────────────── E2E-56-02 ─────────────────────────────────────────────

test.describe('E2E-56-02 the account journey from registration to closing the account', () => {
  test('E2E-56-02 a Customer registers with a guest cart, places two Orders, cancels one, gets the other after a failed '
    + 'attempt, is refunded and closes the account; staff keep the evidence',
  t2('@security', ...joined(2, 3, 12, 13, 24, 25, 33, 34, 35, 36, 38, 40, 41, 42, 46, 47, 50)),
  async ({ page, browser, actors, api }) => {
    test.setTimeout(journeyTimeout);
    await waitOutDhakaMidnight();
    const admin = await actors('admin');
    const products = await seedRevisionProducts(admin, 'Account');
    const { plain, pack } = products;
    const k = syntheticCustomer();
    const d1 = await deliveryPerson(api);
    const gate = secretGate();
    const contexts: BrowserContext[] = [];
    gate.watch(page.context());
    gate.password(admin.user.password);
    gate.password(k.password);
    gate.session(d1.session);
    gate.password(d1.user.password);
    const baselineMessages = capturedNames();
    const address = syntheticAddress({ isDefault: true });
    gate.personal(k.mobile, k.email, plain.name, pack.name, address.recipientName, address.mobile, address.addressLine);

    try {
      await test.step('1 K builds a guest cart, registers (no code field) and the cart is merged once', async () => {
        await openStorefront(page, `/categories/${products.categoryId}`);
        await addFromCard(storefront(page).card(plain.name), plain.name);
        await openStorefront(page, `/products/${pack.id}`);
        await addFromProductPage(page, pack.name, 2);
        await expect.poll(() => storedQuantities(page)).toEqual({ [plain.id]: 1, [pack.id]: 2 });
        expect(await storedMergeId(page), 'the guest cart holds a merge id').not.toBeNull();
        await page.goto('/register');
        await expect(page.getByLabel(/one-time|verification code|authenticator|\bcode\b/i), 'no code field on registration').toHaveCount(0);
        await register(page, k);
        await expectNoGuestCart(page);
        await expect.poll(() => storedAccountCart(k.username)).toEqual({ lines: [[plain.id, 1], [pack.id, 2]], merges: 1 });
      });

      const mod = await watchedStaff(browser, 'moderator', gate, contexts);
      const mSession = await ApiSession.signIn(mod.user);
      gate.session(mSession);
      const a = await watchedStaff(browser, 'admin', gate, contexts);
      let orderA: FixtureOrder = { trackingNumber: '', orderId: '', placedAt: '' };
      let orderB: FixtureOrder = { trackingNumber: '', orderId: '', placedAt: '' };
      const place = async (): Promise<FixtureOrder> => {
        const ui = checkoutUi(page);
        await ready(ui, { account: true });
        const answered = placementResponseWhere(page);
        await ui.placeOrder.click();
        const placed = await expectPlacementResponse(await answered, { status: 201, guest: false });
        await expect(ui.placedHeading).toBeVisible();
        gate.personal(placed.order.trackingNumber);
        return { trackingNumber: placed.order.trackingNumber, orderId: orderIdOf(placed.order.trackingNumber), placedAt: placed.order.placedAt };
      };

      await test.step('2 K places Order A with the saved address after the access token expired, then Order B', async () => {
        const created = await AddressApi.forUser(api, k).create(address);
        expect(created.status(), 'the default address is saved').toBe(201);
        await loadWithAccountCart(page, () => page.goto(checkoutPath));
        await page.waitForTimeout(accessTokenLifetimeMs + 1_000);
        orderA = await place();
        await accountCartApi(api, k).seed([{ productId: plain.id, quantity: 2 }]);
        await loadWithAccountCart(page, () => page.goto(checkoutPath));
        orderB = await place();
        expect(orderA.trackingNumber !== orderB.trackingNumber, 'two different Orders').toBe(true);
        await page.goto(orderHistoryRoutes.listPage);
        await expect.poll(async () => {
          const text = await page.getByRole('main').innerText();
          return text.includes(orderA.trackingNumber) && text.includes(orderB.trackingNumber);
        }, { message: 'both Orders are listed' }).toBe(true);
        await expectHeaderCount(page, 0);
      });

      await test.step('3 K cancels Order A; it leaves the queue and staff cannot mark it ready', async () => {
        const queuesBefore = await workQueuesApi(mSession).read();
        await settledGoto(page, orderHistoryRoutes.detailPage(orderA.orderId));
        await expectCancelledDetail(await cancelInPage(page, isCustomerCancelRequest), orderA);
        expect(await statusOf(mSession, orderA.orderId), 'Order A is cancelled').toBe('CANCELLED');
        await page.reload();
        await expect(detailUi(page).chip.first(), 'Order A shows Cancelled after a reload').toContainText(customerStatusText('CANCELLED'));
        const queues = queueDelta(queuesBefore, await workQueuesApi(mSession).read());
        expect(queues.PLACED.count, 'the cancelled Order left the Placed queue').toBe(-1);
        // Ready needs a Confirmed Order, so a Cancelled one answers like any other wrong status: 409 STALE_UPDATE.
        await expectStaleAnswer(await dispatchApi(mSession).ready(orderA.orderId, orderVersion(orderA.trackingNumber), d1.id));
      });

      await test.step('4 Order B fails once, is sent out again and is delivered and collected', async () => {
        await openStaffDetail(mod.page, orderB.orderId, storedOrderOf(orderB.trackingNumber));
        expect((await confirmInPage(mod.page)).status(), 'confirm answers 200').toBe(200);
        expect((await markReadyInPage(mod.page, d1.user.username)).status(), 'mark ready answers 200').toBe(200);
        const driver = await watchedUser(browser, d1.user, gate, contexts);
        const outcomes = outcomeUi(driver.page);
        const note = failureNote();
        gate.personal(note);
        await outcomes.openFromAccount();
        await outcomes.selectTab('READY_FOR_DELIVERY');
        expect((await pickUpInPage(driver.page, orderB.trackingNumber)).status(), 'pick-up answers 200').toBe(200);
        await outcomes.selectTab('OUT_FOR_DELIVERY');
        expect((await outcomes.fail(orderB.trackingNumber, note)).answer.status(), 'the failed attempt answers 200').toBe(200);
        await openStaffDetail(mod.page, orderB.orderId, storedOrderOf(orderB.trackingNumber));
        expect((await retryInPage(mod.page, { keep: d1.user.username })).status(), 'the retry answers 200').toBe(200);
        await outcomes.selectTab('OUT_FOR_DELIVERY');
        expect((await outcomes.deliver(orderB.trackingNumber)).answer.status(), 'delivered answers 200').toBe(200);
        const recorded = await collectionApi(mSession).record(orderB.orderId, recordBody({
          version: orderVersion(orderB.trackingNumber), amount: storedOrderOf(orderB.trackingNumber).originalTotal,
          collectedAt: minuteFloor(deliveredAt(orderB.trackingNumber)),
        }));
        expect(recorded.status(), 'the collection answers 200').toBe(200);
        const outs = (await (await staffOrdersApi(mSession).detail(orderB.orderId)).json() as { history: { status: string }[] })
          .history.filter((entry) => entry.status === 'OUT_FOR_DELIVERY');
        expect(outs.length, 'two attempts in the staff history').toBe(2);
        await page.goto(orderHistoryRoutes.detailPage(orderB.orderId));
        await expect.poll(async () => (await page.getByRole('main').innerText()).includes(orderB.trackingNumber), {
          message: 'K\'s Order B page has loaded',
        }).toBe(true);
        expect((await page.getByRole('main').innerText()).includes(note), 'K\'s page never shows the delivery note').toBe(false);
      });

      await test.step('5 another Customer cannot read Order B; a DeliveryPerson cannot record cash or a refund', async () => {
        const stranger = await apiCustomer(api);
        gate.password(stranger.user.password);
        gate.session(stranger.session);
        const read = await stranger.session.call('GET', `/api/user/me/orders/${orderB.orderId}`);
        expect(read.status(), 'another Customer gets 404').toBe(404);
        const before = collectionRows(orderB.trackingNumber).length;
        const cash = await collectionApi(d1.session).record(orderB.orderId, recordBody({
          version: orderVersion(orderB.trackingNumber), amount: '1.00', collectedAt: minuteFloor(deliveredAt(orderB.trackingNumber)),
        }));
        await expectStaffError(cash, 403, 'ACCESS_DENIED');
        expect(collectionRows(orderB.trackingNumber).length, 'no collection was written').toBe(before);
        const refundsBefore = refundRows(orderB.trackingNumber).length;
        const version = orderVersion(orderB.trackingNumber);
        const decision = syntheticDecisionReason();
        const reference = syntheticRefundReference();
        const strangerReason = syntheticRefundReason();
        gate.personal(decision, reference, strangerReason);
        await expectStaffError(await refundApi(stranger.session).submit(orderB.orderId, submitBody({ reason: strangerReason })),
          404, 'NOT_FOUND');
        await expectStaffError(await refundApi(d1.session).review(orderB.orderId,
          reviewBody({ version, outcome: 'APPROVE', amount: '1.00', reason: decision })), 403, 'ACCESS_DENIED');
        await expectStaffError(await refundApi(d1.session).record(orderB.orderId, refundRecordBody({
          version, amount: '1.00', refundedOn: dhakaDateOf(new Date()), reference,
        })), 403, 'ACCESS_DENIED');
        expect(refundRows(orderB.trackingNumber).length, 'no Refund was written').toBe(refundsBefore);
      });

      let refundedReport: ReportFigures | undefined;
      await test.step('6 K requests a refund on Order B; M approves; Admin records it; the Today report follows', async () => {
        const reportBefore = figuresOf(await reportApi(mSession).read({ period: 'TODAY' }));
        const reason = syntheticRefundReason();
        const decision = syntheticDecisionReason();
        const reference = syntheticRefundReference();
        gate.personal(reason, decision, reference);
        await settledGoto(page, orderHistoryRoutes.detailPage(orderB.orderId));
        const request = refundRequestUi(page);
        await request.open();
        expect((await request.submit(reason)).status(), 'the refund request answers 200').toBe(200);
        await expect(request.chipRequested).toBeVisible();
        const amount = '10.00';
        await openDetailPage(mod.page, orderB.orderId);
        const reviewed = await staffRefundUi(mod.page).review({ outcome: 'APPROVE', amount, reason: decision });
        expect(reviewed.status(), 'the approval answers 200').toBe(200);
        await openDetailPage(a.page, orderB.orderId);
        const recording = recordRefundUi(a.page);
        await recording.open();
        expect((await recording.record({ reference }, amount)).status(), 'the record answers 200').toBe(200);
        refundedReport = figuresOf(await reportApi(mSession).read({ period: 'TODAY' }));
        expect(reportDelta(reportBefore, refundedReport), 'the Today report moved by exactly the refund')
          .toEqual(expectedDelta({ refunded: amount }));
        expect(refundRows(orderB.trackingNumber).map((row) => row.state), 'the refund is completed').toEqual(['COMPLETED']);
        await page.reload();
        await expect(request.chipRefunded(amount)).toBeVisible();
      });

      const userId = userIdOf(k.username);
      await test.step('7 K closes the account from a second session: a wrong password is refused, the right one closes it', async () => {
        const second = await watchedUser(browser, k, gate, contexts);
        const wrong = `Wrong-${randomBytes(6).toString('hex')}`;
        gate.password(wrong);
        const evidence = retainedEvidence(userId);
        await reopenClosure(page);
        await waitForHydration(closureUi(page).password);
        const refused = await closeInPage(page, wrong);
        expect(refused.status(), 'a wrong password answers 400').toBe(400);
        await expectFieldError(closureUi(page).password, closureCopy.passwordInvalid);
        await expectClosedAnswer(await closeInPage(page, k.password));
        await expect(page).toHaveURL('/');
        await expect(page.getByRole('status').filter({ hasText: closureCopy.accountClosed })).toBeVisible();
        expectCompleted(userId);
        expect(closureStateById(userId).accountState, 'the account is closed').toBe('CLOSED');
        expect(activeSessionCountById(userId), 'no session is left').toBe(0);
        await second.page.goto('/account');
        await expect(second.page, 'the second session is signed out').toHaveURL(/\/sign-in/);
        await signIn(page, k.username, k.password);
        await expect(page.getByRole('alert').filter({ hasText: closureCopy.authenticationFailed })).toBeVisible();
        expectSame(removedData(userId), removedAfterCompletion, 'the personal data is gone');
        expectSame(retainedEvidence(userId), evidence, 'staff evidence is unchanged by the closure');
      });

      await test.step('8 staff still open both Orders; the profile is gone; the report is unchanged', async () => {
        await openStaffDetail(mod.page, orderA.orderId, storedOrderOf(orderA.trackingNumber));
        await openDetailPage(mod.page, orderB.orderId);
        const adminSession = await ApiSession.signIn(a.user);
        gate.session(adminSession);
        const profile = await adminSession.call('GET', `/api/admin/users/${userId}/profile`);
        expect(profile.status(), 'the closed account has no profile').toBe(404);
        expect(((await profile.json()) as { code: string }).code, 'with the usual not-found code').toBe('NOT_FOUND');
        expect(figuresOf(await reportApi(mSession).read({ period: 'TODAY' })), 'the report equals the step 6 reading')
          .toEqual(refundedReport);
        expectInOrder(outboxEvents(orderB.trackingNumber), ['ORDER_PLACED', 'ORDER_CONFIRMED', 'ORDER_OUT_FOR_DELIVERY',
          'ORDER_DELIVERY_FAILED', 'ORDER_OUT_FOR_DELIVERY', 'ORDER_DELIVERED', 'REFUND_REQUESTED', 'REFUND_APPROVED',
          'REFUND_COMPLETED'], 'Order B');
        await gate.check(capturedSince(baselineMessages));
      });
    } finally {
      await disposeAll(contexts);
    }
  });
});

// ───────────────────────────────────────────── E2E-56-04 ─────────────────────────────────────────────

test.describe('E2E-56-04 the Bangla guest journey: password regeneration and refund', () => {
  test('E2E-56-04 a Moderator regenerates a guest password in Bangla, the guest requests a refund and sees its three states; '
    + 'staff see the same figures in English and every notification stays English',
  t2(...joined(35, 36, 45, 65)), async ({ browser, actors, api, playwright }, testInfo) => {
    test.skip(testInfo.project.name !== 'chrome', 'the Bangla launch journey runs on Chrome only');
    test.setTimeout(journeyTimeout);
    const admin = await actors('admin');
    const category = await createCategory(admin, `Bangla ${token()}`);
    const product = await seedCartProduct(admin, category.id, `${word()} Napa`, '135.00');
    const mod = await apiStaff(api, 'MODERATOR');
    const d1 = await deliveryPerson(api);
    const gate = secretGate();
    const contexts: BrowserContext[] = [];
    gate.password(admin.user.password);
    gate.session(mod.session);
    gate.session(d1.session);
    gate.password(d1.user.password);
    const baselineMessages = capturedNames();
    const recipient = syntheticRecipient();
    const placed = await placeGuestOrderThroughApi(playwright, [{ productId: product.id, quantity: 1 }], recipient);
    const tn = placed.trackingNumber;
    gate.password(placed.password);
    gate.personal(tn, recipient.recipientName, recipient.mobile, recipient.addressLine, passwordNote);
    const fixture: FixtureOrder = { trackingNumber: tn, orderId: orderIdOf(tn), placedAt: placed.placedAt };
    await collectedOrder(mod.session, fixture, d1);

    try {
      const staffBn = await banglaContext(browser, { baseURL: frontendUrl });
      contexts.push(staffBn);
      gate.watch(staffBn);
      const staffPage = await staffBn.newPage();
      gate.password(mod.user.password);
      let fresh = '';

      await test.step('1 M regenerates the password in Bangla: labels are Bangla, the password and Tracking Number stay Latin', async () => {
        await staffPage.goto('/sign-in');
        await staffPage.getByLabel(banglaCopy('signIn', 'identifier'), { exact: true }).fill(mod.user.username);
        await staffPage.getByLabel(banglaCopy('signIn', 'password'), { exact: true }).fill(mod.user.password);
        await staffPage.getByRole('button', { name: banglaCopy('signIn', 'submit'), exact: true }).click();
        await staffPage.waitForURL((url) => url.pathname !== '/sign-in');
        await staffPage.goto(staffOrderRoutes.detailPage(fixture.orderId));
        await expect(staffPage.getByRole('heading', { name: banglaCopy('staffGuestPassword', 'heading'), exact: true })).toBeVisible();
        await staffPage.getByRole('button', { name: banglaCopy('staffGuestPassword', 'regenerate'), exact: true }).click();
        const dialog = staffPage.getByRole('dialog');
        const title = dialog.getByRole('heading').first();
        await expect(title).toBeVisible();
        expect((await title.innerText()).trim() === banglaCopy('staffGuestPassword', 'dialogTitle').replace('{trackingNumber}', tn),
          'the dialog title is the Bangla title of the Order').toBe(true);
        await dialog.getByRole('group', { name: banglaCopy('staffGuestPassword', 'methodsLegend'), exact: true })
          .getByRole('checkbox', { name: banglaCopy('staffGuestPassword', 'methods.CALLBACK'), exact: true }).check();
        await dialog.getByRole('textbox', { name: banglaCopy('staffGuestPassword', 'noteLabel'), exact: true }).fill(passwordNote);
        await dialog.getByRole('group', { name: banglaCopy('staffGuestPassword', 'outcomeLegend'), exact: true })
          .getByRole('radio', { name: banglaCopy('staffGuestPassword', 'outcomes.VERIFIED'), exact: true }).check();
        const answered = regenerateResponseWhere(staffPage);
        await dialog.getByRole('button', { name: banglaCopy('staffGuestPassword', 'record'), exact: true }).click();
        const { password } = await expectRegenerationResponse(await answered, { outcome: 'VERIFIED', replayed: false, version: 2 });
        expect(password !== null, 'a verified regeneration carries a password').toBe(true);
        fresh = password!;
        gate.password(fresh);
        await expect(dialog.getByText(banglaCopy('staffGuestPassword', 'shownOnce'), { exact: true })).toBeVisible();
        const shown = dialog.locator('[translate="no"]').filter({ hasText: /[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}/ });
        expect(((await shown.first().textContent()) ?? '').trim() === fresh, 'the password stays Latin and equals the answer').toBe(true);
        await dialog.getByRole('button', { name: banglaCopy('staffGuestPassword', 'done'), exact: true }).click();
        await expect(dialog).toBeHidden();
      });

      const guestBn = await banglaContext(browser, { baseURL: frontendUrl });
      contexts.push(guestBn);
      gate.watch(guestBn);
      const guest = await guestBn.newPage();

      await test.step('2 the old password is refused in Bangla; the new one opens the Order', async () => {
        await guest.goto('/track');
        const main = guest.getByRole('main');
        await main.getByLabel(banglaCopy('tracking', 'trackingNumberLabel'), { exact: true }).fill(tn);
        await main.getByLabel(banglaCopy('tracking', 'passwordLabel'), { exact: true }).fill(placed.password);
        await main.getByRole('button', { name: banglaCopy('tracking', 'submit'), exact: true }).click();
        await expect(main.getByText(banglaCopy('tracking', 'mismatch'), { exact: true })).toBeVisible();
        await lookUpGuestOrder(guest, tn, fresh);
        await expect.poll(async () => (await guest.getByRole('main').innerText()).includes(tn), {
          message: 'the Order page shows its Tracking Number',
        }).toBe(true);
      });

      const chips = guest.getByRole('main').locator('.chip');
      await test.step('3 the guest requests a refund in Bangla and sees it requested', async () => {
        await guest.getByRole('button', { name: banglaCopy('orders', 'refund.request'), exact: true }).click();
        const dialog = guest.getByRole('dialog');
        const reason = syntheticRefundReason();
        gate.personal(reason);
        await dialog.getByLabel(banglaCopy('orders', 'refund.reasonLabel'), { exact: true }).fill(reason);
        const answered = submitResponseWhere(guest);
        await dialog.getByRole('button', { name: banglaCopy('orders', 'refund.submit'), exact: true }).click();
        expect((await answered).status(), 'the refund request answers 200').toBe(200);
        await expect(chips.filter({ hasText: banglaCopy('orders', 'refund.requested') })).toBeVisible();
      });

      const m = await watchedStaff(browser, 'moderator', gate, contexts);
      const a = await watchedStaff(browser, 'admin', gate, contexts);
      await test.step('4 M approves 20.00 and Admin records it; the guest sees both states with the same figures', async () => {
        const decision = syntheticDecisionReason();
        const reference = syntheticRefundReference();
        gate.personal(decision, reference);
        await openDetailPage(m.page, fixture.orderId);
        const reviewed = await staffRefundUi(m.page).review({ outcome: 'APPROVE', amount: '20.00', reason: decision });
        expect(reviewed.status(), 'the approval answers 200').toBe(200);
        await guest.reload();
        const approved = chips.filter({ hasText: banglaCopy('orders', 'refund.approved').split('{amount}')[0].trim() });
        await expect(approved).toBeVisible();
        expect(shownAmounts(await approved.innerText()).map((amount) => amount.value), 'the approved chip shows 20.00').toEqual(['20.00']);
        await openDetailPage(a.page, fixture.orderId);
        const recording = recordRefundUi(a.page);
        await recording.open();
        expect((await recording.record({ reference }, '20.00')).status(), 'the record answers 200').toBe(200);
        await guest.reload();
        const refunded = chips.filter({ hasText: banglaCopy('orders', 'refund.refunded').split('{amount}')[0].trim() });
        await expect(refunded).toBeVisible();
        expect(shownAmounts(await refunded.innerText()).map((amount) => amount.value), 'the refunded chip shows 20.00').toEqual(['20.00']);
      });

      await test.step('5 the English staff detail shows the same figures; every notification is English; the gate is clean', async () => {
        await openDetailPage(m.page, fixture.orderId);
        await staffPage.goto(staffOrderRoutes.detailPage(fixture.orderId));
        const staffAmounts = async (page: Page): Promise<string[]> =>
          shownAmounts(await page.getByRole('main').innerText()).map((amount) => amount.value).sort();
        for (const [shown, where] of [[staffPage, 'Bangla'], [m.page, 'English']] as const) {
          await expect.poll(() => staffAmounts(shown), { message: `the ${where} staff detail shows the refunded 20.00` })
            .toContain('20.00');
        }
        expect(await staffAmounts(m.page), 'the English staff detail shows the same amounts as the Bangla one')
          .toEqual(await staffAmounts(staffPage));
        expect(hasBengaliScript(await m.page.getByRole('main').innerText()), 'the English staff detail has no Bengali text')
          .toBe(false);
        expect(refundRows(tn).map((row) => [row.state, row.approvedAmount]), 'one completed refund of 20.00')
          .toEqual([['COMPLETED', '20.00']]);
        // The Order's placement, pick-up and delivery and the three refund notices each reach the guest by SMS.
        const messages = await capturedFor(tn, 6);
        expect(messages.some((message) => hasBengaliScript(message.text) || hasBengaliScript(message.subject ?? '')),
          'every captured notification is English').toBe(false);
        await gate.check(capturedSince(baselineMessages));
      });
    } finally {
      await disposeAll(contexts);
    }
  });
});
