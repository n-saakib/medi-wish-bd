import type { Page } from '@playwright/test';
import { ApiSession, apiStaff } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { collectionUi, openCollectionDetail } from './codCollectionSupport';
import { deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { dateOffset } from './discountSupport';
import { guestTrackingRoutes, trackingApi, expectOpened } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder } from './manualReviewSupport';
import { expectSame } from './orderHistorySupport';
import {
  dhakaDay, absentFromRefundsToSend, accountSender, approvedCustomer, approvedPayment, approvedRefund, collectedMoney, countRefundCommands,
  dhakaDateOf, expectedRecord, guestSender, isRefundRecordRequest, moveCollectionBack, openCustomerOrder, outboxRefundEvents, recordRefundUi,
  recordedPayment, recordedRefund, recordedRows, refundCopy, refundDateLabel, refundEventCounts, refundRequestUi, refundRows,
  refundableOrder, refundedCustomer, seedRecordProducts, showRefundToSendRow, syntheticRefundNote, syntheticRefundReference,
  trackWithRefund, reloadGuestOrder,
} from './refundSupport';
import { formatDateTime } from './accountRecoverySupport';
import { orderEventCounts, orderVersion, queueUi, staffDetailResponseWhere, staffOrderRoutes } from './staffOrdersSupport';
import { registerThroughApi } from './support';
import { apiUrl, frontendUrl } from './testApi';

/**
 * Ticket 36 T5 page specs (E2E-36-01…03): a Moderator records the Refund an approval led to from the Refunds to send
 * tab, and the Customer and guest read it, in the browser against the real jar, PostgreSQL and the built Next server.
 * Staff queues are global, so each test names its Orders by Tracking Number and shows a row on the page `findRefundToSend`
 * reports; each DeliveryPerson is fresh. No Tracking Number, Order id, password, amount, reference or note is written to a
 * title or message. No bare `page.reload()` or `page.goto()`: the page objects and `settledGoto` wait for the network first.
 *
 * Written test-first on 2026-12-14. Before the feature each test fails at its first positive control: the record route
 * answers 404, the tab is unknown and the pages have no **Record refund sent**.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t36', '@t36-T5', ...extra] });

test.describe('E2E-36-01 record from Refunds to send', () => {
  // Dates are asserted in the Dhaka calendar while the browser runs in Los Angeles (as accountOrdersPages.spec.ts).
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('E2E-36-01 M records 200.00 dated yesterday from Refunds to send; it persists after a reload; K sees "Refunded"',
    t5('@cross-26-36', '@cross-33-36', '@cross-34-36', '@cross-35-36', '@cross-42-36'),
    async ({ browser, actors, api }) => {
      test.setTimeout(420_000);
      const day = dhakaDay();
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Refund record journey');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      const a = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
      const payable = a.amount;
      const collectedOn = moveCollectionBack(a.trackingNumber, 3);
      const today = day.today;
      const yesterday = dateOffset(today, -1);
      const approval = await approvedRefund(mSession, m.user.username, accountSender(kSession), a, a, { amount: '200.00' });
      const reference = syntheticRefundReference();
      const before = {
        money: collectedMoney(a.trackingNumber), version: orderVersion(a.trackingNumber), events: orderEventCounts(a.trackingNumber),
      };
      const kPage = await userContext(browser, k, null);
      const ui = refundRequestUi(kPage.page);
      const record = recordRefundUi(m.page);
      const commands = countRefundCommands(m.page);
      try {
        for (const page of [m.page, kPage.page]) {
          expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'the browser runs in Los Angeles')
            .toBe('America/Los_Angeles');
        }
        await test.step('K opens the Order before the record: "approved, not sent yet", the Paid row, no Refunded row, no button', async () => {
          await openCustomerOrder(kPage.page, a, approvedCustomer(payable, approval));
          await expect(ui.chipApproved('200.00')).toBeVisible();
          await ui.expectPaid(payable);
          await ui.expectNoRefundedRow();
          await expect(ui.requestButton).toHaveCount(0);
        });

        const queue = queueUi(m.page);
        await test.step('M selects Refunds to send, shows the Order on the page the API reports and opens it: Record refund sent', async () => {
          await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
          await queue.selectTab('REFUNDS_TO_SEND');
          await expect(queue.caption).toHaveText(refundCopy.tabToSendCaption);
          await showRefundToSendRow(m.page, mSession, a.trackingNumber);
          const opened = staffDetailResponseWhere(m.page);
          await queue.rowLink(a.trackingNumber).click();
          await opened;
          await expect(record.recordButton).toBeVisible();
          await expect(record.recordButton, 'Record refund sent is the primary action').toHaveClass(/btn-primary/);
          await expect(record.evidence('200.00', refundDateLabel(yesterday), m.user.username, reference)).toHaveCount(0);
          await expect(record.staff.refundChip(refundCopy.chipApprovedStaff)).toBeVisible();
        });

        await test.step('the dialog is prefilled: 200.00, today, min the collection date, max today, "Up to", the final line and no rest-closes line', async () => {
          await record.open();
          await expect(record.summary('200.00', m.user.username, formatDateTime(approval.decidedAt))).toBeVisible();
          await expect(record.amount).toHaveValue('200.00');
          await expect(record.date).toHaveValue(today);
          await expect(record.date).toHaveAttribute('min', collectedOn);
          await expect(record.date).toHaveAttribute('max', today);
          await expect(record.hint(refundCopy.upTo('200.00'))).toBeVisible();
          await expect(record.referenceHint).toBeVisible();
          await expect(record.finalLine).toBeVisible();
          await expect(record.anyRestCloses, 'the whole approval is recorded: nothing closes').toHaveCount(0);
          await expect(record.reference).toHaveValue('');
          await expect(record.anyPrimary, 'no reference yet').toBeDisabled();
        });

        await test.step('M dates the money yesterday, types the reference and presses "Record ৳200.00 sent": notice, figures, evidence line', async () => {
          await record.fill({ date: yesterday, reference });
          await expect(record.primary('200.00')).toBeEnabled();
          const answer = await record.press('200.00');
          expect(answer.status(), 'the record is accepted').toBe(200);
          expect(answer.headers()['cache-control'] ?? '', 'the answer is no-store').toMatch(/no-store/);
          expect(JSON.parse(answer.request().postData() ?? 'null'), 'the request body is exactly the five keys').toEqual({
            version: before.version, amount: '200.00', refundedOn: yesterday, reference, note: null,
          });
          await expect(record.dialog).toBeHidden();
          await expect(record.recordedNotice).toBeVisible();
          await expect.poll(() => commands.sent('record'), 'one record request').toBe(1);
        });

        const recorded = await test.step('the detail shows the Refund: totals, the "Refunded" chip, the evidence line, no button, the Void line', async () => {
          const result = expectedRecord(approval, m.user.username, { amount: '200.00', refundedOn: yesterday, reference });
          await expectRecordedDetail(m.page, record, m.user.username, reference, yesterday);
          return result;
        });

        await test.step('after a reload the same; the Order is gone from Refunds to send', async () => {
          await openCollectionDetail(m.page, a, recordedPayment(payable, recorded), { reload: true });
          await expectRecordedDetail(m.page, record, m.user.username, reference, yesterday);
          expect(await absentFromRefundsToSend(mSession, a.trackingNumber), 'recorded: A is not under Refunds to send').toBe(true);
        });

        await test.step('K reloads: "Refunded · ৳200.00", "Sent on yesterday", the Refunded row, Request a refund; no evidence or staff name', async () => {
          await openCustomerOrder(kPage.page, a, refundedCustomer(payable, recorded, approval.reason));
          await expect(ui.chipRefunded('200.00')).toBeVisible();
          await expect(ui.sentOn(refundDateLabel(yesterday))).toBeVisible();
          await ui.expectRefundedRow('200.00');
          await ui.expectPaid(payable);
          await expect(ui.requestButton).toBeVisible();
          await expect(ui.chipApproved('200.00'), 'no longer "not sent yet"').toHaveCount(0);
          for (const text of [reference, m.user.username]) {
            expect(await ui.main.innerText().then((page) => page.includes(text)), 'the customer view holds no evidence').toBe(false);
          }
        });

        await test.step('the database holds one Refund dated yesterday, recorded today, one notice, version + 1; the collected money is unchanged', async () => {
          const rows = recordedRows(a.trackingNumber);
          expect(rows.length === 1 && rows[0].amount === '200.00' && rows[0].refundedOn === yesterday
            && dhakaDateOf(rows[0].recordedAt) === today && rows[0].recordedBy === m.user.username,
          'one Refund of 200.00 dated yesterday and recorded today by M').toBe(true);
          expect(orderVersion(a.trackingNumber), 'the record bumped the version once').toBe(before.version + 1);
          expectSame(refundEventCounts(a.trackingNumber), { REFUND_APPROVED: 1, REFUND_COMPLETED: 1, REFUND_REQUESTED: 1 }, 'one notice per step');
          expectSame(orderEventCounts(a.trackingNumber), { ...before.events, REFUND_COMPLETED: 1 }, 'no other notice was written');
          expectSame(collectedMoney(a.trackingNumber), before.money, 'the collected money is unchanged (R1)');
          expect(outboxRefundEvents(a.trackingNumber).filter((event) => event.type === 'REFUND_COMPLETED').length,
            'one completed notice').toBe(1);
        });
      } finally {
        await kPage.context.close();
        await m.context.close();
        day.assertSameDay();
      }
    });
});

/** What the staff detail shows once 200.00 is recorded against a 1,040.00 collection: totals, chip, evidence, no button, Void line. */
async function expectRecordedDetail(page: Page, record: ReturnType<typeof recordRefundUi>, actor: string, reference: string, refundedOn: string) {
  await record.staff.expectTotals({ completed: '200.00', open: '0.00', refundable: '840.00' });
  await expect(record.refundedChip).toBeVisible();
  await expect(record.evidence('200.00', refundDateLabel(refundedOn), actor, reference)).toBeVisible();
  await expect(record.anyRecord, 'nothing is left to record').toHaveCount(0);
  await collectionUi(page).openPayment();
  await expect(record.staff.refundedVoidLine).toBeVisible();
  await expect(record.staff.voidButton, 'a Refund blocks voiding the cash').toHaveCount(0);
}

test.describe('E2E-36-02 second cycle', () => {
  test('E2E-36-02 K asks again, A approves 300.00 and M records 250.00 with a note; the rest closes; K and the guest see "Refunded"',
    t5('@cross-30-36', '@cross-35-36'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(480_000);
      const day = dhakaDay();
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Refund record second cycle');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      const adm = await apiStaff(api, 'ADMIN');
      const today = day.today;
      const firstReference = syntheticRefundReference();
      const secondReference = syntheticRefundReference();
      const note = syntheticRefundNote();
      const guestFirstReference = syntheticRefundReference();
      const guestReference = syntheticRefundReference();
      const guestNote = syntheticRefundNote();
      const a = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
      const payable = a.amount;
      const g = await guestReviewOrder(playwright, 'plain', products);
      const gCollected = await refundableOrder(mSession, g, d1);
      const guestApi = await playwright.request.newContext({ baseURL: apiUrl });
      let accountState!: Awaited<ReturnType<typeof approvedRefund>>;
      let accountFirst!: Awaited<ReturnType<typeof recordedRefund>>;
      let guestState!: Awaited<ReturnType<typeof approvedRefund>>;
      let guestFirst!: Awaited<ReturnType<typeof recordedRefund>>;
      const kPage = await userContext(browser, k, null);
      const guestContext = await browser.newContext({ baseURL: frontendUrl });
      const gPage = await guestContext.newPage();
      const ui = refundRequestUi(kPage.page);
      const guestUi = refundRequestUi(gPage);
      const record = recordRefundUi(m.page);
      try {
        await test.step('setup by API: each Order has 200.00 refunded; K and the guest asked again and A approved 300.00', async () => {
          const first = await approvedRefund(mSession, m.user.username, accountSender(kSession), a, a, { amount: '200.00' });
          accountFirst = await recordedRefund(mSession, m.user.username, a, first,
            { amount: '200.00', refundedOn: today, reference: firstReference });
          accountState = await approvedRefund(adm.session, adm.user.username, accountSender(kSession), a, a,
            { amount: '300.00', earlier: accountFirst.entries });
          await expectOpened(await trackingApi(guestApi).lookup({ trackingNumber: g.trackingNumber, password: g.password }));
          const gFirst = await approvedRefund(mSession, m.user.username, guestSender(guestApi), g, gCollected, { amount: '200.00' });
          guestFirst = await recordedRefund(mSession, m.user.username, gCollected, gFirst,
            { amount: '200.00', refundedOn: today, reference: guestFirstReference });
          guestState = await approvedRefund(adm.session, adm.user.username, guestSender(guestApi), g, gCollected,
            { amount: '300.00', earlier: guestFirst.entries });
        });

        await test.step('K reloads: the Refunded row 200.00, "approved, not sent yet" for 300.00 and no Request a refund', async () => {
          await openCustomerOrder(kPage.page, a, approvedCustomer(payable, accountState));
          await ui.expectRefundedRow('200.00');
          await expect(ui.chipApproved('300.00')).toBeVisible();
          await expect(ui.requestButton).toHaveCount(0);
        });

        await test.step('M opens the detail: Completed 200.00, Open 300.00, Refundable 540.00, the earlier entry in details, the refunded Void line', async () => {
          await openCollectionDetail(m.page, a, approvedPayment(accountState));
          await record.staff.expectTotals({ completed: '200.00', open: '300.00', refundable: '540.00' });
          await expect(record.staff.earlierRequests(1)).toBeVisible();
          await collectionUi(m.page).openPayment();
          await expect(record.staff.refundedVoidLine).toBeVisible();
        });

        await test.step('M records 250.00: the rest-closes line appears only below 300.00 and the note becomes required', async () => {
          await record.open();
          await expect(record.amount).toHaveValue('300.00');
          await expect(record.anyRestCloses, 'the whole approval: nothing closes').toHaveCount(0);
          await record.fill({ amount: '250.00', reference: secondReference });
          await expect(record.restCloses('50.00')).toBeVisible();
          await expect(record.primary('250.00'), 'a short record needs a note').toBeDisabled();
          await record.note.fill(note);
          await expect(record.primary('250.00')).toBeEnabled();
          const answer = await record.press('250.00');
          expect(answer.status(), 'the short record is accepted').toBe(200);
          expect(JSON.parse(answer.request().postData() ?? 'null').note === note, 'the request carries the note').toBe(true);
          await expect(record.dialog).toBeHidden();
          await expect(record.recordedNotice).toBeVisible();
        });

        const recorded = await test.step('the detail: Completed 450.00, Open 0.00, Refundable 590.00, both entries Refunded, the earlier one in details', async () => {
          const result = expectedRecord(accountState, m.user.username,
            { amount: '250.00', refundedOn: today, reference: secondReference, note });
          expect(result.refunded === '450.00' && result.refundable === '590.00', 'R is 450.00, refundable 590.00').toBe(true);
          await record.staff.expectTotals({ completed: '450.00', open: '0.00', refundable: '590.00' });
          await expect(record.evidence('250.00', refundDateLabel(today), m.user.username, secondReference)).toBeVisible();
          await expect(record.staff.earlierRequests(1)).toBeVisible();
          await expect(record.anyRecord).toHaveCount(0);
          await openCollectionDetail(m.page, a, recordedPayment(payable, result), { reload: true });
          return result;
        });

        await test.step('K reloads: "Refunded · ৳250.00", "Sent on", the Refunded row 450.00, Request a refund; no evidence or staff data', async () => {
          await openCustomerOrder(kPage.page, a, refundedCustomer(payable, recorded, accountState.reason));
          await expect(ui.chipRefunded('250.00')).toBeVisible();
          await expect(ui.sentOn(refundDateLabel(today))).toBeVisible();
          await ui.expectRefundedRow('450.00');
          await expect(ui.requestButton).toBeVisible();
          const text = await ui.main.innerText();
          expect([secondReference, note, m.user.username, adm.user.username].some((value) => text.includes(value)),
            'the customer view holds no evidence or staff name').toBe(false);
        });

        await test.step('the guest: M records 250.00 with a note by API; the tracking view says "Refunded", the button is back, no evidence', async () => {
          const guestRecorded = await recordedRefund(mSession, m.user.username, gCollected, guestState,
            { amount: '250.00', refundedOn: today, reference: guestReference, note: guestNote });
          const expectNoGuestEvidence = async (when: string) => {
            const text = await guestUi.main.innerText();
            expect([guestFirstReference, guestReference, guestNote, m.user.username, adm.user.username]
              .some((value) => text.includes(value)), `the guest view holds no evidence or staff name ${when}`).toBe(false);
          };
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          await trackWithRefund(gPage, g, refundedCustomer(payable, guestRecorded, guestState.reason));
          await expect(guestUi.chipRefunded('250.00')).toBeVisible();
          await expect(guestUi.sentOn(refundDateLabel(today))).toBeVisible();
          await guestUi.expectRefundedRow('450.00');
          await expect(guestUi.requestButton).toBeVisible();
          await expectNoGuestEvidence('after tracking');
          await reloadGuestOrder(gPage, g, refundedCustomer(payable, guestRecorded, guestState.reason));
          await expect(guestUi.chipRefunded('250.00')).toBeVisible();
          await expectNoGuestEvidence('after a reload');
          expect(refundRows(g.trackingNumber).map((row) => row.state), 'two completed requests').toEqual(['COMPLETED', 'COMPLETED']);
          expect(recordedRows(g.trackingNumber).map((row) => row.amount), 'two Refunds').toEqual(['200.00', '250.00']);
        });
      } finally {
        await guestApi.dispose();
        await guestContext.close();
        await kPage.context.close();
        await m.context.close();
        day.assertSameDay();
      }
    });
});

test.describe('E2E-36-03 invalid input and a stale page', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('E2E-36-03 one invalid field at a time sends nothing; a record made by A makes M\'s press stale: the alert, one Refund',
    t5('@cross-34-36'), async ({ browser, actors, api }) => {
      test.setTimeout(420_000);
      const day = dhakaDay();
      const admin = await actors('admin');
      const products = await seedRecordProducts(admin, 'Refund record invalid input');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const kSession = await ApiSession.signIn(k);
      const adm = await apiStaff(api, 'ADMIN');
      const a = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
      const payable = a.amount;
      moveCollectionBack(a.trackingNumber, 3);
      const today = day.today;
      const approval = await approvedRefund(mSession, m.user.username, accountSender(kSession), a, a, { amount: '300.00' });
      const record = recordRefundUi(m.page);
      const commands = countRefundCommands(m.page);
      const posts: string[] = [];
      m.page.on('request', (request) => {
        if (isRefundRecordRequest(new URL(request.url()), request.method())) posts.push(request.method());
      });
      try {
        expect(await m.page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'the browser runs in Los Angeles')
          .toBe('America/Los_Angeles');
        await test.step('M opens the approved Order and the dialog with a valid reference', async () => {
          await openCollectionDetail(m.page, a, approvedPayment(approval));
          await record.open();
          await record.fill({ reference: syntheticRefundReference() });
          await expect(record.primary('300.00')).toBeEnabled();
        });

        await test.step('(a1) amount 300.01: an inline error linked by aria-describedby; the primary is disabled', async () => {
          await record.amount.fill('300.01');
          await record.fieldAlert(record.amount, 'amount above the approval');
          await expect(record.anyPrimary).toBeDisabled();
          await record.amount.fill('300.00');
          await expect(record.alerts, 'a valid amount clears the error').toHaveCount(0);
        });

        await test.step('(a2) a date after today: an inline error; the primary is disabled', async () => {
          await record.date.fill(dateOffset(today, 2));
          await record.fieldAlert(record.date, 'date after today');
          await expect(record.anyPrimary).toBeDisabled();
          await record.date.fill(today);
          await expect(record.alerts, 'a valid date clears the error').toHaveCount(0);
        });

        await test.step('(a3) an emptied reference: the primary is disabled', async () => {
          const reference = await record.reference.inputValue();
          await record.reference.fill('');
          await expect(record.anyPrimary).toBeDisabled();
          await record.reference.fill(reference);
          await expect(record.primary('300.00')).toBeEnabled();
        });

        await test.step('(a4) 250.00 with an empty note: the primary is disabled (E2E-36-02 types the note)', async () => {
          await record.amount.fill('250.00');
          await expect(record.restCloses('50.00')).toBeVisible();
          await expect(record.anyPrimary).toBeDisabled();
          await record.amount.fill('300.00');
        });

        await test.step('Escape closes the dialog; no record request was sent', async () => {
          await m.page.keyboard.press('Escape');
          await expect(record.dialog).toBeHidden();
          expect(commands.sent('record'), 'zero record requests').toBe(0);
          expect(posts, 'no record POST left the page').toEqual([]);
          expect(recordedRows(a.trackingNumber).length, 'nothing recorded').toBe(0);
        });

        await test.step('(b) M reopens the dialog with valid 100.00 and a note; A records 100.00 by API; M presses: 409, the stale alert, A\'s Refund', async () => {
          await record.open();
          await record.fill({ amount: '100.00', reference: syntheticRefundReference(), note: syntheticRefundNote() });
          const recorded = await recordedRefund(adm.session, adm.user.username, a, approval,
            { amount: '100.00', refundedOn: today, reference: syntheticRefundReference(), note: syntheticRefundNote() });
          const answer = await record.press('100.00');
          expect(answer.status(), 'the stale press is refused').toBe(409);
          await expect(record.staff.stale).toBeVisible();
          await expect(record.dialog).toBeHidden();
          await expect(record.refundedChip).toBeVisible();
          await expect(record.anyRecord, 'the approval is recorded: no button').toHaveCount(0);
          await expect(record.anyEvidence.first()).toContainText(adm.user.username);
          expect(recordedRows(a.trackingNumber).length, 'one Refund, A\'s').toBe(1);
          await openCollectionDetail(m.page, a, recordedPayment(payable, recorded), { reload: true });
        });

        await test.step('(c) after a reload the same; still one Refund', async () => {
          await expect(record.refundedChip).toBeVisible();
          await expect(record.anyRecord).toHaveCount(0);
          expect(recordedRows(a.trackingNumber).map((row) => [row.amount, row.recordedBy]), 'one Refund, by A')
            .toEqual([['100.00', adm.user.username]]);
        });
      } finally {
        await m.context.close();
        day.assertSameDay();
      }
    });
});
