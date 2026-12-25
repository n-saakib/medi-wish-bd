import type { Locator, Page, Request } from '@playwright/test';
import { holdNext, recordPage, storedText } from './accountRecoverySupport';
import { ApiSession, expectError } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { accountCartApi, expectTargets, horizontalOverflow, loadWithAccountCart, signInWithCart, test } from './cartSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placementResponseWhere, ready, syntheticRecipient,
} from './checkoutSupport';
import {
  awaitDashboardSettled, bucketLabels, bucketOf, captureWorkQueues, closeOutAll, countWorkQueuesReads, dashboardCopy, dashboardPath,
  dashboardUi, entryOf, failWorkQueuesReads, fiftiethLoad, installWorkQueuesRequestCounter, isWorkQueuesRead, lastBodyOf, loadOf,
  oldestText, olderThanAll, openClocked, openDashboard, pressRefresh, queueDelta, queueHrefFor, queueNames, raiseLoad, sameInstant,
  settledAfter, stubWorkQueues, syntheticWorkQueues, tick, workQueuesApi, workQueuesRequestCount, workQueuesRoute, type WorkQueuesBody,
} from './dashboardSupport';
import { outOrder, outcomeApi } from './deliveryOutcomeSupport';
import { answeredWhere, deliveryPerson, settledGoto } from './dispatchSupport';
import {
  approveInPage, guestReviewOrder, plainOrder, reviewUi, seedReviewProducts, type FixtureOrder,
} from './manualReviewSupport';
import { accentColour, encodedForms } from './profileSupport';
import { expectQueueQuery, expectQueueResponse, isQueueRequest, orderVersion, queueUi } from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { apiUrl, frontendUrl } from './testApi';

/**
 * The staff Dashboard against the real jar, PostgreSQL and the built Next server. One schema is shared by every run, so the
 * journey asserts DELTAS of the API read taken before and after its fixtures; ages are moved by SQL (`olderThanAll`), the fake
 * clock drives only the polling timers, and every read trigger settles in real time before a `runFor` of 10 s or more. Every
 * Order is closed in `finally`. States the shared schema cannot produce on demand (six-digit counts, a 400-day age, a
 * 50-character username, the empty store) are `stubWorkQueues` bodies. No title or message holds an identifier.
 */

/** K places a flagged Order in the browser (cart seeded through the API) and returns the fixture. */
async function placeInBrowser(page: Page, api: Parameters<typeof accountCartApi>[0], k: Awaited<ReturnType<typeof registerThroughApi>>,
  productId: string, recipient: ReturnType<typeof syntheticRecipient>): Promise<FixtureOrder> {
  const ui = checkoutUi(page);
  await accountCartApi(api, k).seed([{ productId, quantity: 1 }]);
  await signInWithCart(page, k);
  await loadWithAccountCart(page, () => settledGoto(page, checkoutPath));
  await ready(ui, { account: true });
  await fillRecipient(ui, recipient);
  const answered = placementResponseWhere(page);
  await ui.placeOrder.click();
  const placed = await expectPlacementResponse(await answered, { status: 201, guest: false });
  await expect(ui.placedHeading).toBeVisible();
  return { trackingNumber: placed.order.trackingNumber, orderId: orderIdOf(placed.order.trackingNumber), placedAt: placed.order.placedAt };
}

test('E2E-48-01 Orders change, both dashboards follow on the next 30 s read, a tile opens the same Orders, and a reload agrees',
  { tag: ['@t48', '@smoke', '@regression', '@security', '@cross-37-48', '@cross-40-48', '@cross-41-48'] },
  async ({ page, browser, actors, api, playwright }) => {
    test.setTimeout(420_000);
    const admin = await actors('admin');
    const products = await seedReviewProducts(admin, 'Dashboard journey');
    const k = await registerThroughApi(api);
    const m = await staffContext(browser, 'moderator');
    const a = await staffContext(browser, 'admin');
    const mSession = await ApiSession.signIn(m.user);
    const aSession = await ApiSession.signIn(a.user);
    const kSession = await ApiSession.signIn(k);
    const raised: FixtureOrder[] = [];
    let p: FixtureOrder | null = null;
    let guest: FixtureOrder | null = null;
    let d1: Awaited<ReturnType<typeof deliveryPerson>> | null = null;
    const [ra, rg] = [
      syntheticRecipient({ recipientName: 'Ilyas Moonbrook', mobile: '01911223045', addressLine: 'Moonbrook Terrace 63' }),
      syntheticRecipient({ recipientName: 'Tove Larkspur', mobile: '01722334056', addressLine: 'Larkspur Close 41' })];
    try {
      // The baseline is read before D1 exists, so A's totalPeople at step 7 is baseline + 1.
      const baseline = await workQueuesApi(mSession).read();
      d1 = await deliveryPerson(api);
      const person = d1;
      const raise = baseline.deliveryLoad.totalPeople >= 50 ? fiftiethLoad(baseline) : 0;
      raised.push(...await raiseLoad(mSession, () => plainOrder(api, k, products), person, raise));
      const raisedBaseline = await workQueuesApi(mSession).read();

      captureWorkQueues(m.page);
      captureWorkQueues(a.page);
      await Promise.all([installWorkQueuesRequestCounter(m.page), installWorkQueuesRequestCounter(a.page)]);
      await Promise.all([m.page.clock.install(), a.page.clock.install()]);

      await test.step('1 both open the staff home, find Dashboard first and follow it', async () => {
        for (const who of [m, a]) {
          await settledGoto(who.page, '/staff');
          await expect(who.page.getByRole('navigation', { name: 'Staff pages' }).getByRole('link').first()).toHaveText(dashboardCopy.link);
          await openDashboard(who.page);
          await expect(who.page).toHaveURL(new RegExp(`${dashboardPath}$`));
        }
      });

      await test.step('2 both clocks are paused and Refresh starts each schedule at the paused time', async () => {
        for (const who of [m, a]) {
          await who.page.clock.pauseAt(new Date(Date.now() + 1000));
          await pressRefresh(who.page);
        }
      });
      const before = { m: await lastBodyOf(m.page), a: await lastBodyOf(a.page) };

      await test.step('3 K places the flagged Order P in the browser', async () => {
        p = await placeInBrowser(page, api, k, products.flagged.id, ra);
      });
      const placed = p!;
      const afterPlacing = await workQueuesApi(mSession).read();
      const expectedPlacing = queueDelta(raisedBaseline, afterPlacing);
      expect(expectedPlacing.PLACED.count, 'the API delta: Placed +1').toBe(1);
      expect(expectedPlacing.REVIEW.count, 'the API delta: Review +1').toBe(1);

      await test.step('4 no read at 29.9 s, one at 30 s with no Refresh pressed; both follow', async () => {
        for (const who of [m, a]) {
          // Refresh (step 2) started the schedule and `pressRefresh` then ticked 100 ms, so 29.8 s more is 29.9 s since it;
          // the page's own counter sees a read that has been sent but not answered yet.
          const reads = countWorkQueuesReads(who.page);
          const sent = await workQueuesRequestCount(who.page);
          await who.page.clock.runFor(29_800);
          expect(await workQueuesRequestCount(who.page), 'no read sent at 29.9 s').toBe(sent);
          expect(countWorkQueuesReads(who.page), 'no read answered at 29.9 s').toBe(reads);
          await settledAfter(who.page, () => who.page.clock.runFor(100), { paint: true });
          expect(countWorkQueuesReads(who.page), 'one read at 30 s').toBe(reads + 1);
          const body = await lastBodyOf(who.page);
          const delta = queueDelta(before[who === m ? 'm' : 'a'], body);
          expect(delta.PLACED.count, 'Placed +1 against the baseline').toBe(1);
          expect(delta.REVIEW.count, 'Review +1 against the baseline').toBe(1);
          expect(entryOf(body, 'PLACED').count, 'the page equals the API').toBe(entryOf(afterPlacing, 'PLACED').count);
          await dashboardUi(who.page).expectShows(body);
          expect(Date.parse(body.asOf), 'Updated moved forward').toBeGreaterThan(Date.parse(before[who === m ? 'm' : 'a'].asOf));
        }
      });

      await test.step('5 M opens the Review tile onto the same Orders, approves P, goes back; Review is -1', async () => {
        const ui = dashboardUi(m.page);
        const shown = await lastBodyOf(m.page);
        // Wait for the list itself: the URL changes before its answer arrives.
        const answered = answeredWhere(m.page, isQueueRequest);
        await ui.tile('REVIEW').card.click();
        const response = await answered;
        const asked = expectQueueQuery(new URL(response.url()).search);
        expect(asked.status, 'the Review filter').toBe('REVIEW');
        const queuePage = await expectQueueResponse(response, asked);
        expect(queuePage.totalItems, 'the tile count equals the list total').toBe(entryOf(shown, 'REVIEW').count);
        await expect(m.page).toHaveURL('/staff/orders?tab=REVIEW');
        const queue = queueUi(m.page);
        await expect(queue.tab('REVIEW')).toHaveAttribute('aria-pressed', 'true');
        // The tab is pressed before its first page is shown; P is in Review, so the table has rows once it has loaded.
        await expect(queue.rows.first()).toBeVisible();
        const { row } = await queue.showRow(placed.trackingNumber, 'REVIEW');
        await row.getByRole('link', { name: placed.trackingNumber, exact: true }).click();
        await expect(reviewUi(m.page).approve).toBeVisible();
        expect((await approveInPage(m.page)).status(), 'P is approved in the browser').toBe(200);
        const reads = countWorkQueuesReads(m.page);
        await m.page.goBack();
        await m.page.goBack();
        await expect(m.page).toHaveURL(new RegExp(`${dashboardPath}$`));
        await m.page.clock.runFor(100);
        await awaitDashboardSettled(m.page, reads);
        const body = await lastBodyOf(m.page);
        expect(queueDelta(before.m, body).REVIEW.count, 'Review is back at the baseline').toBe(0);
        await ui.expectShows(body);
      });

      await test.step('6 through the API P is confirmed, readied with D1 and picked up', async () => {
        await outOrder(mSession, placed, person, { alreadyApproved: true });
      });

      await test.step('7 A reads again: totalPeople is baseline + 1 and D1\'s row shows the built figures', async () => {
        const body = (await tick(a.page, 30_000))!;
        expect(body.deliveryLoad.totalPeople, 'a read taken while P is Out').toBe(baseline.deliveryLoad.totalPeople + 1);
        const ui = dashboardUi(a.page);
        await ui.loadSummary.click();
        await expect(ui.loadSummary).toHaveText(dashboardCopy.loadSummary(body.deliveryLoad.totalPeople));
        const figures = loadOf(body, person.user.username);
        expect(figures, 'D1 ranks among the people shown').not.toBeNull();
        expect(figures).toEqual({ ready: raised.length, out: 1 });
        await expect(ui.loadRow(person.user.username).locator('td, th')).toHaveText([person.user.username, raised.length.toLocaleString('en-US'), '1']);
      });

      await test.step('8 a plain dashboard visit adds only the work-queue read and leaves no identifier behind', async () => {
        const g = await guestReviewOrder(playwright, 'plain', products, rg);
        guest = g;
        const v = await staffContext(browser, 'moderator');
        try {
          const visit = v.page;
          const ui = dashboardUi(visit);
          const recorded = recordPage(visit);
          await visit.addInitScript(() => {
            (window as unknown as { __beacons: number }).__beacons = 0;
            navigator.sendBeacon = () => {
              (window as unknown as { __beacons: number }).__beacons += 1;
              return true;
            };
          });
          const requests: { origin: string; path: string; phase: string }[] = [];
          let phase = 'staff home';
          visit.on('request', (request: Request) => {
            const url = new URL(request.url());
            if (url.protocol.startsWith('http') && request.method() !== 'OPTIONS') requests.push({ origin: url.origin, path: url.pathname, phase });
          });

          await settledGoto(visit, '/staff');
          const baselineStorage = await storedText(visit);
          const cookiesBefore = (await v.context.cookies()).map((cookie) => cookie.name).sort();

          phase = 'dashboard';
          const capture = captureWorkQueues(visit);
          await openDashboard(visit);
          await capture.settled();

          const identifiers = [placed.trackingNumber, g.trackingNumber, person.user.username, ra.recipientName, ra.mobile,
            ra.addressLine, rg.recipientName, rg.mobile, rg.addressLine, k.email, k.username];
          // D1's username is the one identifier the page may show: the Delivery load lists the people who hold Orders.
          const pageIdentifiers = identifiers.filter((identifier) => identifier !== person.user.username);

          // Hosts and paths: the site and API origins; only the work-queue route is new.
          const origins = new Set([new URL(frontendUrl).origin, new URL(apiUrl).origin]);
          for (const request of requests) expect(origins.has(request.origin), 'a request to another host').toBe(true);
          const shell = new Set(requests.filter((request) => request.phase === 'staff home' && request.origin === new URL(apiUrl).origin)
            .map((request) => request.path));
          // The shell's own session reads, whichever page is open: the account cart sync can land after the first page load.
          for (const path of ['/api/auth/csrf', '/api/auth/refresh', '/api/staff/me', '/api/user/me/cart']) shell.add(path);
          const added = requests.filter((request) => request.phase === 'dashboard' && request.origin === new URL(apiUrl).origin)
            .map((request) => request.path).filter((path) => !shell.has(path));
          expect([...new Set(added)], 'the dashboard adds only the work-queue route').toEqual([workQueuesRoute]);
          // Only API reads count: the site's own prefetch of a staff page named in the shell (`/staff/reports`) is not a report read.
          expect(requests.some((request) => request.origin === new URL(apiUrl).origin && request.path.includes('/reports')),
            'no report read').toBe(false);

          // No tracking: no beacon, no new cookie; the URL has no query; storage is unchanged.
          expect(await visit.evaluate(() => (window as unknown as { __beacons: number }).__beacons), 'no sendBeacon call').toBe(0);
          expect((await v.context.cookies()).map((cookie) => cookie.name).sort(), 'no new cookie').toEqual(cookiesBefore);
          expect(new URL(visit.url()).search).toBe('');
          const stored = await storedText(visit);
          // The 10 s test access token makes the session refresh, which rotates the refresh cookie's value: compare its name only.
          const withoutRotation = (text: string) => text.replace(/^(MW_REFRESH)=.*$/m, '$1=<rotates>');
          expect(withoutRotation(stored), 'storage is unchanged from /staff').toBe(withoutRotation(baselineStorage));
          for (const needle of [...queueNames, 'agingBoundaryHours', ...identifiers]) {
            for (const form of encodedForms(needle)) expect(stored, 'no work-queue body in storage').not.toContain(form);
          }

          // Console, answers and page text.
          await recorded.settled();
          expect(recorded.console, 'the console is clean').toEqual([]);
          expect(capture.entries.length, 'positive control: reads were captured').toBeGreaterThan(0);
          expect(capture.entries.every((entry) => entry.cacheControl.includes('no-store')), 'every answer is no-store').toBe(true);
          const text = await ui.main.evaluate((node) => {
            const clone = node.cloneNode(true) as HTMLElement;
            clone.querySelectorAll('nav').forEach((nav) => nav.remove());
            return clone.textContent ?? '';
          });
          for (const absent of [...dashboardCopy.absent, 'stock', 'Stock']) expect(text, 'no money, stock or sidebar text').not.toContain(absent);
          expect(text, 'no money figure').not.toMatch(/৳|\bBDT\b|\bTk\b|\b\d+\.\d{2}\b/);
          for (const identifier of pageIdentifiers) {
            for (const form of encodedForms(identifier)) expect(text, 'no Order or person identifier on the page').not.toContain(form);
          }
          for (const identifier of identifiers) {
            for (const form of encodedForms(identifier)) {
              for (const message of recorded.console) expect(message).not.toContain(form);
            }
          }
        } finally {
          await v.context.close();
        }
      });

      let anchor = '';
      await test.step('9 D1 fails the attempt; D1\'s raise Orders are cancelled; P becomes the oldest Failed delivery', async () => {
        const failed = await outcomeApi(person.session).failed(placed.orderId, orderVersion(placed.trackingNumber), 'Synthetic: nobody at the door');
        expect(failed.status(), 'D1 fails the attempt').toBe(200);
        await closeOutAll(mSession, raised.map((order) => ({ order })));
        raised.length = 0;
        anchor = olderThanAll('FAILED_DELIVERY', placed.trackingNumber);
      });

      const aBefore = await lastBodyOf(a.page);
      const mFigures = { updated: await dashboardUi(m.page).updated.innerText(), body: await lastBodyOf(m.page) };
      let aBody: WorkQueuesBody;
      await test.step('10 A reads: Failed delivery +1 in the column derived from the anchor; M stays as it was', async () => {
        aBody = (await tick(a.page, 30_000))!;
        const ui = dashboardUi(a.page);
        const delta = queueDelta(aBefore, aBody);
        expect(delta.FAILED_DELIVERY.count, 'Failed delivery +1').toBe(1);
        expect(sameInstant(entryOf(aBody, 'FAILED_DELIVERY').oldestSince!, anchor), 'oldestSince is P\'s anchor').toBe(true);
        const column = bucketOf(aBody.asOf, anchor, aBody.agingBoundaryHours);
        expect(delta.FAILED_DELIVERY.aging, 'only the anchor\'s column moves').toEqual([0, 1, 2].map((index) => (index === column ? 1 : 0)));
        await expect(ui.tile('FAILED_DELIVERY').oldest).toHaveText(dashboardCopy.oldest(oldestText(aBody, 'FAILED_DELIVERY')!));
        await ui.expectShows(aBody);
        await expect(dashboardUi(m.page).updated, 'M (not ticked) keeps its previous time').toHaveText(mFigures.updated);
        await dashboardUi(m.page).expectShows(mFigures.body);
      });

      await test.step('11 M reloads; its figures equal A\'s last read; nothing is restored from storage', async () => {
        const reads = countWorkQueuesReads(m.page);
        await settledGoto(m.page, dashboardPath);
        // The clock is paused and the reloaded page schedules its first read as a timer only once the session is restored,
        // which can be after the load event: tick until the read is sent.
        await expect.poll(async () => {
          await m.page.clock.runFor(100);
          return workQueuesRequestCount(m.page);
        }, 'the reloaded page sends its read').toBeGreaterThan(0);
        await awaitDashboardSettled(m.page, reads);
        const body = await lastBodyOf(m.page);
        expect(body.queues.map((entry) => [entry.count, entry.aging]), 'counts and Waiting time cells equal A\'s').toEqual(
          aBody.queues.map((entry) => [entry.count, entry.aging]));
        expect(body.deliveryLoad.totalPeople).toBe(aBody.deliveryLoad.totalPeople);
        expect(Date.parse(body.asOf), 'M shows a new Updated').toBeGreaterThan(Date.parse(mFigures.body.asOf));
        await dashboardUi(m.page).expectShows(body);
        await expect(m.page).toHaveURL(new RegExp(`${dashboardPath}$`));
        const stored = await storedText(m.page);
        for (const name of queueNames) expect(stored, 'no work-queue body is stored').not.toContain(name);
        expect(stored).not.toContain('agingBoundaryHours');
      });

      await test.step('12 A reads the disclosure again: totalPeople is back at the baseline and D1 is gone', async () => {
        const body = (await tick(a.page, 30_000))!;
        expect(body.deliveryLoad.totalPeople, 'back at the baseline').toBe(baseline.deliveryLoad.totalPeople);
        expect(loadOf(body, person.user.username), 'D1 is gone from the body').toBeNull();
        await expect(dashboardUi(a.page).loadRow(person.user.username)).toHaveCount(0);
        await dashboardUi(a.page).expectShows(body);
      });

      await test.step('13 a Customer\'s read is 403', async () => {
        await expectError(await workQueuesApi(kSession).raw(''), 403, 'ACCESS_DENIED');
      });
    } finally {
      const leftovers = [...(p ? [{ order: p, assignee: d1 ?? undefined }] : []), ...(guest ? [{ order: guest }] : []),
        ...raised.map((order) => ({ order }))];
      await closeOutAll(mSession, leftovers).catch(() => undefined);
      await m.context.close();
      await a.context.close();
      await mSession.dispose();
      await aSession.dispose();
      await kSession.dispose();
    }
  });

/* Keyboard and layout: the states come from stubbed bodies, so they assert no real total. */
const linkedQueues = queueNames.filter((queue) => queueHrefFor(queue) !== null);

/** A body that fills every queue, so every tile, the Waiting time table and the Delivery load table are present. */
function richBody(): WorkQueuesBody {
  const queues = Object.fromEntries(queueNames.map((queue, index) => [queue,
    { count: index + 2, ageSeconds: (index + 1) * 20_000 }])) as Parameters<typeof syntheticWorkQueues>[0] extends infer O
    ? O extends { queues?: infer Q } ? Q : never : never;
  return syntheticWorkQueues({
    queues, people: [{ username: 'rider.alpha', ready: 3, out: 1 }, { username: 'rider.bravo', ready: 1, out: 2 }], totalPeople: 2,
  });
}

/**
 * Tab visits every visible, enabled control in page order (links, buttons, inputs and disclosure summaries), each with the
 * amber ring. The shared `expectKeyboardOrder` does not count `summary`, which the Dashboard has (a plan ambiguity, recorded).
 */
async function expectDashboardKeyboardOrder(page: Page): Promise<void> {
  const accent = await accentColour(page);
  const selector = 'a[href], button:not([disabled]), input:not([disabled]), summary';
  const expected = await page.locator(selector).evaluateAll((elements) => elements.filter((element) => element.getClientRects().length > 0).length);
  const visited: { position: number; ring: boolean }[] = [];
  for (let press = 0; press < expected * 4 + 5 && visited.length < expected; press += 1) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(({ colour, selector: query }) => {
      const element = document.activeElement as HTMLElement | null;
      if (!element || element === document.body) return null;
      const controls = Array.from(document.querySelectorAll(query)).filter((control) => control.getClientRects().length > 0);
      const style = getComputedStyle(element);
      return {
        position: controls.indexOf(element) + 1,
        ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 && style.outlineColor === colour,
      };
    }, { colour: accent, selector });
    if (focused && visited.at(-1)?.position !== focused.position) visited.push(focused);
  }
  expect(visited).toEqual(Array.from({ length: expected }, (_, index) => ({ position: index + 1, ring: true })));
}

/** What the focused element is: a tile or Waiting time link by href, the Refresh button, or the disclosure summary. */
const focusedIdentity = (page: Page) => page.evaluate(() => {
  const element = document.activeElement as HTMLElement | null;
  if (!element) return 'none';
  if (element.tagName === 'A') return `link:${element.getAttribute('href')}`;
  if (element.tagName === 'SUMMARY') return 'summary';
  return `${element.tagName.toLowerCase()}:${(element.textContent ?? '').trim()}`;
});

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

const outlineColour = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).outlineColor);

test('E2E-48-21 every control works by keyboard, failures and the denial are announced, and routine reads never move focus',
  { tag: ['@t48', '@a11y'] }, async ({ browser, actors, api }) => {
    test.setTimeout(360_000);

    await test.step('stubbed figures on the real clock: keyboard order, names, targets and announced failures', async () => {
      const m = await staffContext(browser, 'moderator');
      const page = m.page;
      const ui = dashboardUi(page);
      try {
        const body = richBody();
        const remove = await stubWorkQueues(page, body);
        await openDashboard(page);
        await ui.expectShows(body);
        const accent = await accentColour(page);

        await test.step('Tab visits every control in page order with the amber ring', async () => {
          await settledGoto(page, dashboardPath);
          await expect(ui.tile('PLACED').value).toBeVisible();
          await expectDashboardKeyboardOrder(page);
        });

        await test.step('from Refresh the order is the nine tile links, the Waiting time links, then the summary', async () => {
          const hrefs = await ui.links.evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
          await ui.refresh.focus();
          expect(await focusedIdentity(page)).toBe(`button:${dashboardCopy.refresh}`);
          const visited: string[] = [];
          for (let press = 0; press < hrefs.length + 1; press += 1) {
            await page.keyboard.press('Tab');
            visited.push(await focusedIdentity(page));
          }
          expect(visited, 'links in visual order, then the summary').toEqual([...hrefs.map((href) => `link:${href}`), 'summary']);
          expect(hrefs.slice(0, linkedQueues.length), 'the first links are the nine tiles').toEqual(linkedQueues.map((queue) => queueHrefFor(queue)));
          await expect(ui.tile('OUT_FOR_DELIVERY').card.locator('a, button, [tabindex]'), 'Out for delivery is not focusable').toHaveCount(0);
        });

        await test.step('Enter and Space open and close the disclosure', async () => {
          await tabTo(page, ui.loadSummary);
          expect(await outlineColour(ui.loadSummary), 'amber focus ring on the summary').toBe(accent);
          await page.keyboard.press('Enter');
          await expect(ui.load).toHaveAttribute('open', '');
          await page.keyboard.press('Space');
          await expect(ui.load).not.toHaveAttribute('open', /.*/);
          await page.keyboard.press('Space');
          await expect(ui.load).toHaveAttribute('open', '');
          await page.keyboard.press('Enter');
          await expect(ui.load).not.toHaveAttribute('open', /.*/);
        });

        await test.step('names, sections, captions and header scopes', async () => {
          for (const queue of linkedQueues) {
            const card = ui.tile(queue).card;
            await expect(card, `${queue}: a link named by its label`).toHaveAccessibleName(new RegExp(dashboardCopy.tiles[queue]));
            await expect(card, `${queue}: its count`).toHaveAccessibleName(new RegExp(String(entryOf(body, queue).count)));
            const hint = oldestText(body, queue);
            if (hint !== null) await expect(card, `${queue}: its hint`).toHaveAccessibleName(new RegExp(dashboardCopy.oldest(hint)));
          }
          await expect(ui.inProgress).toBeVisible();
          await expect(ui.needsAction).toBeVisible();
          await expect(ui.waiting, 'the table has a caption').toBeVisible();
          await ui.loadSummary.click();
          await expect(ui.loadTable, 'the Delivery load table has a caption').toBeVisible();
          for (const table of [ui.waiting, ui.loadTable]) {
            expect(await table.locator('caption').count(), 'a caption').toBe(1);
            const scopes = await table.locator('th').evaluateAll((cells) => cells.map((cell) => cell.getAttribute('scope')));
            expect(scopes.length).toBeGreaterThan(0);
            expect(scopes.every((scope) => scope === 'col' || scope === 'row'), 'every th has a scope').toBe(true);
          }
          await expect(ui.waitingHeaders).toHaveText(['Queue', ...bucketLabels(body.agingBoundaryHours)]);
          const alerts = ui.main.locator('.kpi.is-alert');
          expect(await alerts.count(), 'Review, Failed delivery and Failed messages are alert tiles').toBe(3);
          for (const text of await alerts.allInnerTexts()) {
            expect(text.replace(/\d|,/g, '').trim().length, 'the meaning is in text, not colour').toBeGreaterThan(0);
          }
          await ui.loadSummary.click();
        });

        await test.step('targets are 44 px and the focus ring is amber on tiles, links and the summary', async () => {
          await expectTargets([ui.refresh, ...linkedQueues.map((queue) => ui.tile(queue).card), ui.loadSummary]);
          for (const target of [ui.tile('PLACED').card, ui.loadSummary]) {
            await target.focus();
            await page.keyboard.press('Shift+Tab');
            await page.keyboard.press('Tab');
            expect(await outlineColour(target), 'amber focus ring').toBe(accent);
          }
          const waitingLink = ui.waiting.getByRole('link').first();
          await waitingLink.focus();
          await page.keyboard.press('Shift+Tab');
          await page.keyboard.press('Tab');
          expect(await outlineColour(waitingLink), 'amber focus ring on a Waiting time link').toBe(accent);
        });

        await test.step('"Updated" is not a live region; no live region exists before a failure', async () => {
          expect(await ui.updated.evaluate((element) => element.closest('[aria-live], [role="status"], [role="alert"]') === null),
            'Updated is outside every live region').toBe(true);
          await expect(ui.main.locator('[aria-live], [role="status"], [role="alert"]')).toHaveCount(0);
        });

        await remove();

        await test.step('a failed refresh is a polite status, a denied read an alert', async () => {
          const stop = await failWorkQueuesReads(page, 500, 1);
          await settledAfter(page, () => ui.refresh.click());
          await expect(ui.refreshAlert).toBeVisible();
          expect(await ui.refreshAlert.getAttribute('role'), 'a polite status').toBe('status');
          await expect(ui.alert, 'not a danger alert').toHaveCount(0);
          await expectTargets([ui.retry]);
          await stop();
          const denied = await failWorkQueuesReads(page, 403);
          await settledAfter(page, () => ui.retry.click());
          await expect(ui.alert).toContainText(dashboardCopy.denied);
          await denied();
        });

        await test.step('a failed first load is an alert that takes focus, with a 44 px Retry', async () => {
          const stop = await failWorkQueuesReads(page, 503);
          await page.goto(dashboardPath);
          await expect(ui.alert).toContainText(dashboardCopy.loadFailed);
          await expect(ui.alert, 'focus moves to the alert').toBeFocused();
          await expectTargets([ui.retry]);
          await stop();
        });
      } finally {
        await m.context.close();
      }
    });

    await test.step('the fake clock and a real Order: routine reads announce nothing and never move focus', async () => {
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dashboard focus');
      const k = await registerThroughApi(api);
      const live = await staffContext(browser, 'moderator');
      const liveSession = await ApiSession.signIn(live.user);
      const page = live.page;
      const ui = dashboardUi(page);
      const extra: FixtureOrder[] = [];
      try {
        await openClocked(page);
        const first = (await pressRefresh(page))!;
        await ui.loadSummary.click();
        await expect(ui.load).toHaveAttribute('open', '');

        const liveTexts = () => page.locator('[aria-live], [role="status"], [role="alert"]').allInnerTexts();
        await page.evaluate(() => {
          const log: string[] = [];
          (window as unknown as { __announced: string[] }).__announced = log;
          new MutationObserver((records) => {
            for (const record of records) {
              const target = record.target instanceof Element ? record.target : record.target.parentElement;
              if (!target?.closest('[aria-live], [role="status"], [role="alert"]')) continue;
              const added = [...record.addedNodes].map((node) => node.textContent ?? '').join('');
              if (added.trim() !== '' || record.type === 'characterData') log.push(added);
            }
          }).observe(document.body, { subtree: true, childList: true, characterData: true });
        });
        const snapshot0 = await liveTexts();

        extra.push(await plainOrder(api, k, products));
        const parked: [string, () => Locator][] = [
          ['a tile', () => ui.tile('PLACED').card], ['Refresh', () => ui.refresh], ['the open summary', () => ui.loadSummary]];
        let figuresBefore = await ui.tile('PLACED').value.innerText();
        for (const [index, [what, locate]] of parked.entries()) {
          await locate().focus();
          await locate().evaluate((element, mark) => { (element as unknown as { __probe: number }).__probe = mark; }, index + 1);
          const body = (await tick(page, 30_000))!;
          expect(await locate().evaluate((element) => document.activeElement === element), `focus stays on ${what}`).toBe(true);
          expect(await page.evaluate(() => (document.activeElement as unknown as { __probe?: number }).__probe), `${what} is the same element`).toBe(index + 1);
          expect(await liveTexts(), `${what}: the live regions hold what they held`).toEqual(snapshot0);
          if (index === 0) {
            expect(await ui.tile('PLACED').value.innerText(), 'the figure changed, so the read was not a no-op').not.toBe(figuresBefore);
            expect(entryOf(body, 'PLACED').count).toBe(entryOf(first, 'PLACED').count + 1);
          }
          figuresBefore = await ui.tile('PLACED').value.innerText();
        }
        expect(await page.evaluate(() => (window as unknown as { __announced: string[] }).__announced), 'nothing was announced').toEqual([]);

        await test.step('Refresh is disabled and busy while it reads, then enabled and focused again', async () => {
          const release = await holdNext(page, isWorkQueuesRead);
          const since = countWorkQueuesReads(page);
          await ui.refresh.focus();
          await page.keyboard.press('Enter');
          await expect(ui.refresh).toBeDisabled();
          await expect(ui.refresh).toHaveAttribute('aria-busy', 'true');
          release();
          await awaitDashboardSettled(page, since);
          await page.clock.runFor(100);
          await expect(ui.refresh).toBeEnabled();
          await expect(ui.refresh, 'focus is not lost').toBeFocused();
          expect((await lastBodyOf(page)).queues.length).toBe(queueNames.length);
        });
      } finally {
        await closeOutAll(liveSession, extra.map((order) => ({ order }))).catch(() => undefined);
        await live.context.close();
        await liveSession.dispose();
      }
    });
  });

/** The links of the staff home as boxes, measured in the browser. */
async function staffHomeBoxes(page: Page) {
  // The home shows "checking" until `GET /api/staff/me` answers, so the links come after the page load.
  await expect(page.getByRole('navigation', { name: 'Staff pages' })).toBeVisible();
  const links = page.getByRole('navigation', { name: 'Staff pages' }).getByRole('link');
  const count = await links.count();
  const boxes: { x: number; y: number; width: number; height: number }[] = [];
  for (let index = 0; index < count; index += 1) boxes.push((await links.nth(index).boundingBox())!);
  const container = (await page.getByRole('navigation', { name: 'Staff pages' }).boundingBox())!;
  return { boxes, container };
}

test('E2E-48-22 the dashboard fits at 375, 768 and 1280 px and at 200 % text, also with the largest figures',
  { tag: ['@t48', '@compat'] }, async ({ browser }) => {
    test.setTimeout(360_000);
    const m = await staffContext(browser, 'moderator');
    const page = m.page;
    const ui = dashboardUi(page);
    const states: [string, WorkQueuesBody][] = [
      ['normal figures', richBody()],
      ['6-digit counts', syntheticWorkQueues({
        queues: Object.fromEntries(queueNames.map((queue) => [queue, { count: 123_456, ageSeconds: 3_600 }])),
        people: [{ username: 'rider.alpha', ready: 123_456, out: 123_456 }], totalPeople: 1 })],
      ['Oldest 400 d 0 h', syntheticWorkQueues({ queues: { PLACED: { count: 1, ageSeconds: 400 * 86_400 } } })],
      ['a 50-character username', syntheticWorkQueues({ people: [{ username: 'u'.repeat(50), ready: 2, out: 1 }], totalPeople: 1 })],
      ['the empty store', syntheticWorkQueues()],
    ];
    /** Every counted figure lies inside the viewport's width. */
    const expectFiguresReadable = async (what: string) => {
      const width = page.viewportSize()!.width;
      for (const queue of queueNames) {
        const value = ui.tile(queue).value;
        await expect(value).toBeVisible();
        const box = (await value.boundingBox())!;
        expect(box.x >= 0 && box.x + box.width <= width + 1, `${what}: a count is within the viewport`).toBe(true);
      }
    };
    try {
      for (const width of [375, 768]) {
        await page.setViewportSize({ width, height: 900 });
        for (const [what, body] of states) {
          await test.step(`${width} px: ${what}`, async () => {
            const remove = await stubWorkQueues(page, body);
            await openDashboard(page);
            if (await ui.loadSummary.count() > 0) await ui.loadSummary.click();
            await expectNoOverflow(page, what);
            await expectFiguresReadable(what);
            await remove();
          });
        }
        await test.step(`${width} px: the warn and the danger alert`, async () => {
          const remove = await stubWorkQueues(page, richBody());
          await openDashboard(page);
          await remove();
          const stop = await failWorkQueuesReads(page, 500, 1);
          await settledAfter(page, () => ui.refresh.click());
          await expect(ui.refreshAlert).toBeVisible();
          await expectNoOverflow(page, 'the refresh-failure alert');
          await stop();
          const fail = await failWorkQueuesReads(page, 503);
          await page.goto(dashboardPath);
          await expect(ui.alert).toBeVisible();
          await expectNoOverflow(page, 'the first-load failure');
          await fail();
        });
      }

      await test.step('1280 px: the tiles are two rows of five', async () => {
        await page.setViewportSize({ width: 1280, height: 900 });
        const remove = await stubWorkQueues(page, richBody());
        await openDashboard(page);
        const tops: number[] = [];
        for (const queue of queueNames) tops.push(Math.round((await ui.tile(queue).card.boundingBox())!.y));
        const rows = [...new Set(tops)];
        expect(rows.length, 'two rows').toBe(2);
        for (const row of rows) expect(tops.filter((top) => top === row).length, 'five tiles in a row').toBe(5);
        await expectNoOverflow(page, 'the wide layout');
        await remove();
      });

      await test.step('text zoom 200 % (emulated by a 200 % root font size) keeps every count, age and header readable', async () => {
        const body = syntheticWorkQueues({
          queues: Object.fromEntries(queueNames.map((queue) => [queue, { count: 123_456, ageSeconds: 400 * 86_400 }])),
          people: [{ username: 'u'.repeat(50), ready: 123_456, out: 123_456 }], totalPeople: 1 });
        const remove = await stubWorkQueues(page, body);
        for (const width of [375, 1280]) {
          await page.setViewportSize({ width, height: 900 });
          await openDashboard(page);
          await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
          await ui.loadSummary.click();
          await expectNoOverflow(page, `200 % text at ${width} px`);
          await expectFiguresReadable(`200 % text at ${width} px`);
          for (const queue of ['PLACED', 'REFUNDS'] as const) await expect(ui.tile(queue).oldest).toBeVisible();
          await expect(ui.waitingHeaders.first()).toBeVisible();
          await expect(ui.waitingHeaders).toHaveCount(4);
        }
        await remove();
      });

      await test.step('the staff home links are start-aligned with equal gaps at 375 and 1280 px', async () => {
        for (const width of [375, 1280]) {
          await page.setViewportSize({ width, height: 900 });
          await settledGoto(page, '/staff');
          const { boxes, container } = await staffHomeBoxes(page);
          expect(boxes.length, 'the staff home has links').toBeGreaterThan(1);
          const left = Math.min(...boxes.map((box) => box.x));
          const rows = [...new Set(boxes.map((box) => Math.round(box.y)))].sort((a, b) => a - b);
          for (const row of rows) {
            const inRow = boxes.filter((box) => Math.round(box.y) === row).sort((a, b) => a.x - b.x);
            expect(Math.abs(inRow[0].x - left), `${width} px: each row starts at the left edge`).toBeLessThanOrEqual(1);
          }
          expect(left - container.x, `${width} px: start-aligned in its container`).toBeLessThanOrEqual(24);
          const gaps: number[] = [];
          for (const row of rows) {
            const inRow = boxes.filter((box) => Math.round(box.y) === row).sort((a, b) => a.x - b.x);
            for (let index = 1; index < inRow.length; index += 1) gaps.push(inRow[index].x - (inRow[index - 1].x + inRow[index - 1].width));
          }
          if (gaps.length > 1) expect(Math.max(...gaps) - Math.min(...gaps), `${width} px: equal horizontal gaps`).toBeLessThanOrEqual(1.5);
          const rowTops = rows.map((row) => Math.min(...boxes.filter((box) => Math.round(box.y) === row).map((box) => box.y)));
          const rowBottoms = rows.map((row) => Math.max(...boxes.filter((box) => Math.round(box.y) === row).map((box) => box.y + box.height)));
          const vertical = rowTops.slice(1).map((top, index) => top - rowBottoms[index]);
          if (vertical.length > 1) expect(Math.max(...vertical) - Math.min(...vertical), `${width} px: equal row gaps`).toBeLessThanOrEqual(1.5);
        }
      });
    } finally {
      await m.context.close();
    }
  });
