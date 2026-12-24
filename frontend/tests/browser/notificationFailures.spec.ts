import type { Locator, Page, Request } from '@playwright/test';
import { holdNext, recordPage, storedText } from './accountRecoverySupport';
import { ApiSession } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, test } from './cartSupport';
import { secretForms, syntheticRecipient } from './checkoutSupport';
import { confirmOrder, deliveryPerson, dispatchUi, settledGoto, userContext } from './dispatchSupport';
import { regenerateFresh } from './guestPasswordSupport';
import { moneyFingerprint, seedReviewProducts } from './manualReviewSupport';
import {
  accountOrder, awaitAllDeliveriesSent, awaitSent, customerMessagesCopy, dispatchOrder, expectFollowUpRequest,
  expectMessageResponse, followUpResponseWhere, forbiddenMessageText, guestOrder, isFollowUpRequest, itemOf, looseText,
  messageResponseWhere, messageUi, messagesApi, openOrderWithMessages, retriedOrder, retriedOrderDeliveries,
  seedDeliveryOutcome, type MessageBody,
} from './notificationFailuresSupport';
import { awaitDeliveryState, capturedMessages, parseCapturedMessage } from './notificationStatus';
import { holdsAny, orderHistoryRoutes } from './orderHistorySupport';
import { accentColour, encodedForms, urlScanText } from './profileSupport';
import {
  confirmInPage, expectStaffError, findInQueue, queueHit, queueUi, signInFor, staffDetailResponseWhere, staffDetailUi,
  staffOrderRoutes, storedOrderOf,
} from './staffOrdersSupport';
import { injection, watchForInjection } from './storefrontSupport';
import { registerThroughApi, signedInModerator } from './support';
import { apiUrl, frontendUrl, testNotificationCaptureVariable } from './testApi';

/**
 * Failed customer messages against the real jar, PostgreSQL and the built Next server. The staff queue is global, so
 * each case names its own Orders by Tracking Number. The jar's capture provider always answers `Accepted`, so failures
 * are SQL stand-ins (`seedDeliveryOutcome`) on rows the worker sent. Assertion messages name steps, never a value.
 */

/** The text of the alert and of the opened section, with whitespace collapsed. */
async function messageText(page: Page): Promise<{ alert: string; section: string }> {
  const ui = messageUi(page);
  await ui.open();
  const clean = (text: string) => text.replace(/\s+/g, ' ').trim();
  return {
    alert: await ui.alert.count() === 0 ? '' : clean(await ui.alert.first().innerText()),
    section: clean(await ui.section.innerText()),
  };
}

test('E2E-52-01 a Moderator finds a failed message, follows it up once, and a newer failure brings the Order back',
  { tag: ['@t52', '@smoke', '@security', '@cross-08-52', '@cross-25-52', '@cross-26-52', '@cross-32-52', '@cross-33-52',
    '@cross-34-52', '@cross-45-52'] },
  async ({ page, browser, actors, api, playwright }) => {
    test.setTimeout(480_000);
    const env = { actors, api, playwright };
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Failed message');
    const k = await registerThroughApi(api);
    const p = await accountOrder(env, k, products);
    const q = await accountOrder(env, k, products);
    // A guest Order with a markup recipient name and a regenerated password; it stays failed throughout.
    const g = await guestOrder(env, products, syntheticRecipient({ recipientName: injection.productName }));
    const m = await signedInModerator(page);
    const mApi = await ApiSession.signIn(m);
    const signInM = signInFor(m);
    await awaitSent(signInM, q, 'ORDER_PLACED', ['SMS', 'EMAIL']);
    await awaitSent(signInM, p, 'ORDER_PLACED', ['SMS', 'EMAIL']);
    await awaitSent(signInM, g, 'ORDER_PLACED', ['SMS']);
    const regenerated = await regenerateFresh(mApi, g.orderId, 1);
    await seedDeliveryOutcome(p.trackingNumber, 'ORDER_PLACED', 'SMS', 'PROVIDER_UNAVAILABLE');
    await seedDeliveryOutcome(g.trackingNumber, 'ORDER_PLACED', 'SMS', 'REJECTED');
    const a = await staffContext(browser, 'admin');
    const recorded = recordPage(page);
    const watch = watchForInjection(page);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => { pageErrors.push(error.name); });
    const followUps: Request[] = [];
    page.on('request', (request) => {
      if (isFollowUpRequest(new URL(request.url()), request.method())) followUps.push(request);
    });
    const money = moneyFingerprint(p.trackingNumber);
    const ui = messageUi(page);
    const adminUi = messageUi(a.page);
    const detail = staffDetailUi(page);
    const queue = queueUi(page);
    const titles: string[] = [];
    const stored: string[] = [];
    const markup: string[] = [];
    const keep = async () => {
      titles.push(await page.title());
      stored.push(await storedText(page));
      // Only the message regions: the rest of the detail legitimately shows the Tracking Number and contact.
      for (const part of [ui.alert, ui.section]) {
        if (await part.count() > 0) markup.push(await part.first().evaluate((element) => element.outerHTML));
      }
    };

    try {
      let body!: MessageBody;
      await test.step('M selects Failed messages: P and G are listed, Q is not; M opens P', async () => {
        await queue.open();
        await queue.selectTab('MESSAGES');
        await expect(queue.caption).toHaveText(customerMessagesCopy.caption);
        await expect(queue.tab('MESSAGES')).toHaveText(customerMessagesCopy.tab);
        expect((await queueHit(mApi, p.trackingNumber, 'MESSAGES')).item.trackingNumber, 'P is listed').toBe(p.trackingNumber);
        await queueHit(mApi, g.trackingNumber, 'MESSAGES');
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
        await expect(ui.alert, `${what}: no email`).not.toContainText(k.email);
        await expect(ui.markFollowedUp, `${what}: one Mark followed up`).toHaveCount(1);
        await expect(primaryAction, `${what}: the primary action is still the Order command`).toBeVisible();
        expect(await ui.isOpen(), `${what}: the section starts collapsed`).toBe(false);
        await ui.open();
        await ui.expectRow(itemOf(body, 'ORDER_PLACED', 'SMS'));
        await ui.expectRow(itemOf(body, 'ORDER_PLACED', 'EMAIL'));
        expect(await ui.rowText('ORDER_PLACED', 'EMAIL'), `${what}: the EMAIL row reads Sent`).toContain('Sent');
        await keep();
      };

      await test.step('the alert and the collapsed section read per the plan, also after a settled reload', async () => {
        await expectPageReadsAsPlanned('opened');
        body = await openOrderWithMessages(page, p, true);
        await expectPageReadsAsPlanned('reloaded');
      });

      await test.step('K\'s own Order page shows no message failure and never asks; the staff read refuses K', async () => {
        const k1 = await userContext(browser, k);
        const customer = await ApiSession.signIn(k);
        try {
          const kRequests: string[] = [];
          k1.page.on('request', (request) => { kRequests.push(new URL(request.url()).pathname); });
          await settledGoto(k1.page, orderHistoryRoutes.detailPage(p.orderId));
          await expect(k1.page.getByRole('main')).toContainText(p.trackingNumber);
          const text = await k1.page.getByRole('main').innerText();
          expect(/customer messages|followed up|follow up|wasn['’]t delivered/i.test(text), 'K sees no message-failure content')
            .toBe(false);
          expect(kRequests.some((path) => path.includes('customer-messages')), 'K\'s page never asks for messages').toBe(false);
          await expectStaffError(await messagesApi(customer).messages(p.orderId), 403, 'ACCESS_DENIED');
        } finally {
          await customer.dispose();
          await k1.context.close();
        }
      });

      let afterConfirm = { alert: '', section: '' };
      await test.step('M confirms P; after the ORDER_CONFIRMED EMAIL is Sent the alert and the failed row remain', async () => {
        expect(await detail.history.count(), 'the History disclosure exists').toBe(1);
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
        expect(moneyFingerprint(p.trackingNumber), 'no money row changed').toEqual(money);
      });

      await test.step('A reads the same alert and section; Q has no alert and only Sent rows; only the confirm wrote', async () => {
        await openOrderWithMessages(a.page, p);
        expect(await messageText(a.page), 'A reads exactly what M read after the confirm').toEqual(afterConfirm);
        const qBody = await openOrderWithMessages(page, q);
        await expect(ui.alert, 'Q has no alert').toHaveCount(0);
        await ui.open();
        expect(qBody.items.every((item) => item.status === 'SENT'), 'Q is all Sent').toBe(true);
        await expect(ui.rows).toHaveCount(qBody.items.length);
        await recorded.settled();
        expect(recorded.calls.filter((call) => call.method !== 'GET' && !/\/confirm$|\/auth\//.test(call.path)),
          'no write besides the confirm').toEqual([]);
      });

      let first!: { by: string | null; at: string };
      const followedUpLine = () => looseText(customerMessagesCopy.followedUp(m.username, customerMessagesCopy.time(first.at)));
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
        const historyBefore = await detail.history.innerText();
        await page.evaluate(() => { (window as unknown as { __t52?: number }).__t52 = 1; });
        const requested = page.waitForRequest((request) => isFollowUpRequest(new URL(request.url()), request.method()));
        const answered = followUpResponseWhere(page);
        await ui.markFollowedUp.click();
        expectFollowUpRequest(await requested, [{ event: 'ORDER_PLACED', channel: 'SMS', occurrence: 1 }]);
        const marked = await expectMessageResponse(await answered, [
          { event: 'ORDER_PLACED', channel: 'SMS', status: 'FAILED', reason: 'RETRIES_USED', followedUp: { by: m.username } },
          { event: 'ORDER_PLACED', channel: 'EMAIL', status: 'SENT', reason: null, followedUp: 'none' },
          { event: 'ORDER_CONFIRMED', channel: 'EMAIL', status: 'SENT', reason: null, followedUp: 'none' },
        ]);
        first = itemOf(marked, 'ORDER_PLACED', 'SMS').followedUp!;
        await expect(ui.alert, 'the alert disappears').toHaveCount(0);
        await expect(ui.markFollowedUp, 'the button is gone').toHaveCount(0);
        await expect(ui.summary, 'focus moves to the Customer messages summary').toBeFocused();
        expect(await page.evaluate(() => (window as unknown as { __t52?: number }).__t52 ?? null), 'no full-page reload').toBe(1);
        await ui.open();
        await expect(ui.followedUpLine.first()).toHaveText(followedUpLine());
        await expect(detail.statusChip('CONFIRMED')).toBeVisible();
        expect(await detail.history.innerText(), 'History is unchanged').toBe(historyBefore);
        expect(storedOrderOf(p.trackingNumber).status, 'the Order status is unchanged').toBe('CONFIRMED');
        expect(followUps.length, 'one follow-up request').toBe(1);
        await keep();
      });

      await test.step('Failed messages no longer lists P and still lists G, also after a reload', async () => {
        await queue.open();
        await queue.selectTab('MESSAGES');
        expect(await findInQueue(mApi, p.trackingNumber, 'MESSAGES'), 'P left the tab').toBeNull();
        await queueHit(mApi, g.trackingNumber, 'MESSAGES');
        await queue.reload();
        await queue.selectTab('MESSAGES');
        await queue.showRow(g.trackingNumber, 'MESSAGES');
        await expect(queue.row(p.trackingNumber), 'P is not on the shown page').toHaveCount(0);
        expect(await findInQueue(mApi, p.trackingNumber, 'MESSAGES'), 'P is still gone after a reload').toBeNull();
      });

      await test.step('A reloads P: no alert and the same Followed up by line', async () => {
        await openOrderWithMessages(a.page, p, true);
        await expect(adminUi.alert).toHaveCount(0);
        await adminUi.open();
        await expect(adminUi.followedUpLine.first()).toHaveText(followedUpLine());
      });

      await test.step('a newer EMAIL failure brings the alert back for that message only, and P back to the tab', async () => {
        await seedDeliveryOutcome(p.trackingNumber, 'ORDER_CONFIRMED', 'EMAIL', 'REJECTED');
        await openOrderWithMessages(page, p, false);
        await expect(ui.alertMessage).toHaveText(looseText(customerMessagesCopy.singleAlert('ORDER_CONFIRMED', 'EMAIL', p.mobile)));
        await ui.open();
        await expect(ui.row('ORDER_PLACED', 'SMS'), 'the SMS row keeps its follow-up').toContainText('Followed up by');
        await expect(ui.row('ORDER_CONFIRMED', 'EMAIL'), 'the new failure is open').not.toContainText('Followed up by');
        await queueHit(mApi, p.trackingNumber, 'MESSAGES');
        await queue.open();
        await queue.selectTab('MESSAGES');
        const { row } = await queue.showRow(p.trackingNumber, 'MESSAGES');
        await expect(row, 'P is back in the tab').toBeVisible();
        expect(followUps.length, 'still one follow-up request').toBe(1);
      });

      await test.step('no password, contact or message text in URLs, titles, storage, console or message markup', async () => {
        await openOrderWithMessages(page, g);
        await ui.open();
        await keep();
        await watch.assertInert();
        expect(pageErrors, 'no uncaught page error').toEqual([]);
        await recorded.settled();
        const directory = process.env[testNotificationCaptureVariable];
        expect(directory, 'the run capture directory from the test API setup').toBeTruthy();
        const messages = forbiddenMessageText(capturedMessages(directory!).map(parseCapturedMessage));
        expect(messages.length, 'positive control: the captures give values to scan for').toBeGreaterThan(0);
        expect(markup.length, 'positive control: alert or section markup was kept').toBeGreaterThan(0);
        const secrets = [regenerated.password, ...secretForms(g.password), k.email, ...messages].flatMap(encodedForms);
        // The alert and the detail legitimately show the delivery mobile, so markup is not scanned for it.
        const mobiles = [p.mobile, g.mobile].flatMap(encodedForms);
        const urls = [...recorded.urls, ...recorded.calls.map((call) => `${apiUrl}${call.path}${call.query}`)];
        expect(recorded.calls.some((call) => call.path.endsWith('/customer-messages/follow-up')),
          'positive control: the message calls were recorded').toBe(true);
        for (const [what, text] of Object.entries({
          URLs: urls.map(urlScanText).join('\n'), titles: titles.join('\n'), storage: stored.join('\n'),
          console: recorded.console.join('\n'),
        })) {
          expect(holdsAny(text, [...secrets, ...mobiles]), `no private value in ${what}`).toBe(false);
        }
        expect(holdsAny(markup.join('\n'), secrets), 'no private value in the message markup').toBe(false);
        const ids = [p.orderId, g.orderId, q.orderId];
        expect(holdsAny(stored.join('\n'), ids), 'web storage holds no Order id').toBe(false);
        for (const url of urls) {
          for (const id of ids) {
            if (url.includes(id)) expect(new URL(url).search.includes(id), 'an id is never in a query').toBe(false);
          }
        }
      });
    } finally {
      await mApi.dispose();
      await a.context.close();
    }
  });

// The keyboard case: layout widths and a fixed past instant that must show as the next Dhaka day.
const widths = [375, 1280] as const;
const pastInstant = '2026-01-01T18:30:00Z';
const pastShown = '2 Jan 2026, 12:30 am';

const outlineColour = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).outlineColor);

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

/** Fulfils the first request of `page` to the staff API whose path and `messages` query match with a bounded 500. */
async function failNext(page: Page, matches: (url: URL, method: string) => boolean): Promise<void> {
  let served = false;
  await page.route((url) => url.href.startsWith(apiUrl), async (route) => {
    const request = route.request();
    if (served || !matches(new URL(request.url()), request.method())) return route.fallback();
    served = true;
    return route.fulfill({
      status: 500, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' },
      body: JSON.stringify({ code: 'INTERNAL_ERROR', message: 'Something went wrong.', requestId: 'synthetic-request' }),
    });
  });
}

test('E2E-52-21 the Failed messages tab, alert and follow-up work by keyboard and fit 375 and 1280 px',
  { tag: ['@t52', '@a11y', '@compat', '@cross-41-52'] }, async ({ page, actors, api, playwright }) => {
    test.setTimeout(540_000);
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Message access');
    const k = await registerThroughApi(api);
    const d = await deliveryPerson(api);
    const f5 = await accountOrder({ actors, api, playwright }, k, products);
    const m = await signedInModerator(page);
    const mApi = await ApiSession.signIn(m);
    const signInM = signInFor(m);
    await awaitSent(signInM, f5, 'ORDER_PLACED', ['SMS', 'EMAIL']);
    await confirmOrder(mApi, f5);
    await dispatchOrder(mApi, f5, d);
    await awaitSent(signInM, f5, 'ORDER_CONFIRMED', ['EMAIL']);
    await awaitSent(signInM, f5, 'ORDER_OUT_FOR_DELIVERY', ['SMS', 'EMAIL']);
    await seedDeliveryOutcome(f5.trackingNumber, 'ORDER_PLACED', 'SMS', 'REJECTED', { updatedAt: pastInstant });
    await seedDeliveryOutcome(f5.trackingNumber, 'ORDER_PLACED', 'EMAIL', 'PROVIDER_UNKNOWN');
    await seedDeliveryOutcome(f5.trackingNumber, 'ORDER_CONFIRMED', 'EMAIL', 'RETRYING');
    await seedDeliveryOutcome(f5.trackingNumber, 'ORDER_OUT_FOR_DELIVERY', 'SMS', 'LOCAL_FAILURE');
    // Order R (Ticket 41): one failed attempt and a retry, nine messages, with its own delivery person.
    const r = await accountOrder({ actors, api, playwright }, k, products);
    await retriedOrder(mApi, r, await deliveryPerson(api));
    await awaitAllDeliveriesSent(r.trackingNumber, retriedOrderDeliveries, 15_000);
    await seedDeliveryOutcome(r.trackingNumber, 'ORDER_DELIVERY_FAILED', 'SMS', 'REJECTED');
    const ui = messageUi(page);
    const queue = queueUi(page);
    await page.setViewportSize({ width: 375, height: 812 });
    const accent = await accentColour(page);
    let body!: MessageBody;

    await test.step('375 px keyboard: Tab to Failed messages, then to the Order\'s row link, then open it', async () => {
      await queue.open();
      await tabTo(page, queue.tab('MESSAGES'));
      expect(await outlineColour(queue.tab('MESSAGES')), 'amber focus ring on Failed messages').toBe(accent);
      await page.keyboard.press('Enter');
      await expect(queue.caption).toHaveText(customerMessagesCopy.caption);
      await queue.showRow(f5.trackingNumber, 'MESSAGES');
      await expectTargets([queue.tab('MESSAGES')]);
      await expectNoOverflow(page, 'the Failed messages list at 375 px');
      await tabTo(page, queue.rowLink(f5.trackingNumber));
      const read = messageResponseWhere(page);
      await page.keyboard.press('Enter');
      body = await expectMessageResponse(await read);
      await expect(ui.alert).toHaveCount(1);
    });

    await test.step('the alert is named and polite, takes no focus; Mark followed up has a ring and a 44 px target', async () => {
      await expect(ui.alert, 'the alert has an accessible name').toHaveAccessibleName(/\S/);
      const politeness = await ui.alert.evaluate((element) => ({
        polite: element.getAttribute('role') === 'status' || element.getAttribute('aria-live') === 'polite',
        assertive: element.getAttribute('role') === 'alert' || element.getAttribute('aria-live') === 'assertive',
        focused: element.contains(document.activeElement),
      }));
      expect(politeness, 'announced politely, not assertively, and not focused').toEqual({ polite: true, assertive: false, focused: false });
      await expect(ui.alertMessage).toHaveText(looseText(customerMessagesCopy.pluralAlert(3, f5.mobile)));
      await tabTo(page, ui.markFollowedUp);
      expect(await outlineColour(ui.markFollowedUp), 'amber focus ring on Mark followed up').toBe(accent);
      await expectTargets([ui.markFollowedUp, ui.summary]);
    });

    await test.step('375 px keyboard: the disclosure opens by Enter; five rows read as text; no overflow', async () => {
      await tabTo(page, ui.summary);
      await page.keyboard.press('Enter');
      await expect.poll(ui.isOpen).toBe(true);
      await expect(ui.rows).toHaveCount(5);
      for (const item of body.items) await ui.expectRow(item);
      const pastRow = await ui.rowText('ORDER_PLACED', 'SMS');
      expect(pastRow, 'the fixed past time shows the next Dhaka day').toContain(pastShown);
      expect(itemOf(body, 'ORDER_PLACED', 'SMS').updatedAt.startsWith('2026-01-01T18:30:00'), 'the API holds the instant').toBe(true);
      await expectNoOverflow(page, 'the detail with five rows at 375 px');
    });

    await test.step('1280 px: the list and the detail with five rows have no overflow', async () => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await expectNoOverflow(page, 'the detail with five rows at 1280 px');
      await queue.open();
      await queue.selectTab('MESSAGES');
      await expectNoOverflow(page, 'the Failed messages list at 1280 px');
      await openOrderWithMessages(page, f5);
      await page.setViewportSize({ width: 375, height: 812 });
    });

    await test.step('Order R: nine rows incl. "Delivery failed" have no overflow at 375 and 1280 px', async () => {
      const read = await openOrderWithMessages(page, r);
      expect(read.totalItems, 'Order R has nine messages').toBe(retriedOrderDeliveries);
      for (const width of widths) {
        await page.setViewportSize({ width, height: 812 });
        await ui.open();
        await expect(ui.rows).toHaveCount(retriedOrderDeliveries);
        await expect(ui.row('ORDER_DELIVERY_FAILED', 'SMS')).toBeVisible();
        await ui.expectRow(itemOf(read, 'ORDER_DELIVERY_FAILED', 'SMS'));
        await expectNoOverflow(page, `the detail of Order R at ${width} px`);
      }
      await page.setViewportSize({ width: 375, height: 812 });
      await openOrderWithMessages(page, f5);
    });

    await test.step('a failed messages read shows Try again: 44 px target, no overflow, at both widths', async () => {
      for (const width of widths) {
        await page.setViewportSize({ width, height: 812 });
        await page.unrouteAll({ behavior: 'wait' });
        await page.waitForLoadState('networkidle');
        await failNext(page, (url, method) => method === 'GET' && url.pathname.endsWith('/customer-messages'));
        await page.goto(staffOrderRoutes.detailPage(f5.orderId));
        await ui.open();
        await expect(ui.loadFailed).toBeVisible();
        await expectTargets([ui.tryAgain]);
        await expectNoOverflow(page, `the load failure at ${width} px`);
      }
      await page.unrouteAll({ behavior: 'wait' });
      await page.setViewportSize({ width: 375, height: 812 });
      body = await openOrderWithMessages(page, f5);
    });

    await test.step('375 px keyboard: Mark followed up is disabled while saving; focus lands on the summary; Followed up by shows', async () => {
      await ui.open();
      const release = await holdNext(page, isFollowUpRequest);
      await tabTo(page, ui.markFollowedUp);
      const requested = page.waitForRequest((request) => isFollowUpRequest(new URL(request.url()), request.method()));
      const answered = followUpResponseWhere(page);
      await page.keyboard.press('Enter');
      await requested;
      await expect(ui.markFollowedUp, 'disabled while saving').toBeDisabled();
      release();
      const after = await expectMessageResponse(await answered);
      await expect(ui.alert).toHaveCount(0);
      await expect(ui.summary, 'focus moves to the Customer messages summary').toBeFocused();
      await ui.open();
      await expect(ui.followedUpLine.first()).toHaveText(looseText(customerMessagesCopy.followedUp(m.username,
        customerMessagesCopy.time(itemOf(after, 'ORDER_PLACED', 'SMS').followedUp!.at))));
      await page.unrouteAll({ behavior: 'wait' });
    });

    await test.step('the Followed up by line has no overflow at 375 and 1280 px', async () => {
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        await expectNoOverflow(page, `the followed-up detail at ${width} px`);
      }
    });

    await test.step('the empty tab "No failed customer messages." has no overflow at both widths', async () => {
      await page.route((url) => url.href.startsWith(apiUrl), async (route) => {
        const url = new URL(route.request().url());
        if (route.request().method() !== 'GET' || url.pathname !== staffOrderRoutes.queue
          || url.searchParams.get('messages') !== 'FAILED') return route.fallback();
        return route.fulfill({
          status: 200, contentType: 'application/json', headers: {
            'Cache-Control': 'no-store', 'X-Request-ID': 'req-52-empty-tab', 'Access-Control-Allow-Credentials': 'true',
            'Access-Control-Allow-Origin': route.request().headers().origin ?? frontendUrl,
          },
          body: JSON.stringify({ items: [], page: 0, size: 20, totalItems: 0 }),
        });
      });
      for (const width of widths) {
        await page.setViewportSize({ width, height: 812 });
        await queue.open();
        await queue.selectTab('MESSAGES');
        await expect(queue.empty('MESSAGES')).toBeVisible();
        await expectNoOverflow(page, `the empty Failed messages tab at ${width} px`);
      }
      await page.unrouteAll({ behavior: 'wait' });
    });
  });
