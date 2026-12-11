import type { Locator, Page } from '@playwright/test';
import { holdNext } from './accountRecoverySupport';
import { ApiSession } from './apiSession';
import { expect, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, test } from './cartSupport';
import { confirmOrder, deliveryPerson } from './dispatchSupport';
import { seedReviewProducts } from './manualReviewSupport';
import {
  accountOrder, awaitAllDeliveriesSent, awaitSent, customerMessagesCopy, dispatchOrder, expectMessageResponse,
  followUpResponseWhere, isFollowUpRequest, itemOf, looseText, messageResponseWhere, messageUi, openOrderWithMessages,
  retriedOrder, retriedOrderDeliveries, seedDeliveryOutcome, type MessageBody,
} from './notificationFailuresSupport';
import { accentColour } from './profileSupport';
import { queueUi, signInFor, staffOrderRoutes } from './staffOrdersSupport';
import { registerThroughApi, signedInModerator } from './support';
import { apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 52 T7 accessibility and layout (E2E-52-21): the keyboard-only path (Failed messages tab, row link, Mark
 * followed up, the Customer messages disclosure), an alert with an accessible name that is announced politely without
 * taking focus, **Mark followed up** disabled while saving, focus on the Customer messages summary afterwards, rows
 * as text, 44 px targets, the amber focus ring, no horizontal overflow at 375 and 1280 px (the list, the detail of the
 * five-message Order F5 with its rows expanded, the nine-message Order R of Ticket 41 with the longest label "Delivery
 * failed", the error state, the "Followed up by" line and the empty tab), and the fixed past time
 * `2026-01-01T18:30:00Z` shown as the next Dhaka day. The strings come from `en.json` and are unit-checked there.
 *
 * Written test-first on 2026-12-10. Before the feature it fails at its first positive control: the staff queue has no
 * **Failed messages** tab to Tab to. Amended the same day after Ticket 41: Order R's layout and the `@cross-41-52` tag.
 */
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

test.describe('E2E-52-21 keyboard, labels and layouts', () => {
  test('E2E-52-21 follow-up works by keyboard with an announced alert, 44 px targets and no overflow at 375 and 1280 px',
    { tag: ['@t52', '@t52-T7', '@a11y', '@compat', '@cross-41-52'] }, async ({ page, actors, api, playwright }) => {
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
});
