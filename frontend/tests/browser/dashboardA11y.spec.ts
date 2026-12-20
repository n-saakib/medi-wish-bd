import type { Locator, Page } from '@playwright/test';
import { accentColour } from './profileSupport';
import { holdNext } from './accountRecoverySupport';
import { ApiSession } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, test } from './cartSupport';
import {
  awaitDashboardSettled, bucketLabels, closeOutAll, countWorkQueuesReads, dashboardCopy, dashboardPath, dashboardUi, entryOf,
  failWorkQueuesReads, isWorkQueuesRead, lastBodyOf, oldestText, openClocked, openDashboard, pressRefresh, queueHrefFor, queueNames,
  settledAfter, stubWorkQueues, syntheticWorkQueues, tick, type WorkQueuesBody,
} from './dashboardSupport';
import { settledGoto } from './dispatchSupport';
import { plainOrder, seedReviewProducts, type FixtureOrder } from './manualReviewSupport';
import { registerThroughApi } from './support';

/**
 * Ticket 48 T7 accessibility and layout (E2E-48-21, 22): keyboard order and operation of Refresh, the tile links, the Waiting
 * time links and the Delivery load disclosure; names, labelled sections and table headers; polite and assertive announcements;
 * routine refreshes that announce nothing and never move focus; 44 px targets and the amber focus ring; no horizontal overflow
 * at 375 and 768 px in every state, two rows of five tiles at 1280 px, readable figures at 200 % text, and an evenly spaced staff
 * home. States the shared schema cannot produce on demand (six-digit counts, a 400-day age, a 50-character username, the empty
 * store) are `stubWorkQueues` bodies that pass `expectWorkQueues`. No test writes a Tracking Number or username to a title.
 *
 * Written test-first on 2026-12-19. Before the feature each test fails at its first positive control: the Dashboard page does
 * not exist.
 */
const t7 = (...extra: string[]) => ({ tag: ['@t48', '@t48-T7', ...extra] });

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

test.describe('E2E-48-21 keyboard, labels and announcements', () => {
  test('E2E-48-21 every control works by keyboard in visual order; names, sections and tables are labelled; the denial and failures are announced',
    t7('@a11y'), async ({ browser }) => {
      test.setTimeout(360_000);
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

  test('E2E-48-21 routine refreshes announce nothing and never move focus; Refresh is disabled while it reads and refocused after',
    t7('@a11y'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Dashboard focus');
      const k = await registerThroughApi(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const page = m.page;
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
        await closeOutAll(mSession, extra.map((order) => ({ order }))).catch(() => undefined);
        await m.context.close();
        await mSession.dispose();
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

test.describe('E2E-48-22 narrow and wide layouts', () => {
  test('E2E-48-22 no overflow at 375 and 768 px in every state; two rows of five tiles at 1280 px; readable at 200 % text; an even staff home',
    t7('@compat'), async ({ browser }) => {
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
});
