import type { Locator, Page } from '@playwright/test';
import { holdNext } from './accountRecoverySupport';
import { expect, staffContext, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, test } from './cartSupport';
import { settledGoto } from './dispatchSupport';
import { dateOffset } from './discountSupport';
import { accentColour, expectKeyboardOrder } from './profileSupport';
import { dhakaDay } from './refundSupport';
import {
  answeredPreset, captureExports, displayFigures, downloadReport, failExports, failReads, isReportExport, isReportRead, loosely, noDownload,
  openReports, reportCopy, reportRoutes, reportUi, stubReports, syntheticReportBody, tileTexts, type ReportCsvRow,
  type ReportFigures,
} from './reportsSupport';

/**
 * Ticket 50 T7 accessibility and layout (E2E-50-21, 22): keyboard order and operation of the presets, the Custom form and
 * Refresh; labelled date inputs and totals region; announcements (`role="status"` while loading and after a failed refresh,
 * `role="alert"` for a failed first load and a denied read) and focus movement; 44 px targets and the amber focus ring; no
 * horizontal overflow at 375 and 768 px in every state, five tiles in one row at 1280 px and readable figures at 200 % text.
 * Figures that the shared schema cannot produce on demand (zero, negative, 11 digits) are stubbed bodies that echo the
 * request (Impl C7). No test reads money or customer data into a title or message.
 *
 * Ticket 51 adds E2E-51-21 below: the same checks for **Download CSV** (disabled before totals, its place in the tab order,
 * Enter and Space, the accessible name, busy and failure announcements, focus, 44 px and the amber ring, no overflow at 375,
 * 768 and 1280 px, and the page-head row of Refresh and the button at 1280 px).
 *
 * Written test-first on 2026-12-16. Before the feature each test fails at its first positive control: the Reports page
 * does not exist.
 */
const t7 = (...extra: string[]) => ({ tag: ['@t50', '@t50-T7', ...extra] });
const t51 = (...extra: string[]) => ({ tag: ['@t51', '@t51-T7', ...extra] });

const zero: ReportFigures = {
  ordersPlaced: 0, originalOrderValue: '0.00', collected: '0.00', refunded: '0.00', netCollections: '0.00',
};
const negative: Partial<ReportFigures> = { refunded: '1040.00' };
const huge = '99999999999.00';
const elevenDigits: Partial<ReportFigures> = { ordersPlaced: 1234567, originalOrderValue: huge, collected: huge };

const outlineColour = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).outlineColor);

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

test.describe('E2E-50-21 keyboard, labels and announcements', () => {
  test('E2E-50-21 every control works by keyboard in visual order, states are announced and focus is never lost',
    t7('@a11y'), async ({ browser }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const m = await staffContext(browser, 'moderator');
      const page = m.page;
      const ui = reportUi(page);
      try {
        await openReports(page);
        const accent = await accentColour(page);
        const presets = [ui.preset('TODAY'), ui.preset('LAST_7_DAYS'), ui.preset('LAST_30_DAYS'), ui.preset('custom')];

        await test.step('Tab reaches every control in page order with the amber ring; targets are 44 px; the totals are labelled', async () => {
          await expectKeyboardOrder(page);
          await expectTargets([...presets, ui.refresh]);
          await expect(ui.totals).toBeVisible();
          for (const [name, tile] of Object.entries(ui.tiles)) {
            await expect(tile.card, 'a tile reads its label with its value').toContainText(
              reportCopy.tiles[name as keyof typeof reportCopy.tiles]);
            await expect(tile.value).toHaveText(/\d/);
          }
        });

        await test.step('Enter and Space operate the presets and aria-pressed follows', async () => {
          await openReports(page);
          await tabTo(page, ui.preset('TODAY'));
          expect(await outlineColour(ui.preset('TODAY')), 'amber focus ring').toBe(accent);
          await answeredPreset(page, () => page.keyboard.press('Enter'));
          await expect(ui.preset('TODAY')).toHaveAttribute('aria-pressed', 'true');
          await expect(ui.preset('LAST_30_DAYS')).toHaveAttribute('aria-pressed', 'false');
          await tabTo(page, ui.preset('LAST_7_DAYS'), 8);
          await answeredPreset(page, () => page.keyboard.press('Space'));
          await expect(ui.preset('LAST_7_DAYS')).toHaveAttribute('aria-pressed', 'true');
          await expect(ui.preset('TODAY')).toHaveAttribute('aria-pressed', 'false');
        });

        await test.step('under Custom, From, To and Show are labelled and reached in order; an invalid Show moves focus to the error field', async () => {
          await tabTo(page, ui.preset('custom'), 8);
          await page.keyboard.press('Enter');
          await expect(ui.from).toHaveAccessibleName(reportCopy.from);
          await expect(ui.to).toHaveAccessibleName(reportCopy.to);
          await tabTo(page, ui.from, 8);
          await tabTo(page, ui.to, 8);
          await tabTo(page, ui.show, 8);
          await expectTargets([ui.from, ui.to, ui.show]);
          await ui.from.fill(dateOffset(today.today, -1));
          await ui.to.fill(dateOffset(today.today, -3));
          await tabTo(page, ui.show, 8);
          await page.keyboard.press('Enter');
          await expect(ui.problem(reportCopy.problems.order)).toBeVisible();
          const id = await ui.problem(reportCopy.problems.order).getAttribute('id');
          await expect(page.locator(':focus'), 'focus moves to a field with the error')
            .toHaveAttribute('aria-describedby', new RegExp(`(^|\\s)${id}(\\s|$)`));
          await expect(page.locator(':focus')).toHaveAttribute('type', 'date');
        });

        await test.step('loading is announced politely; Refresh is disabled while it runs and gets focus back', async () => {
          await openReports(page);
          let release = await holdNext(page, isReportRead);
          await tabTo(page, ui.preset('TODAY'));
          await page.keyboard.press('Enter');
          await expect(ui.loading, 'the loading line is a polite status').toBeVisible();
          release();
          await expect(ui.tiles.orders.value).toBeVisible();
          release = await holdNext(page, isReportRead);
          await tabTo(page, ui.refresh);
          await page.keyboard.press('Enter');
          await expect(ui.refresh).toBeDisabled();
          await expect(ui.refresh).toHaveAttribute('aria-busy', 'true');
          release();
          await expect(ui.refresh).toBeEnabled();
          await expect(ui.refresh, 'focus is not lost').toBeFocused();
        });

        await test.step('a failed refresh is a polite status; a denied read is an alert', async () => {
          await failReads(page, 500);
          await ui.refresh.click();
          await expect(ui.refreshAlert).toContainText(loosely('Couldn\'t refresh.'));
          await expect(ui.alert, 'not a danger alert').toHaveCount(0);
          await expectTargets([ui.retry]);
          await failReads(page, 403);
          await ui.retry.click();
          await expect(ui.alert).toContainText(loosely(reportCopy.denied));
        });

        await test.step('a failed first load is an alert that takes focus, with a 44 px Retry', async () => {
          await failReads(page, 503);
          await settledGoto(page, reportRoutes.page);
          await expect(ui.alert).toContainText(loosely(reportCopy.loadFailed));
          await expect(ui.alert, 'focus moves to the alert').toBeFocused();
          await expectTargets([ui.retry]);
        });

        await test.step('zero and negative values are readable as text, the negative net with its explanation', async () => {
          let stop = await stubReports(page, (search) => syntheticReportBody(search, today.today));
          await openReports(page);
          await ui.expectShows(zero);
          await stop();
          stop = await stubReports(page, (search) => syntheticReportBody(search, today.today, negative));
          await openReports(page);
          await expect(ui.tiles.net.value, 'the minus is text').toHaveText(
            displayFigures({ ...zero, netCollections: '-1040.00' }).net);
          await expect(ui.tiles.net.hint).toHaveText(reportCopy.negativeHint);
          await stop();
        });
      } finally {
        await m.context.close();
        today.assertSameDay();
      }
    });
});

test.describe('E2E-50-22 narrow and wide layouts', () => {
  test('E2E-50-22 no overflow at 375 and 768 px in every state; five tiles in one row at 1280 px; readable at 200 % text',
    t7('@compat'), async ({ browser }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const m = await staffContext(browser, 'moderator');
      const page = m.page;
      const ui = reportUi(page);
      const values = () => Object.values(ui.tiles).map((tile) => tile.value);
      /** Every figure lies inside the viewport's width. */
      const expectFiguresReadable = async (what: string) => {
        const width = page.viewportSize()!.width;
        for (const value of values()) {
          await expect(value).toBeVisible();
          const box = (await value.boundingBox())!;
          expect(box.x >= 0 && box.x + box.width <= width + 1, `${what}: a figure is within the viewport`).toBe(true);
        }
      };
      try {
        for (const width of [375, 768]) {
          await page.setViewportSize({ width, height: 900 });
          await test.step(`${width} px: figures, custom-range errors and a failure alert`, async () => {
            await openReports(page);
            await expectNoOverflow(page, 'the figures');
            await expectFiguresReadable('the figures');
            await ui.preset('custom').click();
            await ui.from.fill(dateOffset(today.today, -1));
            await ui.to.fill(dateOffset(today.today, -3));
            await ui.show.click();
            await expect(ui.problem(reportCopy.problems.order)).toBeVisible();
            await expectNoOverflow(page, 'the form with an error');
            await failReads(page, 500);
            await ui.refresh.click();
            await expect(ui.refreshAlert).toBeVisible();
            await expectNoOverflow(page, 'the refresh-failure alert');
            await failReads(page, 503);
            await settledGoto(page, reportRoutes.page);
            await expect(ui.alert).toBeVisible();
            await expectNoOverflow(page, 'the first-load failure');
          });
          await test.step(`${width} px: an 11-digit amount and a negative net (stubbed bodies)`, async () => {
            for (const [what, figures] of [['an 11-digit amount', elevenDigits], ['a negative net', { refunded: huge }]] as const) {
              const stop = await stubReports(page, (search) => syntheticReportBody(search, today.today, figures));
              await openReports(page);
              await expectNoOverflow(page, what);
              await expectFiguresReadable(what);
              await stop();
            }
          });
        }

        await test.step('1280 px: the five tiles are in one row', async () => {
          await page.setViewportSize({ width: 1280, height: 900 });
          await openReports(page);
          const tops: number[] = [];
          for (const tile of Object.values(ui.tiles)) tops.push(Math.round((await tile.card.boundingBox())!.y));
          expect(new Set(tops).size, 'one row of tiles').toBe(1);
          await expectNoOverflow(page, 'the wide layout');
        });

        await test.step('text zoom 200 % (emulated by a 200 % root font size) keeps every figure readable', async () => {
          const stop = await stubReports(page, (search) => syntheticReportBody(search, today.today, elevenDigits));
          for (const width of [375, 1280]) {
            await page.setViewportSize({ width, height: 900 });
            await openReports(page);
            await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
            await expectNoOverflow(page, `200 % text at ${width} px`);
            await expectFiguresReadable(`200 % text at ${width} px`);
          }
          await stop();
        });
      } finally {
        await m.context.close();
        today.assertSameDay();
      }
    });
});

/** The figures a parsed export holds, in the form `displayFigures` formats. */
const rowFigures = (row: ReportCsvRow): ReportFigures => ({
  ordersPlaced: Number(row.ordersPlaced), originalOrderValue: row.originalOrderValue, collected: row.collected,
  refunded: row.refunded, netCollections: row.netCollections,
});

test.describe('E2E-51-21 Download CSV by keyboard, labels, announcements and layout', () => {
  test('E2E-51-21 the button is disabled before totals, in tab order, operable by Enter and Space, announced, 44 px and never overflows',
    t51('@a11y'), async ({ browser }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const m = await staffContext(browser, 'moderator');
      const page = m.page;
      const ui = reportUi(page);
      /** Asserts a download equals the tiles on screen: the same figures in the display forms. */
      const expectTiles = async (row: ReportCsvRow) => expect(await tileTexts(page), 'the file and the tiles agree')
        .toEqual(displayFigures(rowFigures(row)));
      try {
        await test.step('before totals are shown the button is disabled; once they are it is enabled', async () => {
          const stop = await failReads(page, 503);
          await settledGoto(page, reportRoutes.page);
          await expect(ui.alert).toContainText(loosely(reportCopy.loadFailed));
          await expect(ui.download, 'no totals, no download').toBeDisabled();
          await stop();
          await answeredPreset(page, () => ui.retry.click());
          await expect(ui.download).toBeEnabled();
        });

        await openReports(page);
        const accent = await accentColour(page);

        await test.step('the name is Download CSV with a decorative icon; the target is 44 px; the ring is amber', async () => {
          await expect(ui.download).toHaveAccessibleName(reportCopy.download);
          const decorative = await ui.download.evaluate((button) => [...button.querySelectorAll('svg, img')]
            .every((icon) => icon.getAttribute('aria-hidden') === 'true' || icon.getAttribute('alt') === ''));
          expect(decorative, 'an icon in the button is hidden from assistive technology').toBe(true);
          await expectTargets([ui.download, ui.refresh]);
          await tabTo(page, ui.download, 8);
          expect(await outlineColour(ui.download), 'amber focus ring').toBe(accent);
        });

        await test.step('Tab from Refresh reaches Download CSV, and one more Tab the first preset; the page walk stays in order', async () => {
          // The walk assumes a freshly loaded page: the focus ring step left focus on Download CSV, so load the page again.
          await openReports(page);
          await expectKeyboardOrder(page);
          await ui.refresh.focus();
          await page.keyboard.press('Tab');
          await expect(ui.download, 'Download CSV follows Refresh').toBeFocused();
          await page.keyboard.press('Tab');
          await expect(ui.preset('TODAY'), 'the first preset follows').toBeFocused();
        });

        await test.step('Enter and Space each download one file equal to the tiles, and focus returns to the button', async () => {
          for (const key of ['Enter', 'Space']) {
            await ui.download.focus();
            const file = await downloadReport(page, () => page.keyboard.press(key));
            expect(file.fileName).toMatch(/^medi-wish-report-\d{8}-\d{8}\.csv$/);
            await expectTiles(file.row);
            await expect(ui.download, `focus is back on the button after ${key}`).toBeFocused();
          }
        });

        await test.step('while a download runs the button is disabled and busy', async () => {
          const release = await holdNext(page, isReportExport);
          await ui.download.focus();
          const downloading = page.waitForEvent('download');
          await page.keyboard.press('Enter');
          await expect(ui.download).toBeDisabled();
          await expect(ui.download).toHaveAttribute('aria-busy', 'true');
          release();
          await downloading;
          await expect(ui.download).toBeEnabled();
          await expect(ui.download).not.toHaveAttribute('aria-busy', 'true');
        });

        await test.step('a failed download is a danger alert that takes focus', async () => {
          const exports = captureExports(page);
          const stop = await failExports(page, 500);
          await noDownload(page, () => ui.download.click(), () => expect(ui.downloadAlert).toBeVisible());
          expect(exports.last()?.status, 'the export GET was answered 500').toBe(500);
          await expect(ui.downloadAlert).toHaveAttribute('role', 'alert');
          await expect(ui.downloadAlert, 'focus moves to the alert').toBeFocused();
          await stop();
        });

        for (const width of [375, 768]) {
          await test.step(`${width} px: the button, Refresh and the failure alert do not overflow`, async () => {
            await page.setViewportSize({ width, height: 900 });
            await openReports(page);
            await expectNoOverflow(page, `the button and Refresh at ${width} px`);
            await expect(ui.download).toBeVisible();
            const stop = await failExports(page, 500);
            await ui.download.click();
            await expect(ui.downloadAlert).toBeVisible();
            await expectNoOverflow(page, `the failure alert at ${width} px`);
            await stop();
          });
        }

        await test.step('1280 px: Refresh and Download CSV share the page-head row, the button on the right', async () => {
          await page.setViewportSize({ width: 1280, height: 900 });
          await openReports(page);
          const refresh = await ui.refresh.boundingBox();
          const download = await ui.download.boundingBox();
          if (!refresh || !download) throw new Error('Refresh and Download CSV must both be laid out at 1280 px');
          const centre = (box: { y: number; height: number }) => box.y + box.height / 2;
          expect(Math.abs(centre(refresh) - centre(download)), 'the two buttons are on one row').toBeLessThanOrEqual(4);
          expect(download.x, 'Download CSV is right of Refresh').toBeGreaterThan(refresh.x);
          await expectNoOverflow(page, 'the page-head row at 1280 px');
        });
      } finally {
        await m.context.close();
        today.assertSameDay();
      }
    });
});
