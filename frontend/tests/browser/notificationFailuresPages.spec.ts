import type { Page, Request, Response } from '@playwright/test';
import { recordPage } from './accountRecoverySupport';
import { ApiSession } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { confirmOrder, deliveryPerson, deliveryUi, dispatchUi, settledGoto, userContext, userIdOf } from './dispatchSupport';
import { moneyFingerprint, seedReviewProducts } from './manualReviewSupport';
import {
  accountOrder, affectedResponseWhere, awaitSent, customerMessagesCopy, deliveryRowFingerprint, dispatchOrder,
  expectFollowUpRequest, expectMessageResponse, followUpResponseWhere, guestOrder, itemOf, stateOrders,
  isFollowUpRequest, isMessageStatusRequest, looseText, messageResponseWhere, microsecondInstant, messageUi, messagesApi,
  openOrderWithMessages, seedDeliveryOutcome, withCaptureUnavailable, type FixtureEnv, type MessageBody, type Placed,
} from './notificationFailuresSupport';
import { awaitDeliveryState, capturedMessages } from './notificationStatus';
import { orderHistoryRoutes } from './orderHistorySupport';
import {
  findInQueue, queueHit, queueUi, signInFor, staffDetailResponseWhere, staffDetailUi, staffOrderRoutes,
  storedOrderOf, confirmInPage,
} from './staffOrdersSupport';
import { registerThroughApi, signedInModerator } from './support';
import { apiUrl, frontendUrl, testNotificationCaptureVariable } from './testApi';

/**
 * Ticket 52 T5 page specs (E2E-52-01…06): the Failed messages tab, the follow-up alert, the Customer messages section
 * and **Mark followed up** in the browser against the real jar, PostgreSQL and the built Next server. The staff queue
 * is global, so each test names its own Orders by Tracking Number and finds them through the API (`queueHit`). The
 * jar's `capture` provider always answers `Accepted`, so failures are guarded SQL stand-ins (`seedDeliveryOutcome`)
 * on rows the worker sent. No Tracking Number, id, password, recipient, mobile or message text is written to a title
 * or message; assertion messages name the step.
 *
 * Written test-first on 2026-12-10. Before the feature each test fails at its first positive control: the staff queue
 * has no **Failed messages** tab and the detail has no alert or **Customer messages** section.
 *
 * Deviation from the E2E plan: the Orders are placed through the API (`plainOrder`), not typed into the checkout
 * page; the page flows under test start at the staff queue, and Ticket 25's placement is not what these cases check.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t52', '@t52-T5', ...extra] });

/** The text of the alert, the section's rows and its follow-up lines, with whitespace collapsed (for equality). */
async function messageText(page: Page): Promise<{ alert: string; section: string }> {
  const ui = messageUi(page);
  await ui.open();
  const clean = (text: string) => text.replace(/\s+/g, ' ').trim();
  return {
    alert: await ui.alert.count() === 0 ? '' : clean(await ui.alert.first().innerText()),
    section: clean(await ui.section.innerText()),
  };
}

/** Counts the customer-messages reads and follow-up posts the page makes from now on. */
function countMessageRequests(page: Page): { reads: () => number; posts: () => number; postRequests: Request[] } {
  let reads = 0;
  const postRequests: Request[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (isMessageStatusRequest(url, request.method())) reads += 1;
    if (isFollowUpRequest(url, request.method())) postRequests.push(request);
  });
  return { reads: () => reads, posts: () => postRequests.length, postRequests };
}

/** Fulfils the next request that `matches` with a bounded `500` once; returns how many it answered. */
async function failOnce(page: Page, matches: (url: URL, method: string) => boolean): Promise<() => number> {
  let served = 0;
  await page.route((url) => url.href.startsWith(apiUrl), async (route) => {
    const request = route.request();
    if (served > 0 || !matches(new URL(request.url()), request.method())) return route.fallback();
    served += 1;
    return route.fulfill({
      status: 500, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' },
      body: JSON.stringify({ code: 'INTERNAL_ERROR', message: 'Something went wrong.', requestId: 'synthetic-request' }),
    });
  });
  return () => served;
}

test.describe('E2E-52-01 staff find a failed message, read its safe status and keep working', () => {
  test('E2E-52-01 the Failed messages tab lists the Order, the alert and section read per the plan, and it persists after reload',
    t5('@cross-25-52', '@cross-26-52', '@cross-33-52', '@cross-34-52'), async ({ page, browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const env: FixtureEnv = { actors, api, playwright };
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Failed message');
      const k = await registerThroughApi(api);
      const p = await accountOrder(env, k, products);
      const q = await accountOrder(env, k, products);
      const m = await signedInModerator(page);
      const mApi = await ApiSession.signIn(m);
      const signInM = signInFor(m);
      await awaitSent(signInM, q, 'ORDER_PLACED', ['SMS', 'EMAIL']);
      await awaitSent(signInM, p, 'ORDER_PLACED', ['EMAIL']);
      await seedDeliveryOutcome(p.trackingNumber, 'ORDER_PLACED', 'SMS', 'PROVIDER_UNAVAILABLE');
      const a = await staffContext(browser, 'admin');
      const recorded = recordPage(page);
      const money = moneyFingerprint(p.trackingNumber);
      const seeded = deliveryRowFingerprint(p.trackingNumber);
      const ui = messageUi(page);
      const detail = staffDetailUi(page);
      const queue = queueUi(page);

      try {
        let body!: MessageBody;
        await test.step('M selects Failed messages: P is listed, Q is not; the caption and tab read per the plan', async () => {
          await queue.open();
          await queue.selectTab('MESSAGES');
          await expect(queue.caption).toHaveText(customerMessagesCopy.caption);
          await expect(queue.tab('MESSAGES')).toHaveText(customerMessagesCopy.tab);
          expect((await queueHit(mApi, p.trackingNumber, 'MESSAGES')).item.trackingNumber, 'P is listed').toBe(p.trackingNumber);
          expect(await findInQueue(mApi, q.trackingNumber, 'MESSAGES'), 'Q is not listed').toBeNull();
          const { row } = await queue.showRow(p.trackingNumber, 'MESSAGES');
          await expect(row).toBeVisible();
          await expect(queue.row(q.trackingNumber), 'Q is not on the shown page').toHaveCount(0);
          const opened = staffDetailResponseWhere(page);
          const read = messageResponseWhere(page);
          await queue.rowLink(p.trackingNumber).click();
          expect((await opened).status(), 'the detail answered').toBe(200);
          body = await expectMessageResponse(await read, [
            { event: 'ORDER_PLACED', channel: 'SMS', status: 'FAILED', reason: 'RETRIES_USED', attempts: 5, followedUp: 'none' },
            { event: 'ORDER_PLACED', channel: 'EMAIL', status: 'SENT', reason: null, followedUp: 'none' },
          ]);
        });

        const expectPageReadsAsPlanned = async (what: string, primaryAction = detail.confirm) => {
          await expect(ui.alert, `${what}: one alert`).toHaveCount(1);
          await expect(ui.alertMessage, `${what}: the alert text`).toHaveText(
            looseText(customerMessagesCopy.singleAlert('ORDER_PLACED', 'SMS', p.mobile)));
          await expect(ui.alert, `${what}: no message text or email`).not.toContainText(k.email);
          await expect(ui.markFollowedUp, `${what}: one Mark followed up`).toHaveCount(1);
          await expect(primaryAction, `${what}: the primary action is still the Order command`).toBeVisible();
          expect(await ui.isOpen(), `${what}: the section starts collapsed`).toBe(false);
          await ui.open();
          await ui.expectRow(itemOf(body, 'ORDER_PLACED', 'SMS'));
          await ui.expectRow(itemOf(body, 'ORDER_PLACED', 'EMAIL'));
          expect(await ui.rowText('ORDER_PLACED', 'EMAIL'), `${what}: the EMAIL row reads Sent`)
            .toContain('Sent');
        };

        await test.step('the alert and the section read per the plan; the section is collapsed by default', async () => {
          await expectPageReadsAsPlanned('opened');
        });

        await test.step('after a settled reload the page is identical', async () => {
          body = await openOrderWithMessages(page, p, true);
          await expectPageReadsAsPlanned('reloaded');
        });

        let afterConfirm = { alert: '', section: '' };
        await test.step('M confirms P; after the ORDER_CONFIRMED EMAIL is Sent the alert and the failed row remain', async () => {
          const historyBefore = await detail.history.count();
          expect(historyBefore, 'the History disclosure exists').toBe(1);
          const answered = await confirmInPage(page);
          expect(answered.status(), 'the confirm answered').toBe(200);
          await expect(detail.statusChip('CONFIRMED')).toBeVisible();
          await awaitDeliveryState(signInM, p.trackingNumber, 'EMAIL', 'SENT', 15_000, apiUrl, 'ORDER_CONFIRMED');
          body = await openOrderWithMessages(page, p, true);
          await expectPageReadsAsPlanned('after the confirm', dispatchUi(page).markReady);
          afterConfirm = await messageText(page);
          await ui.expectRow(itemOf(body, 'ORDER_CONFIRMED', 'EMAIL'));
          expect(itemOf(body, 'ORDER_CONFIRMED', 'EMAIL').status, 'the confirmation email is Sent, never Sending').toBe('SENT');
          await detail.open(detail.history);
          const history = await detail.history.innerText();
          expect(history, 'History has the confirm line').toContain('Confirmed');
          expect(/deliver|message|failed|SMS/i.test(history.replace(/ready for delivery/gi, '')), 'no message line in History')
            .toBe(false);
          expect(moneyFingerprint(p.trackingNumber), 'no money or Order row changed').toEqual(money);
        });

        await test.step('A reads the same alert and section text; K sees nothing; Q has no alert and only Sent rows', async () => {
          await openOrderWithMessages(a.page, p);
          expect(await messageText(a.page), 'A reads exactly what M read after the confirm').toEqual(afterConfirm);
          const k1 = await userContext(browser, k);
          try {
            const kRequests: string[] = [];
            k1.page.on('request', (request) => { kRequests.push(new URL(request.url()).pathname); });
            await settledGoto(k1.page, orderHistoryRoutes.detailPage(p.orderId));
            await expect(k1.page.getByRole('main')).toContainText(p.trackingNumber);
            const text = await k1.page.getByRole('main').innerText();
            expect(/customer messages|followed up|follow up|wasn['’]t delivered/i.test(text), 'K sees no message-failure content').toBe(false);
            expect(kRequests.some((path) => path.includes('customer-messages')), 'K\'s page never asks for messages').toBe(false);
          } finally {
            await k1.context.close();
          }
          const qBody = await openOrderWithMessages(page, q);
          await expect(ui.alert, 'Q has no alert').toHaveCount(0);
          await ui.open();
          expect(qBody.items.every((item) => item.status === 'SENT'), 'Q is all Sent').toBe(true);
          await expect(ui.rows).toHaveCount(qBody.items.length);
        });

        await test.step('no read changed the seeded row or the Order', async () => {
          await recorded.settled();
          const now = deliveryRowFingerprint(p.trackingNumber).filter((row) => row.eventType === 'ORDER_PLACED');
          expect(now, 'the ORDER_PLACED rows are exactly as seeded').toEqual(seeded.filter((row) => row.eventType === 'ORDER_PLACED'));
          expect(recorded.calls.filter((call) => call.method !== 'GET' && !/\/confirm$|\/auth\//.test(call.path)),
            'no write besides the confirm').toEqual([]);
        });
      } finally {
        await a.context.close();
      }
    });
});

test.describe('E2E-52-02 the message status cannot be loaded', () => {
  test('E2E-52-02 a failed read shows Try again and no false state; the list failure is an error, not empty; a reload recovers',
    t5('@recovery'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(240_000);
      const env: FixtureEnv = { actors, api, playwright };
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Message outage');
      const k = await registerThroughApi(api);
      const p = await accountOrder(env, k, products);
      const m = await signedInModerator(page);
      const mApi = await ApiSession.signIn(m);
      await awaitSent(signInFor(m), p, 'ORDER_PLACED', ['EMAIL']);
      await seedDeliveryOutcome(p.trackingNumber, 'ORDER_PLACED', 'SMS', 'REJECTED');
      const recorded = recordPage(page);
      const ui = messageUi(page);
      const detail = staffDetailUi(page);
      const queue = queueUi(page);
      const counter = countMessageRequests(page);

      await test.step('the first read fails: Couldn\'t load and Try again, no alert, no button, no Sent rows', async () => {
        const served = await failOnce(page, isMessageStatusRequest);
        await page.waitForLoadState('networkidle');
        const opened = staffDetailResponseWhere(page);
        const read = messageResponseWhere(page);
        await page.goto(staffOrderRoutes.detailPage(p.orderId));
        expect((await opened).status(), 'the detail itself answered').toBe(200);
        expect((await read).status(), 'the messages read failed').toBe(500);
        expect(served(), 'one induced failure').toBe(1);
        await ui.open();
        await expect(ui.loadFailed).toBeVisible();
        await expect(ui.tryAgain).toBeVisible();
        await expect(ui.alert, 'no follow-up alert').toHaveCount(0);
        await expect(ui.markFollowedUp, 'no Mark followed up').toHaveCount(0);
        await expect(ui.rows, 'no rows').toHaveCount(0);
        await expect(ui.section, 'no Sent or all-sent claim').not.toContainText(/\bSent\b/);
        await expect(detail.trackingHeading(p.trackingNumber), 'the rest of the detail is usable').toBeVisible();
        await expect(detail.confirm, 'the primary action stays').toBeVisible();
      });

      await test.step('Try again issues one new messages request and the alert and the failed row appear', async () => {
        const before = counter.reads();
        const read = messageResponseWhere(page);
        await ui.tryAgain.click();
        const body = await expectMessageResponse(await read);
        expect(counter.reads() - before, 'exactly one new messages request').toBe(1);
        await expect(ui.alertMessage).toHaveText(looseText(customerMessagesCopy.singleAlert('ORDER_PLACED', 'SMS', p.mobile)));
        await ui.expectRow(itemOf(body, 'ORDER_PLACED', 'SMS'));
        await expect(ui.loadFailed).toHaveCount(0);
      });

      await test.step('the list fails: an error state with Try again, not the empty text; a reload lists P', async () => {
        await page.unrouteAll({ behavior: 'wait' });
        const served = await failOnce(page, (url, method) => method === 'GET' && url.origin === apiUrl
          && url.pathname === staffOrderRoutes.queue && url.searchParams.get('messages') === 'FAILED');
        await queue.open();
        const answered = affectedResponseWhere(page);
        await queue.tab('MESSAGES').click();
        expect((await answered).status(), 'the list read failed').toBe(500);
        expect(served(), 'one induced failure').toBe(1);
        await expect(queue.alert).toBeVisible();
        await expect(queue.tryAgain).toBeVisible();
        await expect(queue.empty('MESSAGES'), 'not the empty state').toHaveCount(0);
        await expect(queue.rows, 'no rows').toHaveCount(0);
        await queue.reload();
        await queue.selectTab('MESSAGES');
        expect((await queueHit(mApi, p.trackingNumber, 'MESSAGES')).item.trackingNumber, 'P is listed after the reload')
          .toBe(p.trackingNumber);
        await expect(queue.rowLink(p.trackingNumber).or(queue.next).first()).toBeVisible();
      });

      await test.step('no console error beyond the two induced ones', async () => {
        await recorded.settled();
        const unexpected = recorded.console.filter((line) => !/status of 500/.test(line));
        expect(unexpected, 'only the induced 500s were logged').toEqual([]);
        expect(recorded.console.length, 'at most the two induced failures').toBeLessThanOrEqual(2);
      });
    });
});

test.describe('E2E-52-03 pending, uncertain, no-contact and other events read differently', () => {
  test('E2E-52-03 Sending, May not have arrived, No email on file and other events carry their own labels and alerts',
    t5('@cross-37-52', '@cross-40-52'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(480_000);
      const m = await signedInModerator(page);
      const mApi = await ApiSession.signIn(m);
      const { r, u, n, o, x } = await stateOrders({ actors, api, playwright }, 'Message states', { user: m, session: mApi });
      const xMobile = x.mobile;
      const ui = messageUi(page);
      const queue = queueUi(page);

      const inspect = async (order: { orderId: string; trackingNumber: string }, expectedAlert: string | null) => {
        const body = await openOrderWithMessages(page, order);
        if (expectedAlert === null) await expect(ui.alert, 'no alert').toHaveCount(0);
        else await expect(ui.alertMessage, 'the alert text').toHaveText(looseText(expectedAlert));
        await ui.open();
        for (const item of body.items) if (item.channel !== null) await ui.expectRow(item);
        return body;
      };

      await test.step('M opens Failed messages: U, N, X and O are listed and R is not', async () => {
        await queue.open();
        await queue.selectTab('MESSAGES');
        for (const order of [u, n, x, o]) await queueHit(mApi, order.trackingNumber, 'MESSAGES');
        expect(await findInQueue(mApi, r.trackingNumber, 'MESSAGES'), 'R is not listed').toBeNull();
      });

      await test.step('R shows Sending with no reason and no alert', async () => {
        const body = await inspect(r, null);
        const sms = itemOf(body, 'ORDER_PLACED', 'SMS');
        expect([sms.status, sms.reason], 'Sending, no reason').toEqual(['PENDING', null]);
        expect(await ui.rowText('ORDER_PLACED', 'SMS'), 'the row has no reason').not.toMatch(/Couldn['’]t|Refused|No email/);
        await expect(ui.markFollowedUp).toHaveCount(0);
      });

      await test.step('U shows May not have arrived, distinct from Not delivered, with the uncertain-only alert', async () => {
        const body = await inspect(u, customerMessagesCopy.singleAlert('ORDER_PLACED', 'SMS', u.mobile, 'UNCERTAIN'));
        expect(itemOf(body, 'ORDER_PLACED', 'SMS').status).toBe('UNCERTAIN');
        expect(await ui.rowText('ORDER_PLACED', 'SMS')).toContain(customerMessagesCopy.eventLabel('ORDER_PLACED'));
        expect(await ui.rowText('ORDER_PLACED', 'SMS')).not.toContain('Not delivered');
      });

      await test.step('N shows Not delivered with No email on file on the EMAIL row', async () => {
        const body = await inspect(n, customerMessagesCopy.singleAlert('ORDER_PLACED', 'EMAIL', n.mobile));
        expect(itemOf(body, 'ORDER_PLACED', 'EMAIL')).toMatchObject({ status: 'FAILED', reason: 'NO_CONTACT' });
        expect(await ui.rowText('ORDER_PLACED', 'EMAIL')).toContain('No email on file');
      });

      await test.step('X shows its event label and the refusal; the review reason stays in the Review card only', async () => {
        const body = await inspect(x, customerMessagesCopy.singleAlert('ORDER_REJECTED', 'SMS', xMobile));
        expect(itemOf(body, 'ORDER_REJECTED', 'SMS')).toMatchObject({ status: 'FAILED', reason: 'REFUSED' });
        expect(await ui.rowText('ORDER_REJECTED', 'SMS')).toContain('Refused by the provider');
        await expect(ui.section, 'the review reason is not in the messages').not.toContainText(x.reason);
        await expect(ui.alert).not.toContainText(x.reason);
      });

      await test.step('O shows its event label and Couldn\'t be sent', async () => {
        const body = await inspect(o, customerMessagesCopy.singleAlert('ORDER_OUT_FOR_DELIVERY', 'SMS', o.mobile));
        expect(itemOf(body, 'ORDER_OUT_FOR_DELIVERY', 'SMS')).toMatchObject({ status: 'FAILED', reason: 'NOT_SENT' });
        expect(await ui.rowText('ORDER_OUT_FOR_DELIVERY', 'SMS')).toContain(customerMessagesCopy.eventLabel('ORDER_OUT_FOR_DELIVERY'));
      });
    });
});

test.describe('E2E-52-04 a real retry from the worker on the jar (optional, A-9)', () => {
  test('E2E-52-04 a message the provider could not take reads Sending, never raises the alert, and reads Sent once the worker retries',
    t5('@recovery'), async ({ page, actors, api, playwright }) => {
      test.setTimeout(420_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Message retry');
      const m = await signedInModerator(page);
      const signInM = signInFor(m);
      const ui = messageUi(page);
      const directory = process.env[testNotificationCaptureVariable]!;
      let entered = false;
      let g!: Placed;

      try {
        await withCaptureUnavailable(async () => {
          entered = true;
          g = await guestOrder({ actors, api, playwright }, products);
          // The row is PENDING before the first attempt too, so poll until that attempt has been recorded.
          await expect.poll(async () => {
            const pending = await awaitDeliveryState(signInM, g.trackingNumber, 'SMS', 'PENDING', 30_000);
            return [pending.attempts >= 1, pending.outcome];
          }, { message: 'the first attempt found the provider unavailable', timeout: 60_000, intervals: [500] })
            .toEqual([true, 'PROVIDER_UNAVAILABLE']);
          const body = await openOrderWithMessages(page, g);
          expect(itemOf(body, 'ORDER_PLACED', 'SMS').status, 'Sending while it retries').toBe('PENDING');
          await expect(ui.alert, 'no alert while retrying').toHaveCount(0);
          await ui.open();
          expect(await ui.rowText('ORDER_PLACED', 'SMS')).toContain('Sending');
        });
      } catch (error) {
        test.skip(!entered, `The capture directory could not be set aside, so the case is skipped (A-9): ${(error as Error).name}`);
        throw error;
      }

      await test.step('after the provider is back the worker retries: Sent with two tries, one capture, no alert', async () => {
        await awaitDeliveryState(signInM, g.trackingNumber, 'SMS', 'SENT', 90_000);
        const body = await openOrderWithMessages(page, g, true);
        const sms = itemOf(body, 'ORDER_PLACED', 'SMS');
        expect([sms.status, sms.attempts], 'Sent after a second attempt').toEqual(['SENT', 2]);
        await ui.open();
        await ui.expectRow(sms);
        await expect(ui.alert, 'no alert at any point').toHaveCount(0);
        const captures = capturedMessages(directory).filter((file) => file.text.includes(g.trackingNumber)
          && file.file.startsWith('SMS-'));
        expect(captures.length, 'one capture file: the retry reused one dedupe key').toBe(1);
        expect(storedOrderOf(g.trackingNumber).status, 'the Order status is unchanged').toBe('PLACED');
      });
    });
});

test.describe('E2E-52-05 wrong actors see nothing', () => {
  test('E2E-52-05 the owning Customer, a DeliveryPerson and a signed-out visitor are sent away without a message request',
    t5('@security', '@cross-03-52', '@cross-08-52', '@cross-40-52'), async ({ page, browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const env: FixtureEnv = { actors, api, playwright };
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Message actors');
      const k = await registerThroughApi(api);
      const p = await accountOrder(env, k, products);
      const o = await accountOrder(env, k, products);
      const m = await signedInModerator(page);
      const mApi = await ApiSession.signIn(m);
      const d = await deliveryPerson(api);
      await seedDeliveryOutcome(p.trackingNumber, 'ORDER_PLACED', 'SMS', 'REJECTED');
      await awaitSent(signInFor(m), o, 'ORDER_PLACED', ['SMS', 'EMAIL']);
      await dispatchOrder(mApi, o, d);
      await seedDeliveryOutcome(o.trackingNumber, 'ORDER_OUT_FOR_DELIVERY', 'SMS', 'LOCAL_FAILURE');
      const visitor = await browser.newContext({ baseURL: frontendUrl });
      const dContext = await userContext(browser, d.user);
      const kContext = await userContext(browser, k);
      const ui = messageUi(page);

      try {
        await test.step('positive control: M sees the alert on P', async () => {
          await openOrderWithMessages(page, p);
          await expect(ui.alertMessage).toHaveText(looseText(customerMessagesCopy.singleAlert('ORDER_PLACED', 'SMS', p.mobile)));
        });

        await test.step('K and D are sent to /account from P\'s staff URL with no message or follow-up request', async () => {
          for (const who of [kContext, dContext]) {
            const calls = recordPage(who.page);
            await settledGoto(who.page, staffOrderRoutes.detailPage(p.orderId));
            await expect(who.page, 'sent to the account page').toHaveURL('/account');
            await calls.settled();
            expect(calls.calls.filter((call) => /customer-messages/.test(call.path)), 'no message request').toEqual([]);
          }
        });

        await test.step('D\'s /delivery card for the affected dispatched Order shows no message state', async () => {
          const delivery = deliveryUi(dContext.page);
          await delivery.openFromAccount();
          const listed = await delivery.selectTab('OUT_FOR_DELIVERY');
          expect(listed.items.map((item) => item.id), 'D sees O on the way').toContain(o.orderId);
          const card = delivery.card(o.trackingNumber);
          await expect(card).toBeVisible();
          const text = await card.innerText();
          expect(/customer message|follow up|followed up|wasn['’]t delivered|may not have arrived|Couldn['’]t be sent/i.test(text),
            'the card carries no message state').toBe(false);
        });

        await test.step('a signed-out visitor goes to sign-in', async () => {
          const anonymous = await visitor.newPage();
          await settledGoto(anonymous, `${staffOrderRoutes.queuePage}?messages=FAILED`);
          await expect(anonymous).toHaveURL(/\/sign-in(?:\?|$)/);
        });
      } finally {
        await visitor.close();
        await dContext.context.close();
        await kContext.context.close();
      }
    });
});

test.describe('E2E-52-06 Mark followed up: the Order leaves the tab and it persists', () => {
  test('E2E-52-06 one follow-up request of exactly the open pairs, no reload, the Order leaves the tab, a newer failure returns it',
    t5('@cross-08-52'), async ({ page, browser, actors, api, playwright }) => {
      test.setTimeout(480_000);
      const env: FixtureEnv = { actors, api, playwright };
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Message follow-up');
      const k = await registerThroughApi(api);
      const p = await accountOrder(env, k, products);
      const p2 = await accountOrder(env, k, products);
      const m = await signedInModerator(page);
      const mApi = await ApiSession.signIn(m);
      const signInM = signInFor(m);
      await awaitSent(signInM, p, 'ORDER_PLACED', ['SMS', 'EMAIL']);
      await confirmOrder(mApi, p);
      await awaitDeliveryState(signInM, p.trackingNumber, 'EMAIL', 'SENT', 15_000, apiUrl, 'ORDER_CONFIRMED');
      await seedDeliveryOutcome(p.trackingNumber, 'ORDER_PLACED', 'SMS', 'REJECTED');
      await seedDeliveryOutcome(p2.trackingNumber, 'ORDER_PLACED', 'SMS', 'REJECTED');
      const a = await staffContext(browser, 'admin');
      const ui = messageUi(page);
      const adminUi = messageUi(a.page);
      const detail = staffDetailUi(page);
      const queue = queueUi(page);
      const counter = countMessageRequests(page);
      const answers: Response[] = [];
      page.on('response', (response) => {
        if (isFollowUpRequest(new URL(response.url()), response.request().method())) answers.push(response);
      });

      try {
        await openOrderWithMessages(a.page, p);
        await expect(adminUi.alert, 'A has P open with the alert').toHaveCount(1);
        let first!: { by: string | null; at: string };
        let historyBefore = '';

        await test.step('M opens P from Failed messages and presses Mark followed up', async () => {
          await queue.open();
          await queue.selectTab('MESSAGES');
          await queue.showRow(p.trackingNumber, 'MESSAGES');
          const opened = staffDetailResponseWhere(page);
          const read = messageResponseWhere(page);
          await queue.rowLink(p.trackingNumber).click();
          await opened;
          await expectMessageResponse(await read);
          await expect(ui.alert).toHaveCount(1);
          await detail.open(detail.history);
          historyBefore = await detail.history.innerText();
          await page.evaluate(() => { (window as unknown as { __t52?: number }).__t52 = 1; });
          const requested = page.waitForRequest((request) => isFollowUpRequest(new URL(request.url()), request.method()));
          const answered = followUpResponseWhere(page);
          await ui.markFollowedUp.click();
          expectFollowUpRequest(await requested, [{ event: 'ORDER_PLACED', channel: 'SMS' }]);
          const body = await expectMessageResponse(await answered, [
            { event: 'ORDER_PLACED', channel: 'SMS', status: 'FAILED', reason: 'REFUSED', followedUp: { by: m.username } },
            { event: 'ORDER_PLACED', channel: 'EMAIL', status: 'SENT', reason: null, followedUp: 'none' },
            { event: 'ORDER_CONFIRMED', channel: 'EMAIL', status: 'SENT', reason: null, followedUp: 'none' },
          ]);
          first = itemOf(body, 'ORDER_PLACED', 'SMS').followedUp!;
          await expect(ui.alert, 'the alert disappears').toHaveCount(0);
          await expect(ui.markFollowedUp, 'the button is gone').toHaveCount(0);
          await expect(ui.summary, 'focus moves to the Customer messages summary').toBeFocused();
          expect(await page.evaluate(() => (window as unknown as { __t52?: number }).__t52 ?? null), 'no full-page reload').toBe(1);
          await ui.open();
          await expect(ui.followedUpLine.first()).toHaveText(
            looseText(customerMessagesCopy.followedUp(m.username, customerMessagesCopy.time(first.at))));
          await expect(detail.statusChip('CONFIRMED')).toBeVisible();
          expect(await detail.history.innerText(), 'History is unchanged').toBe(historyBefore);
        });

        await test.step('Failed messages no longer lists P and still lists P2, also after a reload', async () => {
          await queue.open();
          await queue.selectTab('MESSAGES');
          expect(await findInQueue(mApi, p.trackingNumber, 'MESSAGES'), 'P left the tab').toBeNull();
          await queueHit(mApi, p2.trackingNumber, 'MESSAGES');
          await queue.reload();
          await queue.selectTab('MESSAGES');
          expect(await findInQueue(mApi, p.trackingNumber, 'MESSAGES'), 'P is still gone after a reload').toBeNull();
          await queueHit(mApi, p2.trackingNumber, 'MESSAGES');
        });

        await test.step('A reloads P: no alert and the same Followed up by line', async () => {
          await openOrderWithMessages(a.page, p, true);
          await expect(adminUi.alert).toHaveCount(0);
          await adminUi.open();
          await expect(adminUi.followedUpLine.first()).toHaveText(
            looseText(customerMessagesCopy.followedUp(m.username, customerMessagesCopy.time(first.at))));
        });

        await test.step('a newer EMAIL failure brings the alert back for that message only, and P back to the tab', async () => {
          await seedDeliveryOutcome(p.trackingNumber, 'ORDER_CONFIRMED', 'EMAIL', 'REJECTED');
          await openOrderWithMessages(page, p, false);
          await expect(ui.alertMessage).toHaveText(looseText(customerMessagesCopy.singleAlert('ORDER_CONFIRMED', 'EMAIL', p.mobile)));
          await ui.open();
          await expect(ui.row('ORDER_PLACED', 'SMS'), 'the SMS row keeps its follow-up').toContainText('Followed up by');
          await expect(ui.row('ORDER_CONFIRMED', 'EMAIL'), 'the new failure is open').not.toContainText('Followed up by');
          await queueHit(mApi, p.trackingNumber, 'MESSAGES');
        });

        await test.step('M double-clicks Mark followed up on P2: at most two requests, each 200, one record in SQL', async () => {
          const before = counter.posts();
          answers.length = 0;
          await openOrderWithMessages(page, p2);
          await expect(ui.alert).toHaveCount(1);
          await ui.markFollowedUp.dblclick();
          await expect(ui.alert).toHaveCount(0);
          await expect.poll(() => answers.length, 'at least one follow-up answered').toBeGreaterThanOrEqual(1);
          await expect.poll(() => answers.length, 'every follow-up request sent has been answered')
            .toBe(counter.posts() - before);
          const sent = counter.posts() - before;
          expect(sent, 'at most two follow-up requests').toBeLessThanOrEqual(2);
          for (const answer of answers) expect(answer.status(), 'each follow-up answered 200').toBe(200);
          const records = deliveryRowFingerprint(p2.trackingNumber, { withFollowUp: true })
            .filter((row) => row.followedUpAt !== null && row.followedUpAt !== undefined);
          expect(records.map((row) => `${row.eventType}/${row.channel}`), 'exactly one record, on the SMS row')
            .toEqual(['ORDER_PLACED/SMS']);
          expect(records[0].followedUpBy, 'recorded for M').toBe(userIdOf(m.username));
          const shown = itemOf(await (await messagesApi(mApi).messages(p2.orderId)).json() as MessageBody, 'ORDER_PLACED', 'SMS').followedUp!;
          const firstBody = await answers[0].json() as MessageBody;
          const firstAt = itemOf(firstBody, 'ORDER_PLACED', 'SMS').followedUp!.at;
          expect(microsecondInstant(records[0].followedUpAt!), 'the time of the first 200').toBe(microsecondInstant(firstAt));
          expect(shown, 'a reread shows the same who and when').toEqual({ by: m.username, at: firstAt });
        });
      } finally {
        await a.context.close();
      }
    });
});
