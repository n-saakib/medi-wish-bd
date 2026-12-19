import type { Page } from '@playwright/test';
import { recordPage } from './accountRecoverySupport';
import { ApiSession, apiStaff, expectError } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { accountCartApi, loadWithAccountCart, signInWithCart, test } from './cartSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, orderIdOf, placementResponseWhere, ready,
  syntheticRecipient,
} from './checkoutSupport';
import {
  collectionApi, collectionUi, moneyTimes, openCollectionDetail, recordBody, voidBody, type CollectedOrder,
} from './codCollectionSupport';
import { deliveredOrder } from './deliveryOutcomeSupport';
import { answeredWhere, deliveryPerson, settledGoto } from './dispatchSupport';
import { dateOffset } from './discountSupport';
import { guestReviewOrder, plainOrder, type FixtureOrder } from './manualReviewSupport';
import { encodedForms } from './profileSupport';
import {
  accountSender, approvedRefund, dhakaDay, recordOrderTotal, recordRefundUi, recordedRefund, seedRecordProducts,
  refundedPaymentExpectation, syntheticRefundReference,
} from './refundSupport';
import {
  captureReports, choosePreset, collectedOn, dhakaInstant, displayFigures, emptyReportDays, expectedDelta, figuresOf, isReportRead,
  installReportRequestCounter, lastFullWeek, moveDeliveredTo, openReports, presetDates, pressRefresh, readOnlyExclusions,
  reloadReports, reportApi, reportCopy, reportDelta, reportRequestCount, reportRoutes, reportUi, shiftOrderTo, showRange,
  textOf, tileTexts, type ReportBody, type ReportFigures,
} from './reportsSupport';
import { orderVersion, storedOrderOf } from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { tableFingerprints } from './testApi';

/**
 * Ticket 50 T5 page specs (E2E-50-01 to 06): a staff User reads the dated Orders, collections, Refunds and Net
 * Collections of a range on Reports in the browser against the real jar, PostgreSQL and the built Next server. One schema
 * is shared by every Playwright run, so a case asserts DELTAS of the API figures (read before and after its fixtures) and
 * only E2E-50-06 asks for absolute figures, on days `emptyReportDays` found empty. Past dates are made by SQL on the
 * Order's own history (`shiftOrderTo`, `moveDeliveredTo`); collections and Refunds are then recorded through the pages or the
 * API with past dates. No Tracking Number, id, password, amount, reference or recipient is written to a title or message.
 * No bare `page.reload()` or `page.goto()`: the helpers wait for the network first.
 *
 * Written test-first on 2026-12-16. Before the feature each test fails at its first positive control: the Reports page and
 * the report route do not exist.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t50', '@t50-T5', ...extra] });

const P = recordOrderTotal;

type Range = { from: string; to: string };
const day = (date: string): Range => ({ from: date, to: date });

/** The API read of every range, keyed by `from..to`. */
async function readRanges(reader: ReturnType<typeof reportApi>, ranges: Range[]): Promise<Map<string, ReportBody>> {
  const bodies = new Map<string, ReportBody>();
  for (const range of ranges) bodies.set(`${range.from}..${range.to}`, await reader.read(range));
  return bodies;
}
const keyOf = (range: Range) => `${range.from}..${range.to}`;

/** Asserts the page shows the API's own figures for `range` and returns them. */
async function expectPageEqualsApi(page: Page, reader: ReturnType<typeof reportApi>, range: Range, shown: ReportBody):
  Promise<ReportBody> {
  const api = await reader.read(range);
  expect(figuresOf(shown), `the page and the API agree on ${range.from} to ${range.to}`).toEqual(figuresOf(api));
  await reportUi(page).expectShows(figuresOf(api), range);
  return api;
}

test.describe('E2E-50-01 I1 in the browser', () => {
  test('E2E-50-01 P placed Monday, collected Tuesday and refunded Friday shows on each day, in the range and after a reload',
    t5('@regression', '@cross-25-50', '@cross-35-50', '@cross-36-50', '@cross-41-50', '@cross-42-50'),
    async ({ page, browser, actors, api }) => {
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
          await fillRecipient(ui, syntheticRecipient());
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
        const fingerprints = tableFingerprints(readOnlyExclusions);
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
        const net = expectations[3][2].netCollections;
        expect(net, 'Friday is a negative relative net').toBe(`-${P}`);

        await test.step('after a reload the page is back on Last 30 days with the API\'s figures and no query in the URL', async () => {
          const reloaded = await reloadReports(m.page, { period: 'LAST_30_DAYS' });
          expect(new URL(m.page.url()).search, 'the range is not kept in the URL').toBe('');
          await expect(ui.preset('LAST_30_DAYS')).toHaveAttribute('aria-pressed', 'true');
          const api = await reader.read({ period: 'LAST_30_DAYS' });
          expect(figuresOf(reloaded.body)).toEqual(figuresOf(api));
          await ui.expectShows(figuresOf(api), presetDates('LAST_30_DAYS', today.today));
          await expect(ui.dataAsOf).toBeVisible();
        });

        expect(tableFingerprints(readOnlyExclusions), 'no report read changed a table').toEqual(fingerprints);
        await capture.settled();
        await recorded.settled();
        const reads = recorded.calls.filter((call) => call.path === reportRoutes.summary);
        expect(reads.length > 0, 'the page read the report').toBe(true);
        expect(reads.every((call) => call.method === 'GET' && [200, 401].includes(call.status ?? 0)), 'only accepted GET reads').toBe(true);
        await customer.settled();
        expect(customer.calls.filter((call) => call.path === reportRoutes.summary), 'K never reads the report').toEqual([]);
        for (const message of [...customer.console, ...recorded.console]) {
          expect(message, 'no console names the Order').not.toContain(p.trackingNumber);
        }
      } finally {
        await m.context.close();
        await mSession.dispose();
        await kSession.dispose();
        today.assertSameDay();
      }
    });
});

test.describe('E2E-50-02 presets', () => {
  test('E2E-50-02 Today, Last 7 days and Last 30 days send their period names and match the API',
    t5(), async ({ browser }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const reader = reportApi(mSession);
      const capture = captureReports(m.page);
      const ui = reportUi(m.page);
      try {
        await test.step('the first read is Last 30 days and it is selected', async () => {
          const first = await openReports(m.page);
          expect(new URL(first.url()).search).toBe('?period=LAST_30_DAYS');
          for (const name of ['TODAY', 'LAST_7_DAYS'] as const) await expect(ui.preset(name)).toHaveAttribute('aria-pressed', 'false');
          await expect(ui.preset('LAST_30_DAYS')).toHaveAttribute('aria-pressed', 'true');
          await expect(ui.from, 'From and To exist only under Custom').toHaveCount(0);
          await expect(ui.to).toHaveCount(0);
        });
        for (const name of ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS'] as const) {
          await test.step(`${name}: the request carries the name, the echo is the inclusive Dhaka range and the tiles equal the API`, async () => {
            const shown = await choosePreset(m.page, name);
            const range = presetDates(name, today.today);
            expect(shown.query, 'no client-computed dates').toBe(`?period=${name}`);
            expect({ from: shown.body.from, to: shown.body.to }).toEqual(range);
            await expect(ui.preset(name)).toHaveAttribute('aria-pressed', 'true');
            for (const other of ['TODAY', 'LAST_7_DAYS', 'LAST_30_DAYS'] as const) {
              if (other !== name) await expect(ui.preset(other)).toHaveAttribute('aria-pressed', 'false');
            }
            const apiBody = await reader.read({ period: name });
            expect(figuresOf(shown.body)).toEqual(figuresOf(apiBody));
            await ui.expectShows(figuresOf(apiBody), range);
          });
        }
        expect(capture.entries.every((entry) => entry.cacheControl.includes('no-store')), 'every answer is no-store').toBe(true);
      } finally {
        await m.context.close();
        await mSession.dispose();
        today.assertSameDay();
      }
    });
});

test.describe('E2E-50-03 an invalid custom range', () => {
  test('E2E-50-03 each invalid range shows its inline error and sends nothing; the API refuses the same; a reload is back on Last 30 days',
    t5(), async ({ browser }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const reader = reportApi(mSession);
      const ui = reportUi(m.page);
      try {
        await installReportRequestCounter(m.page);
        await openReports(m.page);
        const capture = captureReports(m.page);
        const shownBefore = await tileTexts(m.page);
        const echoBefore = await textOf(ui.echo);
        const requests = await reportRequestCount(m.page);

        /** Nothing was requested and the figures and the echoed line are untouched. */
        const expectUntouched = async () => {
          expect(await reportRequestCount(m.page), 'no report request was sent').toBe(requests);
          expect(await tileTexts(m.page), 'the previous figures stay').toEqual(shownBefore);
          expect(await textOf(ui.echo), 'the echoed range stays').toBe(echoBefore);
        };
        /** The error text is shown and the focused field is linked to it by `aria-describedby`. */
        const expectProblem = async (text: string) => {
          const problem = ui.problem(text);
          await expect(problem).toBeVisible();
          const id = await problem.getAttribute('id');
          expect(id, 'the error has an id').not.toBeNull();
          const focused = m.page.locator(':focus');
          await expect(focused, 'focus moved to a field with the error').toHaveAttribute('aria-describedby', new RegExp(`(^|\\s)${id}(\\s|$)`));
        };

        await test.step('pressing Custom alone opens the form prefilled from the shown range and sends nothing', async () => {
          await ui.preset('custom').click();
          await expect(ui.from).toHaveValue(presetDates('LAST_30_DAYS', today.today).from);
          await expect(ui.to).toHaveValue(presetDates('LAST_30_DAYS', today.today).to);
          await expectUntouched();
        });

        const cases: [string, string, string, string][] = [
          ['From empty', '', today.today, reportCopy.problems.choose],
          ['From after To', dateOffset(today.today, -1), dateOffset(today.today, -3), reportCopy.problems.order],
          ['To after today', dateOffset(today.today, -1), dateOffset(today.today, 1), reportCopy.problems.future],
          ['a 367-day span', dateOffset(today.today, -366), today.today, reportCopy.problems.length],
        ];
        for (const [name, from, to, text] of cases) {
          await test.step(`${name}: "${text}" with focus on the field, nothing sent`, async () => {
            await ui.from.fill(from);
            await ui.to.fill(to);
            await ui.show.click();
            await expectProblem(text);
            await expectUntouched();
          });
        }

        await test.step('the API refuses from after to and 2026-02-30 with the bounded 400; a valid range is accepted', async () => {
          await expectError(await reader.raw(`from=${dateOffset(today.today, -1)}&to=${dateOffset(today.today, -3)}`), 400, 'INVALID_REQUEST');
          await expectError(await reader.raw('from=2026-02-30&to=2026-03-01'), 400, 'INVALID_REQUEST');
          await reader.read({ from: dateOffset(today.today, -3), to: dateOffset(today.today, -1) });
        });

        await test.step('a valid range through the page is read, shown and clears the errors', async () => {
          const range = { from: dateOffset(today.today, -3), to: dateOffset(today.today, -1) };
          const valid = await showRange(m.page, range.from, range.to);
          await ui.expectShows(figuresOf(valid.body), range);
          for (const text of Object.values(reportCopy.problems)) await expect(ui.problem(text)).toHaveCount(0);
        });

        await test.step('after a reload the page is on Last 30 days with its figures, no error and no query in the URL', async () => {
          await capture.settled();
          const reloaded = await reloadReports(m.page, { period: 'LAST_30_DAYS' });
          await expect(ui.preset('LAST_30_DAYS')).toHaveAttribute('aria-pressed', 'true');
          for (const text of Object.values(reportCopy.problems)) await expect(ui.problem(text)).toHaveCount(0);
          expect(new URL(m.page.url()).search).toBe('');
          await ui.expectShows(figuresOf(reloaded.body));
        });

        await test.step('a browser clock one Dhaka day ahead passes the client check; the real server answers 400 and the page shows no totals', async () => {
          await m.page.clock.setFixedTime(new Date(Date.now() + 24 * 60 * 60 * 1000));
          await settledGoto(m.page, reportRoutes.page);
          await expect(ui.heading).toBeVisible();
          await expect(ui.tiles.orders.value).toBeVisible();
          const answered = answeredWhere(m.page, isReportRead);
          await ui.chooseRange(today.today, dateOffset(today.today, 1));
          expect((await answered).status(), 'the server refuses the date after its Dhaka today').toBe(400);
          await expect(ui.main.getByText(reportCopy.datesRejected, { exact: true })).toBeVisible();
          await expect(ui.totals, 'no totals in the server-400 state').toHaveCount(0);
        });
      } finally {
        await m.context.close();
        await mSession.dispose();
        today.assertSameDay();
      }
    });
});

test.describe('E2E-50-04 Admin and Moderator', () => {
  test('E2E-50-04 an Admin and a Moderator see the same read-only aggregates and none of the customers\' data',
    t5('@security', '@cross-08-50'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Report privacy');
      const k = await registerThroughApi(api);
      const recipients = [
        syntheticRecipient({ recipientName: 'Zeynab Quillfeather', mobile: '01712345098', addressLine: 'Quillfeather Lane 91' }),
        syntheticRecipient({ recipientName: 'Odalys Brightwater', mobile: '01898765021', addressLine: 'Brightwater Close 17' }),
      ];
      const m = await staffContext(browser, 'moderator');
      const a = await staffContext(browser, 'admin');
      const mSession = await ApiSession.signIn(m.user);
      try {
        const [fresh] = await emptyReportDays(mSession, 1);
        const range = day(fresh);
        const account = await plainOrder(api, k, products, recipients[0]);
        const guest = await guestReviewOrder(playwright, 'plain', products, recipients[1]);
        shiftOrderTo(account.trackingNumber, dhakaInstant(fresh, '10:00'));
        shiftOrderTo(guest.trackingNumber, dhakaInstant(fresh, '11:00'));
        const after = await reportApi(mSession).read(range);
        expect(figuresOf(after), 'the fresh day holds only the two Orders')
          .toEqual(expectedDelta({ orders: 2, original: `${Number(P) * 2}.00` }));

        const texts: Record<string, Record<string, string>> = {};
        for (const [name, staff] of [['moderator', m], ['admin', a]] as const) {
          await test.step(`${name} opens Reports on the fresh day; the page holds only range controls, Refresh and Download CSV`, async () => {
            await settledGoto(staff.page, '/staff');
            await expect(staff.page.getByRole('link', { name: reportCopy.link, exact: true }), 'the staff home links Reports').toBeVisible();
            await openReports(staff.page);
            const ui = reportUi(staff.page);
            const names = (await ui.controls.evaluateAll((controls) => controls.map((control) =>
              (control.getAttribute('aria-label') ?? control.textContent ?? '').trim())));
            for (const label of names) {
              expect([reportCopy.presets.TODAY, reportCopy.presets.LAST_7_DAYS, reportCopy.presets.LAST_30_DAYS,
                reportCopy.presets.custom, reportCopy.refresh, reportCopy.download],
              `control "${label}" is a range control, Refresh or Download CSV`).toContain(label);
            }
            await showRange(staff.page, fresh, fresh);
            await ui.expectShows(figuresOf(after), range);
            texts[name] = await tileTexts(staff.page);
            await expect(ui.main.locator('a[href]'), 'no link to an Order, customer, profile or export').toHaveCount(0);
            for (const absent of reportCopy.absent) await expect(ui.main.getByText(absent, { exact: false })).toHaveCount(0);
            const page = await staff.page.evaluate(() => `${document.title}\n${document.body.innerText}\n${location.href}`);
            for (const secret of [account.trackingNumber, guest.trackingNumber, ...recipients.flatMap((recipient) =>
              [recipient.recipientName, recipient.mobile, recipient.addressLine])]) {
              for (const form of encodedForms(secret)) expect(page, 'the page names no Order or customer').not.toContain(form);
            }
          });
        }
        expect(texts.admin, 'an Admin and a Moderator see the same figures').toEqual(texts.moderator);
        expect(texts.admin).toEqual({
          orders: displayFigures(figuresOf(after)).orders, original: displayFigures(figuresOf(after)).original,
          collected: displayFigures(figuresOf(after)).collected, refunded: displayFigures(figuresOf(after)).refunded,
          net: displayFigures(figuresOf(after)).net,
        });
      } finally {
        await m.context.close();
        await a.context.close();
        await mSession.dispose();
        today.assertSameDay();
      }
    });
});

test.describe('E2E-50-05 a corrected collection', () => {
  test('E2E-50-05 a collection of P x 10 on Thursday, voided and recorded at P on Tuesday, moves after Refresh',
    t5('@cross-42-50'), async ({ browser, actors, api }) => {
      test.setTimeout(420_000);
      const today = dhakaDay();
      const week = lastFullWeek(today.today);
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Report correction');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const a = await apiStaff(api, 'ADMIN');
      const reader = reportApi(mSession);
      const ranges = [{ from: week.mon, to: week.fri }, day(week.thu), day(week.tue)];
      const mistake = moneyTimes(P, 10);
      try {
        const p = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
        shiftOrderTo(p.trackingNumber, dhakaInstant(week.mon, '10:00'));
        const b0 = await readRanges(reader, ranges);
        const recordedMistake = await collectionApi(mSession).record(p.orderId, recordBody({
          version: orderVersion(p.trackingNumber), amount: mistake, collectedAt: dhakaInstant(week.thu, '09:00'),
          note: 'Synthetic: typed ten times the amount',
        }));
        expect(recordedMistake.status(), 'P x 10 is recorded').toBe(200);
        const b1 = await readRanges(reader, ranges);
        expect(reportDelta(figuresOf(b0.get(keyOf(ranges[0]))!), figuresOf(b1.get(keyOf(ranges[0]))!)).collected,
          'before: Collected includes P x 10').toBe(mistake);

        const ui = reportUi(m.page);
        await openReports(m.page);
        const capture = captureReports(m.page);
        const first = await showRange(m.page, week.mon, week.fri);
        await ui.expectShows(figuresOf(b1.get(keyOf(ranges[0]))!), ranges[0]);

        await test.step('A voids the collection and records P on Tuesday 14:00', async () => {
          const voided = await collectionApi(a.session).void(p.orderId,
            voidBody({ version: orderVersion(p.trackingNumber), reason: 'Synthetic: typed ten times the amount' }));
          expect(voided.status(), 'the void is accepted').toBe(200);
          const rerecorded = await collectionApi(a.session).record(p.orderId, recordBody({
            version: orderVersion(p.trackingNumber), amount: P, collectedAt: dhakaInstant(week.tue, '14:00'),
          }));
          expect(rerecorded.status(), 'P is recorded').toBe(200);
        });

        await test.step('M presses Refresh: the answered read is later and carries the corrected figures', async () => {
          const refreshed = await pressRefresh(m.page, { period: 'CUSTOM', from: week.mon, to: week.fri });
          expect(Date.parse(refreshed.body.asOf), 'asOf is strictly later').toBeGreaterThan(Date.parse(first.body.asOf));
          const b2 = await readRanges(reader, ranges);
          const weekDelta = reportDelta(figuresOf(b1.get(keyOf(ranges[0]))!), figuresOf(b2.get(keyOf(ranges[0]))!));
          expect(weekDelta.collected, 'Collected changes by P - P x 10').toBe(
            `-${(Number(mistake) - Number(P)).toFixed(2)}`);
          expect(figuresOf(refreshed.body)).toEqual(figuresOf(b2.get(keyOf(ranges[0]))!));
          await ui.expectShows(figuresOf(b2.get(keyOf(ranges[0]))!), ranges[0]);
          expect(reportDelta(figuresOf(b0.get(keyOf(ranges[1]))!), figuresOf(b2.get(keyOf(ranges[1]))!)), 'Thursday is back to its baseline')
            .toEqual(expectedDelta({}));
          expect(reportDelta(figuresOf(b0.get(keyOf(ranges[2]))!), figuresOf(b2.get(keyOf(ranges[2]))!)), 'Tuesday gained P')
            .toEqual(expectedDelta({ collected: P }));

          for (const range of [ranges[1], ranges[2]]) {
            const shown = await showRange(m.page, range.from, range.to);
            expect(figuresOf(shown.body)).toEqual(figuresOf(b2.get(keyOf(range))!));
            await ui.expectShows(figuresOf(b2.get(keyOf(range))!), range);
          }
        });
        expect(capture.entries.every((entry) => entry.cacheControl.includes('no-store')), 'every answer is no-store').toBe(true);
      } finally {
        await m.context.close();
        await mSession.dispose();
        await a.session.dispose();
        today.assertSameDay();
      }
    });
});

test.describe('E2E-50-06 a negative Net Collections', () => {
  test('E2E-50-06 a refund-only day shows a negative net with the minus as text and the not-a-loss line',
    t5('@cross-36-50'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const today = dhakaDay();
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Report negative');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      try {
        const [x, y] = await emptyReportDays(mSession, 2);
        const p = await plainOrder(api, k, products);
        const collected = await collectedOn(mSession, p, d1,
          { placed: dhakaInstant(x, '10:00'), delivered: dhakaInstant(x, '13:00'), collected: dhakaInstant(x, '14:00') },
          { actor: m.user.username });
        const dated = { ...p, placedAt: dhakaInstant(x, '10:00') };
        const approval = await approvedRefund(mSession, m.user.username, accountSender(kSession), dated, collected, { amount: P });
        await recordedRefund(mSession, m.user.username, collected, approval,
          { amount: P, refundedOn: y, reference: syntheticRefundReference() });

        const ui = reportUi(m.page);
        await openReports(m.page);
        await test.step('Y alone: no Orders, no collections, a 1,040.00 refund and a negative net shown with a minus', async () => {
          await showRange(m.page, y, y);
          await ui.expectShows({ ordersPlaced: 0, originalOrderValue: '0.00', collected: '0.00', refunded: P, netCollections: `-${P}` }, day(y));
          expect(await textOf(ui.tiles.net.value), 'the minus is text, not clamped').toMatch(/^−/);
          await expect(ui.tiles.net.hint).toHaveText(reportCopy.negativeHint);
        });
        await test.step('X to Y: the two days net to zero', async () => {
          await showRange(m.page, x, y);
          await ui.expectShows({ ordersPlaced: 1, originalOrderValue: P, collected: P, refunded: P, netCollections: '0.00' }, { from: x, to: y });
          await expect(ui.tiles.net.hint).toHaveText(reportCopy.hints.net);
        });
      } finally {
        await m.context.close();
        await mSession.dispose();
        await kSession.dispose();
        today.assertSameDay();
      }
    });
});
