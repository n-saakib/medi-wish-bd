import { readFileSync } from 'node:fs';
import type { BrowserContext, Page } from '@playwright/test';
import { holdNext, recordPage } from './accountRecoverySupport';
import { ApiSession, apiStaff, apiSuperAdmin, changeRole, findUser, readUserRoles } from './apiSession';
import { expect, productList, staffContext } from './catalogSupport';
import { createF3, exportCopy, exportDialog, exportFileName, HEADERS, parseXlsx, downloadFrom } from './catalogExportSupport';
import { accountCartApi, loadWithAccountCart, signInWithCart, test } from './cartSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placementResponseWhere, ready,
  syntheticRecipient,
} from './checkoutSupport';
import {
  collectionApi, collectionUi, moneyTimes, openCollectionDetail, recordBody, voidBody, type CollectedOrder,
} from './codCollectionSupport';
import { deliveredOrder } from './deliveryOutcomeSupport';
import { deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { formatMobile, guestOrdersLink, guestOrdersUi, placeGuestOrder, seedGuestOrdersProduct } from './guestOrdersSupport';
import { plainOrder, type FixtureOrder } from './manualReviewSupport';
import { syntheticMobile } from './profileSupport';
import {
  accountSender, approvedRefund, dhakaDay, recordOrderTotal, recordRefundUi, seedRecordProducts,
  refundedPaymentExpectation, syntheticRefundReference,
} from './refundSupport';
import {
  captureExports, captureReports, choosePreset, countReportExports, countReportReads, dhakaInstant, displayFigures,
  downloadReport, exportApi, expectNoneOf, expectReportCsv, failExports, figuresOf, isReportExport, lastFullWeek, openReports,
  parseReportCsv, presetDates, reloadReports, reportApi, reportDelta, reportExportFileName, reportRequestCount, reportRoutes,
  reportUi, expectedDelta, installReportRequestCounter, loosely, moveDeliveredTo, noDownload, readOnlyExclusions, reportCopy, shiftOrderTo,
  showRange,
  tileTexts, textOf, type ReportBody, type ReportCsvRow, type ReportDownload,
} from './reportsSupport';
import { orderVersion, storedOrderOf } from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { frontendUrl, removeRole, tableFingerprints } from './testApi';

/**
 * Ticket 51 T5 and T6 browser specs (E2E-51-01, 03, 05, 10, 11, 12 and 14): a staff User downloads the report CSV of the
 * range the page shows with **Download CSV**, in Chrome and Edge against the real jar, PostgreSQL and the built Next
 * server. Every file is captured through the browser's own download (`downloadReport`), parsed strictly (BOM, CRLF, the
 * header, exactly one data row) and compared figure by figure with the API summary of the same range and with what the
 * tiles show, never only by name. One schema is shared by every run, so a case asserts DELTAS of the API figures and the
 * time rule of the e2e plan section 2 (`generatedAt` inside the request window, `dataAsOf` not after it and not before the
 * last change, both with 1 s skew). Access tokens live 10 s and `authenticatedFetch` refreshes and resends once, so a click
 * is ONE logical export (`countReportExports`, a status other than `401`), at most two physical requests and exactly one
 * download. A download outcome is asserted only through `reportUi.downloadAlert`: `reportUi.alert` and `awaitReportSettled`
 * treat any `role="alert"` as the read's own. No Tracking Number, id, password, recipient, amount or reference is written
 * to a title or message.
 *
 * Written test-first on 2026-12-16. Before the feature each test fails at its first positive control: **Download CSV** and
 * the export route do not exist.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t51', '@t51-T5', ...extra] });
const t6 = (...extra: string[]) => ({ tag: ['@t51', '@t51-T6', ...extra] });

const P = recordOrderTotal;

type Range = { from: string; to: string };
const day = (date: string): Range => ({ from: date, to: date });
const keyOf = (range: Range) => `${range.from}..${range.to}`;

/** The API read of every range, keyed by `from..to`. */
async function readRanges(reader: ReturnType<typeof reportApi>, ranges: Range[]): Promise<Map<string, ReportBody>> {
  const bodies = new Map<string, ReportBody>();
  for (const range of ranges) bodies.set(keyOf(range), await reader.read(range));
  return bodies;
}

/** One download of the page: the file plus the window (epoch ms) the click and the answer lie in. */
type Downloaded = { fileName: string; row: ReportCsvRow; window: { from: number; to: number } };

async function press(page: Page): Promise<Downloaded> {
  const from = Date.now();
  const saved = await downloadReport(page, () => reportUi(page).download.click());
  return { ...saved, window: { from, to: Date.now() } };
}

/** The cells of a row that are figures and the range, without the two times that differ between downloads. */
const measures = (row: ReportCsvRow) => ({ ...row, generatedAt: '', dataAsOf: '' });

/** A refused export is the bounded JSON envelope, never a CSV. */
function expectRefusal(answer: ReportDownload, status: number, code: string): void {
  expect(answer.status, `the export is refused with ${status}`).toBe(status);
  expect(answer.headers['content-disposition'], 'no attachment on a refusal').toBeUndefined();
  expect((JSON.parse(answer.bytes.toString('utf8')) as { code: string }).code).toBe(code);
}

/** The query parameters a request URL holds, as a sorted list. */
const queryKeys = (query: string) => [...new URLSearchParams(query).keys()].sort();
/** The parameters of a request query as an object, so the order of the pairs never matters. */
const queryParams = (query: string) => Object.fromEntries(new URLSearchParams(query));

/** Asserts a file equals `summary`, was named for `range` and holds none of `secrets`. */
function expectFile(file: Downloaded, summary: ReportBody, range: Range, secrets: readonly string[], changedAt?: number): void {
  expect(file.fileName, 'the attachment is named for the resolved dates').toBe(reportExportFileName(range.from, range.to));
  expectReportCsv(file.row, summary, { window: file.window, changedAt });
  expectNoneOf(Object.values(file.row).join(','), secrets, 'the file');
}

test.describe('E2E-51-01 I1 in the browser', () => {
  test('E2E-51-01 the files of Monday to Friday, a day and Last 30 days equal the screen and the API, and the applied range is exported',
    t5('@regression', '@cross-50-51', '@cross-36-51', '@cross-42-51'), async ({ page, browser, actors, api }) => {
      test.setTimeout(420_000);
      const today = dhakaDay();
      const week = lastFullWeek(today.today);
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Report csv journey');
      const k = await registerThroughApi(api);
      await accountCartApi(api, k).seed([{ productId: products.plain.id, quantity: 1 }]);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const a = await staffContext(browser, 'admin');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      const reader = reportApi(mSession);
      const weekRange = { from: week.mon, to: week.fri };
      const ranges = [day(week.tue), day(week.fri), weekRange];
      try {
        const before = await readRanges(reader, ranges);

        const placement = await test.step('K places P in the browser', async (): Promise<FixtureOrder> => {
          const ui = checkoutUi(page);
          await signInWithCart(page, k);
          await loadWithAccountCart(page, () => settledGoto(page, checkoutPath));
          await ready(ui, { account: true });
          await fillRecipient(ui, syntheticRecipient());
          const answered = placementResponseWhere(page);
          await ui.placeOrder.click();
          const placed = await expectPlacementResponse(await answered, { status: 201, guest: false });
          await expect(ui.placedHeading).toBeVisible();
          return { trackingNumber: placed.order.trackingNumber, orderId: orderIdOf(placed.order.trackingNumber),
            placedAt: placed.order.placedAt };
        });
        expect(storedOrderOf(placement.trackingNumber).originalTotal, 'P is the I1 total').toBe(P);
        const p: FixtureOrder = { ...placement, placedAt: dhakaInstant(week.mon, '10:00') };
        const secrets = [p.trackingNumber, k.username];

        const delivered = await test.step('M confirms and readies P, D1 delivers it; the Order is dated Monday and Delivered Tuesday', async () => {
          const result = await deliveredOrder(mSession, p, d1);
          shiftOrderTo(p.trackingNumber, p.placedAt);
          moveDeliveredTo(p.trackingNumber, dhakaInstant(week.tue, '13:00'));
          return result;
        });

        const collection = collectionUi(m.page);
        await test.step('M records the collection in the browser, received Tuesday 14:00', async () => {
          await openCollectionDetail(m.page, p);
          await collection.openRecord(p.trackingNumber);
          const answer = await collection.record({ receivedAt: `${week.tue}T14:00` });
          expect(answer.status(), 'the collection is accepted').toBe(200);
          await expect(collection.recordedNotice).toBeVisible();
        });
        const collected: CollectedOrder = {
          ...delivered, version: orderVersion(p.trackingNumber), amount: P, collectedAt: dhakaInstant(week.tue, '14:00'), note: null,
        };

        const approval = await test.step('K requests a refund and M approves 1040.00', async () =>
          approvedRefund(mSession, m.user.username, accountSender(kSession), p, collected, { amount: P }));

        await test.step('M records the Refund in the browser, dated Friday', async () => {
          await openCollectionDetail(m.page, p, refundedPaymentExpectation(P, P,
            { refunded: '0.00', openRefund: P, refundable: '0.00', refunds: approval.entries }, m.user.username));
          const dialog = recordRefundUi(m.page);
          await dialog.open();
          const answer = await dialog.record({ date: week.fri, reference: syntheticRefundReference() }, approval.amount);
          expect(answer.status(), 'the Refund is accepted').toBe(200);
          await expect(dialog.recordedNotice).toBeVisible();
        });

        const after = await readRanges(reader, ranges);
        expect(reportDelta(figuresOf(before.get(keyOf(weekRange))!), figuresOf(after.get(keyOf(weekRange))!)),
          'Monday to Friday moved by P\'s part').toEqual(expectedDelta({ orders: 1, original: P, collected: P, refunded: P }));
        const fingerprints = tableFingerprints(readOnlyExclusions);
        const ui = reportUi(m.page);
        const exports = captureExports(m.page);
        await openReports(m.page);

        const files: Downloaded[] = [];
        await test.step('Custom Monday to Friday, Show, Download CSV: the file is that range\'s, equal to the tiles and the API', async () => {
          const shown = await showRange(m.page, week.mon, week.fri);
          const api = await reader.read(weekRange);
          expect(figuresOf(shown.body)).toEqual(figuresOf(api));
          const tiles = await tileTexts(m.page);
          const file = await press(m.page);
          files.push(file);
          expectFile(file, api, weekRange, secrets);
          expect(file.row.period, 'a custom range is CUSTOM').toBe('CUSTOM');
          expect([file.row.from, file.row.to]).toEqual([week.mon, week.fri]);
          expect(figuresOf(api), 'the file is baseline plus P\'s part').toEqual(figuresOf(after.get(keyOf(weekRange))!));
          const shownFigures = displayFigures(figuresOf(api));
          expect(tiles, 'the file and the tiles share one set of figures').toEqual(shownFigures);
          expect(await tileTexts(m.page), 'the download left the tiles unchanged').toEqual(tiles);
          // P is collected and refunded in full, so the net of the range is its baseline; the schema is shared with the other
          // @t51 specs, which leave their own net in this week, so the absolute figure is never asserted.
          expect(file.row.netCollections, 'P adds nothing to the net: collected minus refunded is the baseline').toBe(before.get(keyOf(weekRange))!.netCollections);
        });

        await test.step('To is edited without Show: Download CSV exports the APPLIED Monday to Friday, never the edit', async () => {
          await ui.to.fill(week.thu);
          const file = await press(m.page);
          files.push(file);
          expect([file.row.from, file.row.to], 'the applied range, not the edited field').toEqual([week.mon, week.fri]);
          expect(file.fileName).toBe(reportExportFileName(week.mon, week.fri));
          expect(queryParams(exports.last()?.query ?? ''), 'the request holds the applied range').toEqual({ from: week.mon, to: week.fri });
          expect(file.row.refunded).toBe(files[0].row.refunded);
        });

        await test.step('Custom Tuesday, Show, Download CSV: the day holds P\'s collection', async () => {
          await showRange(m.page, week.tue, week.tue);
          const api = await reader.read(day(week.tue));
          const file = await press(m.page);
          files.push(file);
          expectFile(file, api, day(week.tue), secrets);
          expect(reportDelta(figuresOf(before.get(keyOf(day(week.tue)))!), figuresOf(api)), 'Tuesday moved by P\'s collection')
            .toEqual(expectedDelta({ collected: P }));
          expect(file.row.collected).toBe(api.collected);
        });

        await test.step('Custom Friday, Show, Download CSV: a negative net is raw text', async () => {
          await showRange(m.page, week.fri, week.fri);
          const api = await reader.read(day(week.fri));
          const file = await press(m.page);
          files.push(file);
          expectFile(file, api, day(week.fri), secrets);
          expect(reportDelta(figuresOf(before.get(keyOf(day(week.fri)))!), figuresOf(api)), 'Friday moved by P\'s Refund')
            .toEqual(expectedDelta({ refunded: P }));
          expect(file.row.netCollections.startsWith('-'), 'the minus is plain text, never an apostrophe or a formula').toBe(true);
        });

        await test.step('after a reload the page is on Last 30 days and the export is Last 30 days', async () => {
          await reloadReports(m.page, { period: 'LAST_30_DAYS' });
          const api = await reader.read({ period: 'LAST_30_DAYS' });
          const file = await press(m.page);
          files.push(file);
          const range = presetDates('LAST_30_DAYS', today.today);
          expectFile(file, api, range, secrets);
          expect(file.row.period).toBe('LAST_30_DAYS');
          expect(queryParams(exports.last()?.query ?? ''), 'the request holds only the period').toEqual({ period: 'LAST_30_DAYS' });
        });

        await test.step('A downloads Monday to Friday in a second context: the same figures as M\'s file', async () => {
          await openReports(a.page);
          await showRange(a.page, week.mon, week.fri);
          const api = await reader.read(weekRange);
          const file = await press(a.page);
          expectFile(file, api, weekRange, secrets);
          expect(measures(file.row), 'A and M see the same figures').toEqual(measures(files[0].row));
        });

        expect(exports.answered().every((entry) => entry.contentType.toLowerCase().startsWith('text/csv')), 'every answered export was a CSV').toBe(true);
        for (const entry of exports.answered()) {
          const keys = queryKeys(entry.query).join(',');
          expect(['period', 'from,to'], 'an export URL holds only the period or the two dates').toContain(keys);
        }
        expect(countReportExports(exports.entries), 'one logical export per click').toBe(files.length);
        expect(tableFingerprints(readOnlyExclusions), 'no export changed a table').toEqual(fingerprints);
      } finally {
        await m.context.close();
        await a.context.close();
        await mSession.dispose();
        await kSession.dispose();
        today.assertSameDay();
      }
    });
});

test.describe('E2E-51-03 an important failure', () => {
  test('E2E-51-03 a failed export keeps the page, shows the alert and downloads nothing; after a reload the download is good',
    t5(), async ({ browser }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const page = m.page;
      const ui = reportUi(page);
      try {
        await openReports(page);
        await choosePreset(page, 'LAST_7_DAYS');
        const figures = await tileTexts(page);
        const asOf = await textOf(ui.dataAsOf);
        const exports = captureExports(page);
        const stop = await failExports(page, 500);

        await test.step('Download CSV answered 500: no download, the danger alert holds focus, the totals stay', async () => {
          await noDownload(page, () => ui.download.click(), () => expect(ui.downloadAlert).toBeVisible());
          expect(exports.last()?.status, 'the one export GET was answered 500').toBe(500);
          expect(countReportExports(exports.entries), 'one export GET, not retried').toBe(1);
          await expect(ui.downloadAlert).toBeFocused();
          expect(await tileTexts(page), 'the totals stay').toEqual(figures);
          expect(await textOf(ui.dataAsOf), 'Data as of stays').toBe(asOf);
          await expect(ui.download, 'the button is usable again').toBeEnabled();
        });
        await stop();

        await test.step('after a reload the page is on Last 30 days with no alert and the download succeeds', async () => {
          await reloadReports(page, { period: 'LAST_30_DAYS' });
          await expect(ui.downloadAlert).toHaveCount(0);
          const api = await reportApi(mSession).read({ period: 'LAST_30_DAYS' });
          const file = await press(page);
          expectFile(file, api, presetDates('LAST_30_DAYS', today.today), []);
          expect(file.row.period).toBe('LAST_30_DAYS');
          await expect(ui.downloadAlert).toHaveCount(0);
        });
      } finally {
        await m.context.close();
        await mSession.dispose();
        today.assertSameDay();
      }
    });
});

test.describe('E2E-51-05 a stale screen is not reused', () => {
  test('E2E-51-05 after a collection is corrected behind the page, the file holds the new figures and the tiles stay stale',
    t5('@cross-42-51', '@cross-36-51'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const week = lastFullWeek(today.today);
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Report csv stale');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const a = await apiStaff(api, 'ADMIN');
      const reader = reportApi(mSession);
      const weekRange = { from: week.mon, to: week.fri };
      const mistake = moneyTimes(P, 10);
      try {
        const p = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
        shiftOrderTo(p.trackingNumber, dhakaInstant(week.mon, '10:00'));
        const baseline = await reader.read(weekRange);
        const recorded = await collectionApi(mSession).record(p.orderId, recordBody({
          version: orderVersion(p.trackingNumber), amount: mistake, collectedAt: dhakaInstant(week.thu, '09:00'),
          note: 'Synthetic: typed ten times the amount',
        }));
        expect(recorded.status(), 'P x 10 is recorded').toBe(200);
        const stale = await reader.read(weekRange);
        expect(reportDelta(figuresOf(baseline), figuresOf(stale)).collected, 'the stale figures include P x 10').toBe(mistake);

        const ui = reportUi(m.page);
        await openReports(m.page);
        const capture = captureReports(m.page);
        await showRange(m.page, week.mon, week.fri);
        await ui.expectShows(figuresOf(stale), weekRange);
        await capture.settled();
        const mark = capture.entries.length;
        const tiles = await tileTexts(m.page);
        const shownAsOf = await textOf(ui.dataAsOf);

        let changedAt = 0;
        await test.step('A voids the collection and records P on Tuesday through the API; no page is involved', async () => {
          const voided = await collectionApi(a.session).void(p.orderId,
            voidBody({ version: orderVersion(p.trackingNumber), reason: 'Synthetic: typed ten times the amount' }));
          expect(voided.status(), 'the void is accepted').toBe(200);
          const rerecorded = await collectionApi(a.session).record(p.orderId, recordBody({
            version: orderVersion(p.trackingNumber), amount: P, collectedAt: dhakaInstant(week.tue, '14:00'),
          }));
          expect(rerecorded.status(), 'P is recorded').toBe(200);
          changedAt = Date.now();
        });
        const fresh = await reader.read(weekRange);
        expect(figuresOf(fresh), 'the correction changed the figures').not.toEqual(figuresOf(stale));

        await test.step('M does not Refresh and downloads: the file holds the AFTER figures, the tiles the stale ones', async () => {
          const file = await press(m.page);
          await capture.settled();
          if (countReportReads(capture.entries, mark) !== 0) {
            throw new Error('Environment block: the page refreshed itself (its schedule or a visibility change); rerun.');
          }
          expectFile(file, fresh, weekRange, [p.trackingNumber], changedAt);
          expect(file.row.collected, 'the file holds the corrected collected figure').toBe(fresh.collected);
          expect(file.row.collected, 'and it differs from the stale tiles').not.toBe(stale.collected);
          expect(await tileTexts(m.page), 'the tiles stay stale until Refresh').toEqual(tiles);
          expect(await textOf(ui.dataAsOf), 'Data as of stays').toBe(shownAsOf);
          expect(reportDelta(figuresOf(stale), figuresOf(fresh)).collected,
            'Collected changed by P - P x 10').toBe(`-${(Number(mistake) - Number(P)).toFixed(2)}`);
        });
      } finally {
        await m.context.close();
        await mSession.dispose();
        await a.session.dispose();
        today.assertSameDay();
      }
    });
});

/** Opens the Products page and waits for the table. */
async function openProducts(page: Page): Promise<void> {
  await page.goto('/staff/products');
  await expect(productList(page).rows.first()).toBeVisible();
}

test.describe('E2E-51-10 other staff exports do not widen the report export', () => {
  test('E2E-51-10 guest search and the catalog XLSX still work and the report file holds only the header and one row',
    t6('@cross-22-51', '@cross-44-51'), async ({ browser, actors, playwright }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const admin = await actors('admin');
      const product = await seedGuestOrdersProduct(admin);
      const { category, a: first, b: second, c: third } = await createF3(admin);
      const mobile = syntheticMobile();
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      try {
        const guest = await placeGuestOrder(playwright, product, mobile);
        const guests = guestOrdersUi(m.page);

        await test.step('M finds the in-range guest Order by its mobile on the Guest orders page', async () => {
          await settledGoto(m.page, '/staff');
          await guests.load(() => guestOrdersLink(m.page).click());
          const found = await guests.filterBy({ mobile });
          expect(found.items.map((item) => item.trackingNumber)).toContain(guest.trackingNumber);
          await expect(guests.rowLink(guest.trackingNumber)).toBeVisible();
        });

        await test.step('M exports the filtered catalog as XLSX from Products', async () => {
          await openProducts(m.page);
          const list = productList(m.page);
          await list.category.selectOption({ label: category.name });
          await list.apply.click();
          await expect(list.rows).toHaveCount(3);
          const exporter = exportDialog(m.page);
          await exporter.open.click();
          await expect(exporter.dialog).toContainText(exportCopy.scope(3));
          await exporter.xlsx.check();
          const file = await downloadFrom(m.page, () => exporter.download.click());
          expect(file.fileName).toMatch(exportFileName);
          const sheet = parseXlsx(file.bytes);
          expect(sheet.rows[0], 'the catalog header is unchanged').toEqual(HEADERS);
          expect(sheet.rows.slice(1).map((row) => row[0]).sort()).toEqual([first.id, second.id, third.id].sort());
        });

        await test.step('M downloads the report CSV: only the header and one data row, no guest identifier', async () => {
          await openReports(m.page);
          const reportFile = await press(m.page);
          const api = await reportApi(mSession).read({ period: 'LAST_30_DAYS' });
          expectFile(reportFile, api, presetDates('LAST_30_DAYS', today.today),
            [guest.trackingNumber, mobile, formatMobile(mobile), category.name]);
          expect(Object.keys(reportFile.row), 'the strict reader accepted exactly the header and one data row').toHaveLength(11);
        });
      } finally {
        await m.context.close();
        await mSession.dispose();
        today.assertSameDay();
      }
    });
});

test.describe('E2E-51-11 overlapping presses and a held export', () => {
  test('E2E-51-11 a double press is one logical export; a late Last 30 days file never takes Today\'s range or figures',
    t6('@concurrency'), async ({ browser }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const page = m.page;
      const ui = reportUi(page);
      try {
        await installReportRequestCounter(page);
        const exports = captureExports(page);
        await openReports(page);
        const downloads: string[] = [];
        page.on('download', (download) => { downloads.push(download.suggestedFilename()); });

        const release = await holdNext(page, isReportExport);
        const downloading = page.waitForEvent('download');
        await ui.download.dblclick();
        await expect(ui.download, 'Download CSV is disabled while held').toBeDisabled();
        await expect(ui.download).toHaveAttribute('aria-busy', 'true');

        const todayShown = await choosePreset(page, 'TODAY');
        await ui.expectShows(figuresOf(todayShown.body), { from: today.today, to: today.today });
        const todayTiles = await tileTexts(page);
        const todayAsOf = await textOf(ui.dataAsOf);
        expect(exports.answered(), 'the held export has not answered').toEqual([]);

        release();
        const saved = readFileSync(await (await downloading).path());
        const row = parseReportCsv(saved);
        await page.waitForLoadState('networkidle');
        expect(downloads, 'exactly one download').toHaveLength(1);
        expect(countReportExports(exports.entries), 'one logical export').toBe(1);
        expect(exports.entries.length, 'at most two physical requests').toBeLessThanOrEqual(2);
        expect(row.period, 'the held file carries its own range').toBe('LAST_30_DAYS');
        const range = presetDates('LAST_30_DAYS', today.today);
        expect([row.from, row.to]).toEqual([range.from, range.to]);
        expectReportCsv(row, await reportApi(mSession).read({ period: 'LAST_30_DAYS' }));

        await expect(ui.preset('TODAY')).toHaveAttribute('aria-pressed', 'true');
        expect(await tileTexts(page), 'the screen shows Today\'s figures, unchanged by the late file').toEqual(todayTiles);
        expect(await textOf(ui.dataAsOf), 'Data as of stays').toBe(todayAsOf);
        await expect(ui.download, 'the button is usable again').toBeEnabled();
      } finally {
        await m.context.close();
        await mSession.dispose();
        today.assertSameDay();
      }
    });
});

test.describe('E2E-51-12 an aborted export', () => {
  test('E2E-51-12 an aborted export shows the alert and downloads nothing; the retry downloads a file equal to the API',
    t6('@recovery'), async ({ browser }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const page = m.page;
      const ui = reportUi(page);
      const recorded = recordPage(page);
      try {
        await openReports(page);
        const figures = await tileTexts(page);
        const asOf = await textOf(ui.dataAsOf);
        const stop = await failExports(page, 'abort');

        await test.step('the aborted export: no download, no partial file, the danger alert', async () => {
          await noDownload(page, () => ui.download.click(), () => expect(ui.downloadAlert).toBeVisible());
          expect(await tileTexts(page), 'the figures stay').toEqual(figures);
          expect(await textOf(ui.dataAsOf), 'Data as of stays').toBe(asOf);
        });
        await stop();

        await test.step('the retry on the same page downloads a file equal to the API', async () => {
          const api = await reportApi(mSession).read({ period: 'LAST_30_DAYS' });
          const file = await press(page);
          expectFile(file, api, presetDates('LAST_30_DAYS', today.today), []);
          await expect(ui.downloadAlert, 'a success clears the alert').toHaveCount(0);
        });

        await recorded.settled();
        expectNoneOf(recorded.console.join('\n'), [m.user.password, m.user.mobile, m.user.email].filter((value) => value.length >= 8),
          'the console');
        for (const message of recorded.console) {
          for (const text of Object.values(figures)) {
            if (/\d{3}/.test(text)) expect(message, 'the console shows no figure').not.toContain(text);
          }
        }
      } finally {
        await m.context.close();
        await mSession.dispose();
        today.assertSameDay();
      }
    });
});

test.describe('E2E-51-14 authority rechecked at export', () => {
  test('E2E-51-14 other roles never export, a demoted Moderator goes to sign-in and a role removed in SQL gets access denied',
    t6('@security', '@cross-03-51', '@cross-08-51'), async ({ browser, api }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const k = await registerThroughApi(api);
      const kSession = await ApiSession.signIn(k);
      const d1 = await deliveryPerson(api);
      const owner = await apiSuperAdmin(api);
      const a = await staffContext(browser, 'admin');
      const aSession = await ApiSession.signIn(a.user);
      const m2 = await apiStaff(api, 'MODERATOR');
      const m3 = await apiStaff(api, 'MODERATOR');
      const contexts: BrowserContext[] = [a.context];
      try {
        await test.step('direct API: a Customer and a DeliveryPerson are 403, no Bearer is 401', async () => {
          expectRefusal(await exportApi(kSession).download({ period: 'TODAY' }), 403, 'ACCESS_DENIED');
          expectRefusal(await exportApi(d1.session).download({ period: 'TODAY' }), 403, 'ACCESS_DENIED');
          expectRefusal(await exportApi(aSession).download({ period: 'TODAY' }, null), 401, 'AUTHENTICATION_REQUIRED');
        });

        for (const [name, user] of [['Customer', k], ['DeliveryPerson', d1.user]] as const) {
          await test.step(`${name} is redirected to the account page and no export request is sent`, async () => {
            const staff = await userContext(browser, user);
            contexts.push(staff.context);
            const exports = captureExports(staff.page);
            await installReportRequestCounter(staff.page);
            await settledGoto(staff.page, reportRoutes.page);
            await expect(staff.page).toHaveURL(/\/account(\?|$)/);
            expect(exports.entries, 'no export request').toEqual([]);
            expect(await reportRequestCount(staff.page), 'no report request').toBe(0);
            await expect(reportUi(staff.page).download).toHaveCount(0);
          });
        }

        await test.step('a signed-out visitor goes to sign-in and sends no export request', async () => {
          const context = await browser.newContext({ baseURL: frontendUrl });
          contexts.push(context);
          const page = await context.newPage();
          const exports = captureExports(page);
          await settledGoto(page, reportRoutes.page);
          await expect(page).toHaveURL(/\/sign-in(\?|$)/);
          expect(exports.entries, 'no export request').toEqual([]);
        });

        await test.step('M2 is demoted through the API just before the click: 401, sign-in, no file, no totals', async () => {
          const staff = await userContext(browser, m2.user, '/staff');
          contexts.push(staff.context);
          const exports = captureExports(staff.page);
          await openReports(staff.page);
          const m2Id = (await findUser(owner.session, m2.user.username)).id;
          await changeRole(owner.session, m2Id, 'CUSTOMER', (await readUserRoles(owner.session, m2Id)).rolesVersion);
          await noDownload(staff.page, () => reportUi(staff.page).download.click(), () => expect(staff.page).toHaveURL(/\/sign-in(\?|$)/));
          expect(exports.entries.some((entry) => entry.status === 401), 'the export was answered 401').toBe(true);
          expect(countReportExports(exports.entries), 'no logical export was accepted').toBe(0);
          await expect(reportUi(staff.page).totals, 'no figures stay on screen').toHaveCount(0);
          await expect(reportUi(staff.page).downloadAlert).toHaveCount(0);
        });

        await test.step('M3 loses the role in SQL with the session live: 403, access denied, no file and no further export', async () => {
          const staff = await userContext(browser, m3.user, '/staff');
          contexts.push(staff.context);
          const page = staff.page;
          const ui = reportUi(page);
          const exports = captureExports(page);
          const capture = captureReports(page);
          await openReports(page);
          await capture.settled();
          removeRole(m3.user.username, 'MODERATOR');
          const reads = capture.entries.length;
          // the click follows the removal at once and is bounded, so a stalled page fails here and not at the test timeout
          await noDownload(page, () => ui.download.click({ timeout: 15_000 }),
            () => expect.poll(() => capture.entries.slice(reads).some((entry) => entry.status === 403),
              { message: 'the report read after the 403 export was answered 403', timeout: 30_000 }).toBe(true));
          await expect(ui.alert).toContainText(loosely(reportCopy.denied));
          const afterThe403 = exports.entries.length;     // snapshot as soon as the 403 alert is on screen
          await expect(ui.totals, 'the totals are cleared').toHaveCount(0);
          await expect(ui.downloadAlert).toHaveCount(0);
          expect(exports.entries.some((entry) => entry.status === 403), 'the export was answered 403').toBe(true);
          await page.waitForLoadState('networkidle');
          expect(countReportExports(exports.entries, afterThe403), 'no further logical export after the 403').toBe(0);
        });

        await test.step('A downloads the same range: the positive control equals the API', async () => {
          await openReports(a.page);
          const api = await reportApi(aSession).read({ period: 'LAST_30_DAYS' });
          const file = await press(a.page);
          expectFile(file, api, presetDates('LAST_30_DAYS', today.today), []);
        });
      } finally {
        for (const context of contexts) await context.close();
        for (const session of [kSession, d1.session, owner.session, aSession, m2.session, m3.session]) await session.dispose();
        today.assertSameDay();
      }
    });
});
