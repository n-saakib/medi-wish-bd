import type { BrowserContext, Locator, Page } from '@playwright/test';
import { holdNext, recordPage, storedText } from './accountRecoverySupport';
import { ApiSession, apiStaff, apiSuperAdmin, changeRole, expectError, findUser, readUserRoles } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { accountCartApi, expectTargets, horizontalOverflow, loadWithAccountCart, signInWithCart, test } from './cartSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placementResponseWhere, ready,
  syntheticRecipient,
} from './checkoutSupport';
import { collectedOrder, collectionUi, openCollectionDetail, type CollectedOrder } from './codCollectionSupport';
import { deliveredOrder } from './deliveryOutcomeSupport';
import { answeredWhere, deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { dateOffset } from './discountSupport';
import { formatMobile } from './guestOrdersSupport';
import { guestReviewOrder, plainOrder, type FixtureOrder } from './manualReviewSupport';
import { accentColour, encodedForms, expectKeyboardOrder } from './profileSupport';
import {
  accountSender, approvedRefund, dhakaDay, logExcess, recordOrderTotal, recordRefundUi, recordedRefund, seedRecordProducts,
  refundedPaymentExpectation, syntheticRefundReference,
} from './refundSupport';
import {
  answeredPreset, captureExports, captureReports, choosePreset, collectedOn, countReportExports, dhakaInstant, displayFigures,
  downloadReport, emptyReportDays, expectNoneOf, expectReportCsv, expectedDelta, exportApi, failExports, failReads, figuresOf,
  installReportRequestCounter, isReportExport, isReportRead, lastFullWeek, loosely, moveDeliveredTo, noDownload, openReports,
  presetDates, reloadReports, reportApi, reportCopy, reportDelta, reportExportFileName, reportRequestCount, reportRoutes,
  reportUi, shiftOrderTo, showRange, stubReports, syntheticReportBody, tileTexts, awaitReportSettled,
  type ReportBody, type ReportCsvRow, type ReportDownload, type ReportFigures,
} from './reportsSupport';
import { orderVersion, storedOrderOf } from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { frontendUrl, removeRole } from './testApi';

/**
 * Reports for staff (Tickets 50 and 51) in the browser against the real jar, PostgreSQL and the built Next server: the dated
 * money journey, the CSV download, the Dhaka date limit, authority, the keyboard and the layout. One schema is shared by
 * every run, so a case asserts DELTAS of the API figures read before and after its own fixtures (or the figures of a day
 * `emptyReportDays` found empty). Past dates are made by SQL on the Order's own history. The money journey and the CSV case
 * use the same week, so they rely on the serial run. Query rules, amounts per day and the file format are proved by the
 * backend and component tests. No Tracking Number, id, password, amount, reference or recipient is written to a title or
 * message.
 */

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

/** Asserts the page shows the API's own figures for `range` and returns them. */
async function expectPageEqualsApi(page: Page, reader: ReturnType<typeof reportApi>, range: Range, shown: ReportBody):
  Promise<ReportBody> {
  const api = await reader.read(range);
  expect(figuresOf(shown), `the page and the API agree on ${range.from} to ${range.to}`).toEqual(figuresOf(api));
  await reportUi(page).expectShows(figuresOf(api), range);
  return api;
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
function expectFile(file: Downloaded, summary: ReportBody, range: Range, secrets: readonly string[]): void {
  expect(file.fileName, 'the attachment is named for the resolved dates').toBe(reportExportFileName(range.from, range.to));
  expectReportCsv(file.row, summary, { window: file.window });
  expectNoneOf(Object.values(file.row).join(','), secrets, 'the file');
}

const zero: ReportFigures = {
  ordersPlaced: 0, originalOrderValue: '0.00', collected: '0.00', refunded: '0.00', netCollections: '0.00',
};
const negative: Partial<ReportFigures> = { refunded: '1040.00' };
const huge = '99999999999.00';
const elevenDigits: Partial<ReportFigures> = { ordersPlaced: 1234567, originalOrderValue: huge, collected: huge };

/** The figures a parsed export holds, in the form `displayFigures` formats. */
const rowFigures = (row: ReportCsvRow): ReportFigures => ({
  ordersPlaced: Number(row.ordersPlaced), originalOrderValue: row.originalOrderValue, collected: row.collected,
  refunded: row.refunded, netCollections: row.netCollections,
});

const outlineColour = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).outlineColor);

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

test('E2E-50-01 an Order placed Monday, collected Tuesday and refunded Friday shows on each day, in the range and after a reload',
  { tag: ['@t50', '@smoke', '@regression', '@security', '@cross-25-50', '@cross-35-50', '@cross-36-50', '@cross-41-50', '@cross-42-50'] },
  async ({ page, browser, actors, api, playwright }) => {
    test.setTimeout(420_000);
    const today = dhakaDay();
    const week = lastFullWeek(today.today);
    const admin = await actors('admin');
    const products = await seedRecordProducts(admin, 'Report journey');
    const k = await registerThroughApi(api);
    await accountCartApi(api, k).seed([{ productId: products.plain.id, quantity: 1 }]);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(m.user);
    const kSession = await ApiSession.signIn(k);
    const reader = reportApi(mSession);
    const recipient = syntheticRecipient({ recipientName: 'Ilyas Moonbrook', mobile: '01911223045', addressLine: 'Moonbrook Terrace 63' });
    const guestRecipient = syntheticRecipient({ recipientName: 'Fenna Ashgrove', mobile: '01644556078', addressLine: 'Ashgrove Yard 29' });
    const ranges = [day(week.mon), day(week.tue), day(week.wed), day(week.fri), { from: week.mon, to: week.fri }];
    const recorded = recordPage(m.page);
    const customer = recordPage(page);
    try {
      const before = await readRanges(reader, ranges);

      const placement = await test.step('K places P in the browser', async (): Promise<FixtureOrder> => {
        const ui = checkoutUi(page);
        await signInWithCart(page, k);
        await loadWithAccountCart(page, () => settledGoto(page, checkoutPath));
        await ready(ui, { account: true });
        await fillRecipient(ui, recipient);
        const answered = placementResponseWhere(page);
        await ui.placeOrder.click();
        const placed = await expectPlacementResponse(await answered, { status: 201, guest: false });
        await expect(ui.placedHeading).toBeVisible();
        return { trackingNumber: placed.order.trackingNumber, orderId: orderIdOf(placed.order.trackingNumber),
          placedAt: placed.order.placedAt };
      });
      expect(storedOrderOf(placement.trackingNumber).originalTotal, 'P is the I1 total').toBe(P);
      /** P as the API reports it once it is dated Monday (the refund helpers check `placedAt`). */
      const p: FixtureOrder = { ...placement, placedAt: dhakaInstant(week.mon, '10:00') };

      const delivered = await test.step('M confirms and readies P, D1 delivers it; the Order is dated Monday and Delivered Tuesday', async () => {
        const result = await deliveredOrder(mSession, p, d1);
        shiftOrderTo(p.trackingNumber, p.placedAt);
        moveDeliveredTo(p.trackingNumber, dhakaInstant(week.tue, '13:00'));
        return result;
      });

      const collection = collectionUi(m.page);
      const collectedAt = dhakaInstant(week.tue, '14:00');
      await test.step('M records the collection in the browser, received Tuesday 14:00', async () => {
        await openCollectionDetail(m.page, p);
        await collection.openRecord(p.trackingNumber);
        const answer = await collection.record({ receivedAt: `${week.tue}T14:00` });
        expect(answer.status(), 'the collection is accepted').toBe(200);
        await expect(collection.recordedNotice).toBeVisible();
      });
      const collected: CollectedOrder = { ...delivered, version: orderVersion(p.trackingNumber), amount: P, collectedAt, note: null };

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
      const ui = reportUi(m.page);
      const capture = captureReports(m.page);

      await test.step('M opens Reports from the staff home: Last 30 days is selected', async () => {
        await settledGoto(m.page, '/staff');
        const answered = answeredWhere(m.page, isReportRead);
        await m.page.getByRole('link', { name: reportCopy.link, exact: true }).click();
        const first = await answered;
        expect(new URL(first.url()).search, 'the first read is the default period').toBe('?period=LAST_30_DAYS');
        await expect(ui.heading).toBeVisible();
        await expect(ui.preset('LAST_30_DAYS')).toHaveAttribute('aria-pressed', 'true');
      });

      const expectations: [string, Range, ReportFigures][] = [
        ['Monday', day(week.mon), expectedDelta({ orders: 1, original: P })],
        ['Tuesday', day(week.tue), expectedDelta({ collected: P })],
        ['Wednesday', day(week.wed), expectedDelta({})],
        ['Friday', day(week.fri), expectedDelta({ refunded: P })],
        ['Monday to Friday', { from: week.mon, to: week.fri }, expectedDelta({ orders: 1, original: P, collected: P, refunded: P })],
      ];
      for (const [name, range, expected] of expectations) {
        await test.step(`${name}: the tiles are the baseline plus P's part and equal the API`, async () => {
          const shown = await showRange(m.page, range.from, range.to);
          const api = await expectPageEqualsApi(m.page, reader, range, shown.body);
          expect(reportDelta(figuresOf(before.get(keyOf(range))!), figuresOf(api)), `${name} moved by P's part`).toEqual(expected);
          expect(figuresOf(after.get(keyOf(range))!)).toEqual(figuresOf(api));
          await expect(ui.dataAsOf).toBeVisible();
        });
      }
      expect(expectations[3][2].netCollections, 'Friday is a negative relative net').toBe(`-${P}`);

      await test.step('after a reload the page is back on Last 30 days with the API\'s figures and no query in the URL', async () => {
        const reloaded = await reloadReports(m.page, { period: 'LAST_30_DAYS' });
        expect(new URL(m.page.url()).search, 'the range is not kept in the URL').toBe('');
        await expect(ui.preset('LAST_30_DAYS')).toHaveAttribute('aria-pressed', 'true');
        const api = await reader.read({ period: 'LAST_30_DAYS' });
        expect(figuresOf(reloaded.body)).toEqual(figuresOf(api));
        await ui.expectShows(figuresOf(api), presetDates('LAST_30_DAYS', today.today));
        await expect(ui.dataAsOf).toBeVisible();
      });

      const guest = await test.step('a guest Order with a distinctive recipient and amount, collected on an empty day, is shown', async () => {
        const [empty] = await emptyReportDays(mSession, 1);
        const order = await guestReviewOrder(playwright, 'plain', products, guestRecipient);
        await collectedOn(mSession, order, d1,
          { placed: dhakaInstant(empty, '10:00'), delivered: dhakaInstant(empty, '13:00'), collected: dhakaInstant(empty, '14:00') },
          { amount: logExcess, note: 'Synthetic: the customer overpaid', actor: m.user.username });
        const shown = await showRange(m.page, empty, empty);
        expect(shown.body.collected, 'the day holds only the fixture\'s own money').toBe(logExcess);
        expect(shown.body.netCollections).toBe(logExcess);
        await ui.expectShows(figuresOf(shown.body), day(empty));
        return order;
      });

      await test.step('no amount, Order or recipient reaches the URL, browser storage or the console', async () => {
        await capture.settled();
        await recorded.settled();
        await customer.settled();
        const figures = new Set<string>();
        for (const entry of capture.entries) {
          for (const value of [entry.body?.originalOrderValue, entry.body?.collected, entry.body?.refunded, entry.body?.netCollections]) {
            if (value !== undefined && /^\d{3,}\./.test(value)) {
              figures.add(value);
              figures.add(value.replace(/\B(?=(\d{3})+(?!\d))/g, ','));
              figures.add(`৳${value.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`);
            }
          }
        }
        expect(figures.has(logExcess), 'the distinctive amount is among the searched strings').toBe(true);
        const identifiers = [p.trackingNumber, guest.trackingNumber, recipient.recipientName, recipient.mobile,
          recipient.addressLine, guestRecipient.recipientName, guestRecipient.mobile, guestRecipient.addressLine];
        const messages = [...customer.console, ...recorded.console];
        const stored = await storedText(m.page);
        const pageText = await m.page.evaluate(() => `${document.title}\n${document.body.innerText}\n${location.href}`);
        expect(new URL(m.page.url()).search).toBe('');
        for (const figure of figures) {
          expect(stored, 'storage holds no figure').not.toContain(figure);
          for (const message of messages) expect(message, 'the console holds no figure').not.toContain(figure);
        }
        for (const identifier of identifiers) {
          for (const form of encodedForms(identifier)) {
            expect(pageText, 'the page names no customer or Order').not.toContain(form);
            expect(stored, 'storage names no customer or Order').not.toContain(form);
            for (const message of messages) expect(message, 'no console names a customer or Order').not.toContain(form);
          }
        }
        expect(capture.entries.every((entry) => entry.cacheControl.includes('no-store')), 'every answer is no-store').toBe(true);
        const reads = recorded.calls.filter((call) => call.path === reportRoutes.summary);
        expect(reads.length > 0, 'the page read the report').toBe(true);
        expect(reads.every((call) => call.method === 'GET' && [200, 401].includes(call.status ?? 0)), 'only accepted GET reads').toBe(true);
        for (const call of reads) {
          expect(['period', 'from,to'], 'a report URL holds only the period or the two dates').toContain(queryKeys(call.query).join(','));
        }
        expect(customer.calls.filter((call) => call.path === reportRoutes.summary), 'K never reads the report').toEqual([]);
      });
    } finally {
      await m.context.close();
      await mSession.dispose();
      await kSession.dispose();
      today.assertSameDay();
    }
  });

test('E2E-51-01 the downloaded file equals the screen and the API for the applied range, and holds one row without personal data',
  { tag: ['@t51', '@smoke', '@regression', '@cross-50-51', '@cross-36-51', '@cross-42-51'] },
  async ({ browser, actors, api, playwright }) => {
    test.setTimeout(420_000);
    const today = dhakaDay();
    const week = lastFullWeek(today.today);
    const admin = await actors('admin');
    const products = await seedRecordProducts(admin, 'Report csv journey');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const a = await staffContext(browser, 'admin');
    const mSession = await ApiSession.signIn(m.user);
    const kSession = await ApiSession.signIn(k);
    const reader = reportApi(mSession);
    const weekRange = { from: week.mon, to: week.fri };
    const ranges = [day(week.tue), day(week.fri), weekRange];
    const guestRecipient = syntheticRecipient({ recipientName: 'Fenna Ashgrove', mobile: '01644556078', addressLine: 'Ashgrove Yard 29' });
    try {
      const before = await readRanges(reader, ranges);

      const p: FixtureOrder = await test.step('K\'s Order P: placed Monday, collected Tuesday, refunded Friday', async () => {
        const order = { ...await plainOrder(api, k, products), placedAt: dhakaInstant(week.mon, '10:00') };
        const collected = await collectedOn(mSession, order, d1,
          { placed: order.placedAt, delivered: dhakaInstant(week.tue, '13:00'), collected: dhakaInstant(week.tue, '14:00') });
        expect(collected.amount, 'P is the I1 total').toBe(P);
        const approval = await approvedRefund(mSession, m.user.username, accountSender(kSession), order, collected, { amount: P });
        await recordedRefund(mSession, m.user.username, collected, approval,
          { amount: P, refundedOn: week.fri, reference: syntheticRefundReference() });
        return order;
      });
      const secrets = [p.trackingNumber, k.username];

      const after = await readRanges(reader, ranges);
      expect(reportDelta(figuresOf(before.get(keyOf(weekRange))!), figuresOf(after.get(keyOf(weekRange))!)),
        'Monday to Friday moved by P\'s part').toEqual(expectedDelta({ orders: 1, original: P, collected: P, refunded: P }));
      const ui = reportUi(m.page);
      const exports = captureExports(m.page);
      await openReports(m.page);

      const files: Downloaded[] = [];
      await test.step('Custom Monday to Friday, Show, Download CSV: the file is that range\'s, equal to the tiles and the API', async () => {
        const shown = await showRange(m.page, week.mon, week.fri);
        const apiBody = await reader.read(weekRange);
        expect(figuresOf(shown.body)).toEqual(figuresOf(apiBody));
        const tiles = await tileTexts(m.page);
        const file = await press(m.page);
        files.push(file);
        expectFile(file, apiBody, weekRange, secrets);
        expect(file.row.period, 'a custom range is CUSTOM').toBe('CUSTOM');
        expect([file.row.from, file.row.to]).toEqual([week.mon, week.fri]);
        expect(figuresOf(apiBody), 'the file is baseline plus P\'s part').toEqual(figuresOf(after.get(keyOf(weekRange))!));
        expect(tiles, 'the file and the tiles share one set of figures').toEqual(displayFigures(figuresOf(apiBody)));
        expect(await tileTexts(m.page), 'the download left the tiles unchanged').toEqual(tiles);
        // P is collected and refunded in full, so the net of the range is its baseline; the absolute figure is never asserted.
        expect(file.row.netCollections, 'P adds nothing to the net: collected minus refunded is the baseline')
          .toBe(before.get(keyOf(weekRange))!.netCollections);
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
        const apiBody = await reader.read(day(week.tue));
        const file = await press(m.page);
        files.push(file);
        expectFile(file, apiBody, day(week.tue), secrets);
        expect(reportDelta(figuresOf(before.get(keyOf(day(week.tue)))!), figuresOf(apiBody)), 'Tuesday moved by P\'s collection')
          .toEqual(expectedDelta({ collected: P }));
        expect(file.row.collected).toBe(apiBody.collected);
      });

      await test.step('Custom Friday, Show, Download CSV: a negative net is raw text', async () => {
        await showRange(m.page, week.fri, week.fri);
        const apiBody = await reader.read(day(week.fri));
        const file = await press(m.page);
        files.push(file);
        expectFile(file, apiBody, day(week.fri), secrets);
        expect(reportDelta(figuresOf(before.get(keyOf(day(week.fri)))!), figuresOf(apiBody)), 'Friday moved by P\'s Refund')
          .toEqual(expectedDelta({ refunded: P }));
        expect(file.row.netCollections.startsWith('-'), 'the minus is plain text, never an apostrophe or a formula').toBe(true);
      });

      await test.step('a guest Order collected today: the Today file is the baseline plus that Order, without guest data', async () => {
        const todayRange = presetDates('TODAY', today.today);
        const beforeToday = await reader.read({ period: 'TODAY' });
        const guest = await collectedOrder(mSession,
          await guestReviewOrder(playwright, 'plain', products, guestRecipient), d1);
        const total = storedOrderOf(guest.trackingNumber).originalTotal;
        secrets.push(guest.trackingNumber, guestRecipient.recipientName, guestRecipient.mobile,
          formatMobile(guestRecipient.mobile), guestRecipient.addressLine);
        const apiBody = await reader.read({ period: 'TODAY' });
        expect(reportDelta(figuresOf(beforeToday), figuresOf(apiBody)), 'one Order placed, collected at its total')
          .toEqual(expectedDelta({ orders: 1, original: total, collected: total }));
        const shown = await choosePreset(m.page, 'TODAY');
        expect(figuresOf(shown.body)).toEqual(figuresOf(apiBody));
        await ui.expectShows(figuresOf(apiBody), todayRange);
        const file = await press(m.page);
        files.push(file);
        expectFile(file, apiBody, todayRange, secrets);
        expect(file.row.period).toBe('TODAY');
      });

      await test.step('after a reload the page is on Last 30 days and the export is Last 30 days', async () => {
        await reloadReports(m.page, { period: 'LAST_30_DAYS' });
        const apiBody = await reader.read({ period: 'LAST_30_DAYS' });
        const file = await press(m.page);
        files.push(file);
        const range = presetDates('LAST_30_DAYS', today.today);
        expectFile(file, apiBody, range, secrets);
        expect(file.row.period).toBe('LAST_30_DAYS');
        expect(queryParams(exports.last()?.query ?? ''), 'the request holds only the period').toEqual({ period: 'LAST_30_DAYS' });
      });

      await test.step('A downloads Monday to Friday in a second context: the same figures as M\'s file', async () => {
        await openReports(a.page);
        await showRange(a.page, week.mon, week.fri);
        const apiBody = await reader.read(weekRange);
        const file = await press(a.page);
        expectFile(file, apiBody, weekRange, secrets);
        expect(measures(file.row), 'A and M see the same figures').toEqual(measures(files[0].row));
      });

      expect(exports.answered().every((entry) => entry.contentType.toLowerCase().startsWith('text/csv')), 'every answered export was a CSV').toBe(true);
      for (const entry of exports.answered()) {
        expect(['period', 'from,to'], 'an export URL holds only the period or the two dates').toContain(queryKeys(entry.query).join(','));
      }
      expect(countReportExports(exports.entries), 'one logical export per click').toBe(files.length);
    } finally {
      await m.context.close();
      await a.context.close();
      await mSession.dispose();
      await kSession.dispose();
      today.assertSameDay();
    }
  });

test.describe('E2E-50-16 Dhaka dates', () => {
  // The browser zone is already on the next day when Dhaka is at 23:59 on Monday.
  test.use({ timezoneId: 'Pacific/Kiritimati' });

  test('E2E-50-16 the last allowed day is the Dhaka day, not the day of the browser, and a later day is refused without a request',
    { tag: ['@chrome-only', '@t50', '@compat'] }, async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const week = lastFullWeek(today.today);
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Report zones');
      const k = await registerThroughApi(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const reader = reportApi(mSession);
      const ui = reportUi(m.page);
      try {
        expect(await m.page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'the browser zone')
          .toBe('Pacific/Kiritimati');
        const monday = day(week.mon);
        const before = await reader.read(monday);
        const late = await plainOrder(api, k, products);
        const early = await plainOrder(api, k, products);
        shiftOrderTo(late.trackingNumber, dhakaInstant(week.mon, '23:59'));
        shiftOrderTo(early.trackingNumber, dhakaInstant(week.tue, '00:01'));

        await m.page.clock.setFixedTime(new Date(`${week.mon}T17:59:30Z`));
        await installReportRequestCounter(m.page);
        const capture = captureReports(m.page);
        await openReports(m.page);
        await ui.preset('custom').click();
        await expect(ui.from).toHaveAttribute('max', week.mon);
        await expect(ui.to).toHaveAttribute('max', week.mon);

        await test.step('Tuesday is after Dhaka today: a linked error and no request', async () => {
          const requests = await reportRequestCount(m.page);
          await ui.from.fill(week.mon);
          await ui.to.fill(week.tue);
          await ui.show.click();
          const problem = ui.problem(reportCopy.problems.future);
          await expect(problem, 'Tuesday is after Dhaka today').toBeVisible();
          const id = await problem.getAttribute('id');
          expect(id, 'the error has an id').not.toBeNull();
          await expect(m.page.locator(':focus'), 'focus moved to a field with the error')
            .toHaveAttribute('aria-describedby', new RegExp(`(^|\\s)${id}(\\s|$)`));
          expect(await reportRequestCount(m.page), 'nothing was sent').toBe(requests);
        });

        await test.step('Monday holds the Order of 23:59 only, and the time shown is Dhaka\'s', async () => {
          const shown = await showRange(m.page, week.mon, week.mon);
          const apiBody = await reader.read(monday);
          expect(figuresOf(shown.body), 'Monday equals the API').toEqual(figuresOf(apiBody));
          expect(reportDelta(figuresOf(before), figuresOf(apiBody)).ordersPlaced, 'Monday moved by one Order').toBe(1);
          await ui.expectShows(figuresOf(apiBody), monday);
          await expect(ui.dataAsOf, 'the time is shown in Asia/Dhaka').toHaveText(reportCopy.dataAsOf(shown.body.asOf));
        });
        await capture.settled();
      } finally {
        await m.context.close();
        await mSession.dispose();
        today.assertSameDay();
      }
    });
});

test('E2E-51-14 other roles cannot read or export, and a Moderator who loses the role with the page open gets no file and no figures',
  { tag: ['@chrome-only', '@t50', '@t51', '@security', '@cross-03-50', '@cross-08-50', '@cross-03-51', '@cross-08-51'] },
  async ({ browser, api }) => {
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
      await test.step('direct API: an Admin reads 200; a Customer and a DeliveryPerson are 403 to read and export; no Bearer is 401', async () => {
        await reportApi(aSession).read({ period: 'TODAY' });
        for (const session of [kSession, d1.session]) {
          await expectError(await reportApi(session).raw('period=TODAY'), 403, 'ACCESS_DENIED');
          expectRefusal(await exportApi(session).download({ period: 'TODAY' }), 403, 'ACCESS_DENIED');
        }
        await expectError(await reportApi(aSession).raw('period=TODAY', null), 401, 'AUTHENTICATION_REQUIRED');
        expectRefusal(await exportApi(aSession).download({ period: 'TODAY' }, null), 401, 'AUTHENTICATION_REQUIRED');
      });

      for (const [name, user] of [['Customer', k], ['DeliveryPerson', d1.user]] as const) {
        await test.step(`${name} is redirected to the account page and no report or export request is sent`, async () => {
          const staff = await userContext(browser, user);
          contexts.push(staff.context);
          const exports = captureExports(staff.page);
          const capture = captureReports(staff.page);
          await installReportRequestCounter(staff.page);
          await settledGoto(staff.page, reportRoutes.page);
          await expect(staff.page).toHaveURL(/\/account(\?|$)/);
          expect(exports.entries, 'no export request').toEqual([]);
          expect(await reportRequestCount(staff.page), 'no report request').toBe(0);
          expect(capture.entries.filter((entry) => entry.status === 200), 'none answered 200').toEqual([]);
          await expect(reportUi(staff.page).totals).toHaveCount(0);
          await expect(reportUi(staff.page).download).toHaveCount(0);
        });
      }

      await test.step('a signed-out visitor goes to sign-in and sends no report or export request', async () => {
        const context = await browser.newContext({ baseURL: frontendUrl });
        contexts.push(context);
        const page = await context.newPage();
        const exports = captureExports(page);
        await installReportRequestCounter(page);
        await settledGoto(page, reportRoutes.page);
        await expect(page).toHaveURL(/\/sign-in(\?|$)/);
        expect(exports.entries, 'no export request').toEqual([]);
        expect(await reportRequestCount(page), 'no report request').toBe(0);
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
        await expectError(await reportApi(m2.session).raw('period=TODAY', m2.session.accessToken), 401, 'AUTHENTICATION_REQUIRED');
      });

      await test.step('M3 loses the role in SQL with the session live: 403, access denied, no file and no further export or read', async () => {
        const staff = await userContext(browser, m3.user, '/staff');
        contexts.push(staff.context);
        const page = staff.page;
        const ui = reportUi(page);
        const exports = captureExports(page);
        const capture = captureReports(page);
        await installReportRequestCounter(page);
        await page.clock.install();
        await openReports(page);
        await awaitReportSettled(page, capture);
        await page.clock.pauseAt(new Date(Date.now() + 1000));
        removeRole(m3.user.username, 'MODERATOR');
        const reads = capture.entries.length;
        // the click follows the removal at once and is bounded, so a stalled page fails here and not at the test timeout
        await noDownload(page, () => ui.download.click({ timeout: 15_000 }),
          () => expect.poll(() => capture.entries.slice(reads).some((entry) => entry.status === 403),
            { message: 'the report read after the 403 export was answered 403', timeout: 30_000 }).toBe(true));
        await page.clock.runFor(100);
        await expect(ui.alert).toContainText(loosely(reportCopy.denied));
        const afterThe403 = exports.entries.length;     // snapshot as soon as the 403 alert is on screen
        await expect(ui.totals, 'the totals are cleared').toHaveCount(0);
        await expect(ui.downloadAlert).toHaveCount(0);
        expect(exports.entries.some((entry) => entry.status === 403), 'the export was answered 403').toBe(true);
        await page.waitForLoadState('networkidle');
        expect(countReportExports(exports.entries, afterThe403), 'no further logical export after the 403').toBe(0);
        await expectError(await reportApi(m3.session).raw('period=TODAY'), 403, 'ACCESS_DENIED');

        // past the 240 s schedule the denied page reads nothing more
        const requests = await reportRequestCount(page);
        await page.clock.runFor(240_000);
        await page.waitForTimeout(1_000);
        expect(await reportRequestCount(page), 'no further report request after the next interval').toBe(requests);
      });

      await test.step('A downloads in the browser: the positive control equals the API', async () => {
        await openReports(a.page);
        const apiBody = await reportApi(aSession).read({ period: 'LAST_30_DAYS' });
        const file = await press(a.page);
        expectFile(file, apiBody, presetDates('LAST_30_DAYS', today.today), []);
      });
    } finally {
      for (const context of contexts) await context.close();
      for (const session of [kSession, d1.session, owner.session, aSession, m2.session, m3.session]) await session.dispose();
      today.assertSameDay();
    }
  });

test('E2E-50-21 E2E-51-21 periods, dates, Refresh and Download CSV work by keyboard, and failures are announced with focus',
  { tag: ['@t50', '@t51', '@a11y'] }, async ({ browser }) => {
    test.setTimeout(360_000);
    const today = dhakaDay();
    const m = await staffContext(browser, 'moderator');
    const page = m.page;
    const ui = reportUi(page);
    /** Asserts a download equals the tiles on screen: the same figures in the display forms. */
    const expectTiles = async (row: ReportCsvRow) => expect(await tileTexts(page), 'the file and the tiles agree')
      .toEqual(displayFigures(rowFigures(row)));
    try {
      await installReportRequestCounter(page);

      await test.step('before totals are shown Download CSV is disabled; once they are it is enabled', async () => {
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
      const presets = [ui.preset('TODAY'), ui.preset('LAST_7_DAYS'), ui.preset('LAST_30_DAYS'), ui.preset('custom')];

      await test.step('Tab reaches every control in page order; targets are 44 px; totals and Download CSV are labelled', async () => {
        await expectKeyboardOrder(page);
        await expectTargets([...presets, ui.refresh, ui.download]);
        await expect(ui.totals).toBeVisible();
        for (const [name, tile] of Object.entries(ui.tiles)) {
          await expect(tile.card, 'a tile reads its label with its value').toContainText(
            reportCopy.tiles[name as keyof typeof reportCopy.tiles]);
          await expect(tile.value).toHaveText(/\d/);
        }
        await expect(ui.download).toHaveAccessibleName(reportCopy.download);
        const decorative = await ui.download.evaluate((button) => [...button.querySelectorAll('svg, img')]
          .every((icon) => icon.getAttribute('aria-hidden') === 'true' || icon.getAttribute('alt') === ''));
        expect(decorative, 'an icon in the button is hidden from assistive technology').toBe(true);
        await ui.refresh.focus();
        await page.keyboard.press('Tab');
        await expect(ui.download, 'Download CSV follows Refresh').toBeFocused();
        await page.keyboard.press('Tab');
        await expect(ui.preset('TODAY'), 'the first preset follows').toBeFocused();
      });

      await test.step('the focus ring is amber; Enter and Space operate the presets and aria-pressed follows', async () => {
        await openReports(page);
        await tabTo(page, ui.download, 8);
        expect(await outlineColour(ui.download), 'amber focus ring').toBe(accent);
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

      await test.step('under Custom, From, To and Show are labelled and reached in order; an invalid Show focuses the error field', async () => {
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
        const requests = await reportRequestCount(page);
        expect(requests, 'positive control: the counter saw the reads of this document').toBeGreaterThan(0);
        await page.keyboard.press('Enter');
        await expect(ui.problem(reportCopy.problems.order)).toBeVisible();
        const id = await ui.problem(reportCopy.problems.order).getAttribute('id');
        await expect(page.locator(':focus'), 'focus moves to a field with the error')
          .toHaveAttribute('aria-describedby', new RegExp(`(^|\\s)${id}(\\s|$)`));
        await expect(page.locator(':focus')).toHaveAttribute('type', 'date');
        expect(await reportRequestCount(page), 'an invalid range sends nothing').toBe(requests);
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

      await test.step('Enter and Space each download one file equal to the tiles, and focus returns to the button', async () => {
        await openReports(page);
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

      await test.step('a failed refresh is a polite status; a denied read is an alert', async () => {
        await openReports(page);
        const stopError = await failReads(page, 500);
        await ui.refresh.click();
        await expect(ui.refreshAlert).toContainText(loosely('Couldn\'t refresh.'));
        await expect(ui.alert, 'not a danger alert').toHaveCount(0);
        await expectTargets([ui.retry]);
        await stopError();
        const stopDenied = await failReads(page, 403);
        await ui.retry.click();
        await expect(ui.alert).toContainText(loosely(reportCopy.denied));
        await stopDenied();
      });

      await test.step('a failed first load is an alert that takes focus, with a 44 px Retry', async () => {
        const stop = await failReads(page, 503);
        await settledGoto(page, reportRoutes.page);
        await expect(ui.alert).toContainText(loosely(reportCopy.loadFailed));
        await expect(ui.alert, 'focus moves to the alert').toBeFocused();
        await expectTargets([ui.retry]);
        await stop();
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

test('E2E-50-22 reports fit at 375, 768 and 1280 px and at 200 % text, also with 11-digit amounts and a failed download',
  { tag: ['@t50', '@t51', '@compat'] }, async ({ browser }) => {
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
        await test.step(`${width} px: figures, head buttons, custom-range errors and the failure alerts`, async () => {
          await openReports(page);
          await expectNoOverflow(page, 'the figures, the button and Refresh');
          await expectFiguresReadable('the figures');
          await expect(ui.download).toBeVisible();
          await expectTargets([ui.download, ui.refresh]);
          const stopExport = await failExports(page, 500);
          await ui.download.click();
          await expect(ui.downloadAlert).toBeVisible();
          await expectNoOverflow(page, 'the download failure alert');
          await stopExport();
          await ui.preset('custom').click();
          await ui.from.fill(dateOffset(today.today, -1));
          await ui.to.fill(dateOffset(today.today, -3));
          await ui.show.click();
          await expect(ui.problem(reportCopy.problems.order)).toBeVisible();
          await expectNoOverflow(page, 'the form with an error');
          const stopRefresh = await failReads(page, 500);
          await ui.refresh.click();
          await expect(ui.refreshAlert).toBeVisible();
          await expectNoOverflow(page, 'the refresh-failure alert');
          await stopRefresh();
          const stopLoad = await failReads(page, 503);
          await settledGoto(page, reportRoutes.page);
          await expect(ui.alert).toBeVisible();
          await expectNoOverflow(page, 'the first-load failure');
          await stopLoad();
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

      await test.step('1280 px: the five tiles are in one row; Refresh and Download CSV share the page-head row', async () => {
        await page.setViewportSize({ width: 1280, height: 900 });
        await openReports(page);
        const tops: number[] = [];
        for (const tile of Object.values(ui.tiles)) tops.push(Math.round((await tile.card.boundingBox())!.y));
        expect(new Set(tops).size, 'one row of tiles').toBe(1);
        await expectTargets([ui.download, ui.refresh]);
        const refresh = await ui.refresh.boundingBox();
        const download = await ui.download.boundingBox();
        if (!refresh || !download) throw new Error('Refresh and Download CSV must both be laid out at 1280 px');
        const centre = (box: { y: number; height: number }) => box.y + box.height / 2;
        expect(Math.abs(centre(refresh) - centre(download)), 'the two buttons are on one row').toBeLessThanOrEqual(4);
        expect(download.x, 'Download CSV is right of Refresh, without overlap').toBeGreaterThanOrEqual(refresh.x + refresh.width);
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
