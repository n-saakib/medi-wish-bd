import { readFileSync, statSync } from 'node:fs';
import type { Page, Request, Response } from '@playwright/test';
import { recordPage, storedText } from './accountRecoverySupport';
import { ApiSession, apiSuperAdmin, changeRole, findUser, readUserRoles } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { secretForms, syntheticRecipient } from './checkoutSupport';
import { failedOrder, staffOutcomeUi } from './deliveryOutcomeSupport';
import { regenerateFresh } from './guestPasswordSupport';
import { seedReviewProducts } from './manualReviewSupport';
import {
  accountOrder, acknowledge, awaitSent, customerMessagesCopy, deliveryRowFingerprint, followUpPath, forbiddenMessageText,
  guestOrder, itemOf, looseText, markDeliverySent, messageResponseWhere, messageUi, messagesApi, openOrderWithMessages,
  seedDeliveryOutcome, stateOrders, type MessageBody,
} from './notificationFailuresSupport';
import { capturedMessages, parseCapturedMessage } from './notificationStatus';
import { holdsAny } from './orderHistorySupport';
import { encodedForms, urlScanText } from './profileSupport';
import {
  findInQueue, isConfirmRequest, queueHit, queueUi, signInFor, staffDetailUi, staffOrderRoutes, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, injection, watchForInjection } from './storefrontSupport';
import { registerThroughApi, signInStaff, signedInModerator } from './support';
import { accessTokenLifetimeMs, apiLogPath, apiUrl, testNotificationCaptureVariable } from './testApi';

/**
 * Ticket 52 T6 regression, security and recovery specs (E2E-52-11…14) against the real jar, PostgreSQL and the built
 * Next server: no replay control and no payload (R1), private data out of URLs, titles, storage, console and logs,
 * freshness across a version change and a token refresh, and a Moderator demoted with the page open. Assertion
 * messages name steps, never a Tracking Number, id, password, recipient, contact or message text.
 *
 * Written test-first on 2026-12-10. Before the feature each case fails at its first positive control: the detail has
 * no alert or **Customer messages** section and the queue has no **Failed messages** tab. Amended the same day after
 * Ticket 41: E2E-52-11's no-replay check is scoped to the alert and the section, because Ticket 41's **Arrange retry**
 * is a delivery command in the Dispatch card, not a message replay (positive control on a Failed delivery Order).
 */
const t6 = (...extra: string[]) => ({ tag: ['@t52', '@t52-T6', ...extra] });
const expiredStatus = 'Your session has expired. Please sign in again.';
const replayWords = /re-?send|re-?try(?! again)|re-?play|send again|re-?submit|re-?queue|try sending/i;

/** Collects every API response body of `page` as text (for scanning); a body that cannot be read is skipped. */
function collectBodies(page: Page): { texts: string[]; settled: () => Promise<void> } {
  const texts: string[] = [];
  const pending: Promise<void>[] = [];
  page.on('response', (response: Response) => {
    if (!response.url().startsWith(apiUrl)) return;
    pending.push(response.text().then((text) => { texts.push(text); }, () => undefined));
  });
  return { texts, settled: async () => { await Promise.all(pending); } };
}

test.describe('E2E-52-11 no replay control, no payload', () => {
  test('E2E-52-11 opening every state shows only Mark followed up, sends only GET requests and exposes no message payload',
    t6('@regression', '@security', '@cross-41-52'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(480_000);
      const directory = process.env[testNotificationCaptureVariable];
      expect(directory, 'the run capture directory from the test API setup').toBeTruthy();
      const m = await signedInModerator(page);
      const mApi = await ApiSession.signIn(m);
      const env = { actors, api, playwright };
      const states = await stateOrders(env, 'Message regression', { user: m, session: mApi });
      const f = await accountOrder(env, states.k, states.products);
      await failedOrder(mApi, f, states.d);
      await seedDeliveryOutcome(f.trackingNumber, 'ORDER_DELIVERY_FAILED', 'SMS', 'REJECTED');
      const orders = [states.r, states.u, states.n, states.p, states.o, states.x, f];
      const before = orders.map((order) => deliveryRowFingerprint(order.trackingNumber));
      const forbidden = forbiddenMessageText(capturedMessages(directory!).map(parseCapturedMessage));
      const recorded = recordPage(page);
      const bodies = collectBodies(page);
      const ui = messageUi(page);
      const queue = queueUi(page);
      const dom: string[] = [];

      await test.step('M opens Failed messages and each affected detail with the section expanded', async () => {
        await queue.open();
        await queue.selectTab('MESSAGES');
        dom.push(await page.content());
        for (const order of orders) {
          await openOrderWithMessages(page, order);
          await ui.open();
          dom.push(await page.content());
          if (order === f) {
            await expect(staffOutcomeUi(page).arrangeRetry, 'positive control: Arrange retry is in the Dispatch card')
              .toBeVisible();
            await expect(ui.alert, 'positive control: the Delivery failed notice raised the alert').toHaveCount(1);
          }
          // Scoped to the two message regions: Ticket 41's Arrange retry is a delivery command, not a message replay.
          for (const [region, what] of [[ui.alert, 'alert'], [ui.section, 'section']] as const) {
            const buttons = await region.getByRole('button').allInnerTexts();
            const names = buttons.map((text) => text.replace(/\s+/g, ' ').trim()).filter((text) => text !== '');
            expect(names.filter((name) => replayWords.test(name)), `no replay-named button in the ${what}`).toEqual([]);
            expect(await region.getByRole('link', { name: replayWords }).count(), `no replay-named link in the ${what}`).toBe(0);
          }
          expect(await page.locator('a[href*="/actuator"], a[href*="/jobrunr"], a[href*="/dashboard"]').count(),
            'no operations link').toBe(0);
          const inAlert = await ui.alert.getByRole('button').allInnerTexts();
          expect(inAlert.map((text) => text.trim()).filter((text) => text !== '')
            .every((text) => text === customerMessagesCopy.markFollowedUp), 'the alert\'s only button is Mark followed up').toBe(true);
          const inSection = await ui.section.getByRole('button').allInnerTexts();
          expect(inSection.map((text) => text.trim()).filter((text) => text !== '')
            .every((text) => text === customerMessagesCopy.retry), 'the section\'s only button is Try again').toBe(true);
        }
      });

      await test.step('every request was a GET (auth refresh aside) and none went to a replay route', async () => {
        await recorded.settled();
        await bodies.settled();
        expect(recorded.calls.length, 'positive control: requests were recorded').toBeGreaterThan(0);
        expect(recorded.calls.filter((call) => call.method !== 'GET' && !call.path.startsWith('/api/auth/')),
          'no write request').toEqual([]);
        expect(recorded.calls.filter((call) => /\/(follow-up|resend|retry|replay|send)\b/.test(call.path)),
          'no follow-up or replay request').toEqual([]);
        expect(recorded.calls.some((call) => call.path.endsWith('/customer-messages')), 'positive control: messages were read')
          .toBe(true);
      });

      await test.step('no captured text, subject, email recipient or dedupe key in the DOM or any response; rows unchanged', async () => {
        expect(forbidden.length, 'positive control: the captures give values to scan for').toBeGreaterThan(0);
        expect(holdsAny(dom.join('\n'), forbidden), 'no payload in the DOM').toBe(false);
        expect(holdsAny(bodies.texts.join('\n'), forbidden), 'no payload in any API response').toBe(false);
        expect(orders.map((order) => deliveryRowFingerprint(order.trackingNumber)), 'no delivery row changed').toEqual(before);
      });
    });
});

test.describe('E2E-52-12 private data stays out of URLs, titles, storage, console and logs', () => {
  test('E2E-52-12 regenerated passwords, the Customer email, markup and ids stay out of every client and log surface',
    t6('@security', '@cross-32-52', '@cross-45-52'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(420_000);
      const logOffset = statSync(apiLogPath).size;
      const recorded = recordPage(page);
      const watch = watchForInjection(page);
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => { pageErrors.push(error.name); });
      const env = { actors, api, playwright };
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Message private');
      const k = await registerThroughApi(api);
      const markup = injection.productName;
      const g = await guestOrder(env, products, syntheticRecipient({ recipientName: markup }));
      const p = await accountOrder(env, k, products);
      const m = await signedInModerator(page);
      const mApi = await ApiSession.signIn(m);
      await awaitSent(signInFor(m), g, 'ORDER_PLACED', ['SMS']);
      await awaitSent(signInFor(m), p, 'ORDER_PLACED', ['SMS', 'EMAIL']);
      const regenerated = await regenerateFresh(mApi, g.orderId, 1);
      await seedDeliveryOutcome(g.trackingNumber, 'ORDER_PLACED', 'SMS', 'REJECTED');
      await seedDeliveryOutcome(p.trackingNumber, 'ORDER_PLACED', 'SMS', 'REJECTED');
      const ui = messageUi(page);
      const titles: string[] = [];
      const stored: string[] = [];
      const doms: string[] = [];
      const keep = async () => {
        titles.push(await page.title());
        stored.push(await storedText(page));
        // Only the Ticket 52 markup: the rest of the detail legitimately shows the Tracking Number and contact.
        for (const part of [ui.alert, ui.section]) {
          if (await part.count() > 0) doms.push(await part.first().evaluate((element) => element.outerHTML));
        }
      };
      let followUpRequestId = '';
      const cacheControls: string[] = [];
      page.on('response', (response) => {
        if (/\/customer-messages(\/follow-up)?$/.test(new URL(response.url()).pathname)) {
          cacheControls.push(response.headers()['cache-control'] ?? '');
        }
      });

      await test.step('M reads P and G, acknowledges G in the browser and reloads', async () => {
        await openOrderWithMessages(page, p);
        await ui.open();
        await keep();
        await openOrderWithMessages(page, g);
        await ui.open();
        await keep();
        const answered = page.waitForResponse((response) => response.request().method() === 'POST'
          && new URL(response.url()).pathname === followUpPath(g.orderId));
        await ui.markFollowedUp.click();
        const response = await answered;
        expect(response.status(), 'the follow-up answered 200').toBe(200);
        expect(response.headers()['cache-control'], 'the follow-up answer is no-store').toBe('no-store');
        followUpRequestId = response.headers()['x-request-id'] ?? '';
        expect(followUpRequestId, 'the follow-up carried an X-Request-ID').not.toBe('');
        await keep();
        await openOrderWithMessages(page, g, true);
        await ui.open();
        await keep();
      });

      await test.step('every messages answer is no-store; the markup name is inert', async () => {
        await recorded.settled();
        const reads = recorded.calls.filter((call) => /\/customer-messages(\/follow-up)?$/.test(call.path));
        expect(reads.length, 'positive control: message calls were recorded').toBeGreaterThan(0);
        expect(cacheControls.length, 'positive control: message answers were seen').toBeGreaterThan(0);
        expect(cacheControls.every((value) => value === 'no-store'), 'every message answer is no-store').toBe(true);
        await watch.assertInert();
        expect(pageErrors, 'no uncaught page error').toEqual([]);
      });

      await test.step('no password or Customer email in URLs, titles, storage, console, alert or section markup', async () => {
        const ids = [g.orderId, p.orderId];
        // The staff detail legitimately shows Tracking Numbers, so they are checked in the API log only (next step).
        expect(doms.length, 'positive control: alert or section markup was kept').toBeGreaterThan(0);
        const secrets = [regenerated.password, ...secretForms(g.password), k.email].flatMap(encodedForms);
        const urls = [...recorded.urls, ...recorded.calls.map((call) => `${apiUrl}${call.path}${call.query}`)];
        for (const [what, text] of Object.entries({
          URLs: urls.map(urlScanText).join('\n'), titles: titles.join('\n'), storage: stored.join('\n'),
          console: recorded.console.join('\n'), markup: doms.join('\n'),
        })) {
          expect(holdsAny(text, secrets), `no private value in ${what}`).toBe(false);
        }
        expect(holdsAny(stored.join('\n'), ids), 'web storage holds no Order id').toBe(false);
        for (const url of urls) {
          for (const id of ids) {
            if (url.includes(id)) expect(new URL(url).search.includes(id), 'an id is never in a query').toBe(false);
          }
        }
      });

      await test.step('the API log after the offset holds the follow-up status line and none of the values', async () => {
        let slice = '';
        await expect.poll(() => {
          const log = readFileSync(apiLogPath);
          slice = completeLogLines(log.subarray(logOffset).toString('utf8'));
          return hasStatusLog(log.toString('utf8'), followUpRequestId, 200);
        }, { message: 'the API log has the follow-up\'s correlated status line', timeout: 10_000 }).toBe(true);
        const stored2 = [g, p].map((order) => storedOrderOf(order.trackingNumber));
        expect(holdsAny(slice, [
          g.orderId, g.orderId.toUpperCase(), p.orderId, p.orderId.toUpperCase(), g.trackingNumber, p.trackingNumber,
          regenerated.password, ...secretForms(g.password), k.email, ...stored2.map((order) => order.recipientName),
        ]), 'the log holds no Order id, Tracking Number, password, email or recipient').toBe(false);
      });
    });
});

test.describe('E2E-52-13 freshness', () => {
  test('E2E-52-13 an open page keeps what it loaded, a staff command refetches it after a token refresh, a reload drops the Order',
    t6('@recovery'), async ({ page, browser, actors, api, playwright }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Message fresh');
      const u = await guestOrder({ actors, api, playwright }, products);
      const m = await signedInModerator(page);
      await awaitSent(signInFor(m), u, 'ORDER_PLACED', ['SMS']);
      await seedDeliveryOutcome(u.trackingNumber, 'ORDER_PLACED', 'SMS', 'PROVIDER_UNKNOWN');
      // M2 is a second, distinct Moderator in their own context.
      const { context: context2, page: m2, user: m2User } = await staffContext(browser, 'moderator');
      const m2Api = await ApiSession.signIn(m2User);
      const ui = messageUi(page);
      const detail = staffDetailUi(page);
      const queue2 = queueUi(m2);
      const statuses: { kind: 'confirm' | 'refresh'; status: number }[] = [];
      let reads = 0;
      page.on('request', (request: Request) => {
        const url = new URL(request.url());
        if (request.method() === 'GET' && url.pathname.endsWith('/customer-messages')) reads += 1;
      });
      page.on('response', (response) => {
        const url = new URL(response.url());
        if (isConfirmRequest(url, response.request().method())) statuses.push({ kind: 'confirm', status: response.status() });
        if (url.pathname === '/api/auth/refresh') statuses.push({ kind: 'refresh', status: response.status() });
      });

      try {
        await test.step('M opens U: May not have arrived with the alert; M2 opens Failed messages', async () => {
          const body = await openOrderWithMessages(page, u);
          expect(itemOf(body, 'ORDER_PLACED', 'SMS').status).toBe('UNCERTAIN');
          await expect(ui.alertMessage).toHaveText(looseText(customerMessagesCopy.singleAlert('ORDER_PLACED', 'SMS', u.mobile, 'UNCERTAIN')));
          await queue2.open();
          await queue2.selectTab('MESSAGES');
          await queueHit(m2Api, u.trackingNumber, 'MESSAGES');
          await expect((await queue2.showRow(u.trackingNumber, 'MESSAGES')).row, 'positive control: M2 sees U').toBeVisible();
        });

        await test.step('the late Accepted arrives and M idles past the token lifetime: the page still shows what it loaded', async () => {
          markDeliverySent(u.trackingNumber, 'ORDER_PLACED', 'SMS');
          const readsBefore = reads;
          await page.waitForTimeout(accessTokenLifetimeMs + 1_000);
          await expect(ui.alert, 'no flip without a read').toHaveCount(1);
          await ui.open();
          expect(await ui.rowText('ORDER_PLACED', 'SMS'), 'still May not have arrived').toContain('May not have arrived');
          expect(reads, 'no message read while idle').toBe(readsBefore);
        });

        await test.step('M confirms U: 401, one refresh, then 200; the page refetches and shows Sent with no alert', async () => {
          const before = reads;
          statuses.length = 0; // the page's own start-up refresh happened earlier; count only what the command causes
          const refetched = messageResponseWhere(page);
          await detail.confirm.click();
          await expect(detail.dialog).toBeVisible();
          await detail.dialogConfirm.click();
          await expect.poll(() => statuses.map((entry) => `${entry.kind}:${entry.status}`), { timeout: 20_000 })
            .toEqual(['confirm:401', 'refresh:200', 'confirm:200']);
          await refetched;
          expect(reads - before, 'the version change made the page refetch once').toBeGreaterThanOrEqual(1);
          await expect(ui.alert).toHaveCount(0);
          await ui.open();
          expect(await ui.rowText('ORDER_PLACED', 'SMS'), 'now Sent').toContain('Sent');
          await expect(page, 'no sign-in loop').not.toHaveURL(/\/sign-in/);
        });

        await test.step('M2 reloads Failed messages: U is gone', async () => {
          await queue2.reload();
          await queue2.selectTab('MESSAGES');
          expect((await messagesApi(m2Api).affected(0)).status(), 'the list answers').toBe(200);
          expect(await findInQueue(m2Api, u.trackingNumber, 'MESSAGES'), 'U is not listed').toBeNull();
          await expect(queue2.row(u.trackingNumber), 'U is not on the first page of the tab').toHaveCount(0);
          while (await queue2.next.isVisible() && await queue2.next.isEnabled()) {
            await queue2.nextPage();
            await expect(queue2.row(u.trackingNumber), 'U is not on any later page of the tab').toHaveCount(0);
          }
        });
      } finally {
        await m2Api.dispose();
        await context2.close();
      }
    });
});

test.describe('E2E-52-14 Moderator demoted with the page open', () => {
  test('E2E-52-14 after the demotion Mark followed up is refused and nothing is recorded; a reload shows no message data',
    t6('@security', '@cross-08-52'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const env = { actors, api, playwright };
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Message demote');
      const k = await registerThroughApi(api);
      const p = await accountOrder(env, k, products);
      const m = await signedInModerator(page);
      await awaitSent(signInFor(m), p, 'ORDER_PLACED', ['SMS', 'EMAIL']);
      await seedDeliveryOutcome(p.trackingNumber, 'ORDER_PLACED', 'SMS', 'REJECTED');
      const owner = await apiSuperAdmin(api);
      const mId = (await findUser(owner.session, m.username)).id;
      const ui = messageUi(page);
      const before = deliveryRowFingerprint(p.trackingNumber, { withFollowUp: true });
      const answers: number[] = [];
      page.on('response', (response) => {
        if (response.request().method() === 'POST' && new URL(response.url()).pathname === followUpPath(p.orderId)) {
          answers.push(response.status());
        }
      });
      let demoted = false;

      try {
        await test.step('M opens P with the alert, then is demoted', async () => {
          await openOrderWithMessages(page, p);
          await expect(ui.alert).toHaveCount(1);
          await changeRole(owner.session, mId, 'CUSTOMER', (await readUserRoles(owner.session, mId)).rolesVersion);
          demoted = true;
        });

        await test.step('M presses Mark followed up: 401 and sign-out, nothing recorded, no message data', async () => {
          await ui.markFollowedUp.click();
          await expect(page).toHaveURL(/\/sign-in(?:\?|$)/);
          await expect(page.getByRole('status').filter({ hasText: expiredStatus })).toBeVisible();
          expect(answers.length, 'the follow-up reached the server').toBeGreaterThan(0);
          expect(answers.every((status) => status === 401), 'every follow-up answer is 401, not 403').toBe(true);
          expect(deliveryRowFingerprint(p.trackingNumber, { withFollowUp: true }), 'nothing recorded in SQL').toEqual(before);
          await expect(ui.alert, 'no alert after sign-out').toHaveCount(0);
          await expect(ui.section, 'no section after sign-out').toHaveCount(0);
        });

        await test.step('a reload of the staff URL while demoted shows no message data', async () => {
          await signInStaff(page, m).catch(() => undefined);
          await page.goto(staffOrderRoutes.detailPage(p.orderId));
          await expect(page, 'a Customer is sent to the account page, not the staff Order').not.toHaveURL(/\/staff\//);
          await expect(ui.alert).toHaveCount(0);
          await expect(ui.section).toHaveCount(0);
        });
      } finally {
        if (demoted) await changeRole(owner.session, mId, 'MODERATOR', (await readUserRoles(owner.session, mId)).rolesVersion);
        await owner.session.dispose();
      }

      await test.step('M, a Moderator again, signs in and the follow-up works once', async () => {
        await signInStaff(page, m);
        await openOrderWithMessages(page, p);
        await expect(ui.alert).toHaveCount(1);
        const acknowledged = await acknowledge(await ApiSession.signIn(m), p.orderId);
        expect(acknowledged.status(), 'the follow-up answers 200 again').toBe(200);
        const body = await acknowledged.json() as MessageBody;
        expect(itemOf(body, 'ORDER_PLACED', 'SMS').followedUp?.by, 'recorded for M').toBe(m.username);
      });
    });
});
