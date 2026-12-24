import { readFileSync, statSync } from 'node:fs';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { loseFirstResponse, formatDateTime, recordPage, storedText } from './accountRecoverySupport';
import { ApiSession, apiStaff } from './apiSession';
import { expect, staffContext, tabTo } from './catalogSupport';
import { expectTargets, horizontalOverflow, test } from './cartSupport';
import { syntheticRecipient } from './checkoutSupport';
import { collectionUi, moneyDifference, openCollectionDetail } from './codCollectionSupport';
import { dateOffset } from './discountSupport';
import { deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { expectOpened, guestTrackingRoutes, trackingApi } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder } from './manualReviewSupport';
import { expectSame, holdsAny } from './orderHistorySupport';
import { accentColour, encodedForms } from './profileSupport';
import {
  type RecordedRefund, absentFromRefundsToSend, accountSender, approvedCustomer, approvedPayment, approvedRefund,
  collectedMoney, countRefundCommands, dhakaDateOf, dhakaDay, expectedRecord, guestSender, isRefundRecordRequest,
  logSecretAmount, markupRefundReference, moveCollectionBack, openCustomerOrder, outboxRefundEvents, pendingCustomer,
  recordedPayment, recordedRefund, recordedRows, recordRefundUi, refundableOrder, refundApi, refundCopy, refundDateLabel,
  refundedCustomer, refundedPaymentExpectation, refundEventCounts, refundRecordBody, refundRequestUi, refundRows,
  reloadGuestOrder, seedRecordProducts, showRefundToSendRow, staffRefundUi, syntheticRefundNote, syntheticRefundReason,
  syntheticRefundReference, trackWithRefund,
} from './refundSupport';
import {
  expectStaffError, orderEventCounts, orderVersion, queueUi, staffDetailResponseWhere, staffOrderRoutes,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, injection, watchForInjection } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, apiUrl, frontendUrl } from './testApi';

/**
 * Recording a Refund as sent against the real jar, PostgreSQL and the built Next server. Staff queues are global, so
 * each case names its Orders by Tracking Number; each DeliveryPerson is fresh. No Tracking Number, Order id, password,
 * recipient, amount, reference or note is written to a title or message. No bare `page.reload()` or `page.goto()`: the
 * page objects and `settledGoto` wait for the network first. Money is dated two days back where the log is scanned,
 * because the log's UTC times hold yesterday's Dhaka date from 00:00 to 06:00.
 */

/** `encodedForms` plus the JSON-escaped form, so markup is still found in an answer body or a log line. */
const scanForms = (value: string): string[] => [...encodedForms(value), JSON.stringify(value).slice(1, -1)];

/** The Order routes whose every answer is `no-store`. */
const orderAnswer = /^\/api\/(delivery\/orders|staff\/orders|user\/me\/orders|guest-orders)(\/|$)/;
const widths = [375, 1280] as const;

/** Records the path and `Cache-Control` of every Order answer any page of `contexts` receives. */
function recordOrderCaching(contexts: BrowserContext[]): { path: string; cacheControl: string | undefined }[] {
  const answers: { path: string; cacheControl: string | undefined }[] = [];
  for (const context of contexts) {
    context.on('response', (response) => {
      const url = new URL(response.url());
      if (response.request().method() === 'OPTIONS' || !orderAnswer.test(url.pathname)) return;
      answers.push({ path: url.pathname, cacheControl: response.headers()['cache-control'] });
    });
  }
  return answers;
}

/** Waits for the status line of `requestId` and returns the log since `offset`. */
async function logSince(offset: number, requestId: string): Promise<string> {
  let slice = '';
  await expect.poll(() => {
    slice = completeLogLines(readFileSync(apiLogPath).subarray(offset).toString('utf8'));
    return hasStatusLog(slice, requestId, 200);
  }, { message: 'the API log has the record status line', timeout: 10_000 }).toBe(true);
  return slice;
}

function outlineColour(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).outlineColor);
}

function focusInside(dialog: Locator): Promise<boolean> {
  return dialog.evaluate((element) => element.contains(document.activeElement));
}

async function expectFocusTrapped(page: Page, dialog: Locator, presses = 8): Promise<void> {
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let index = 0; index < presses; index += 1) {
      await page.keyboard.press(key);
      expect(await focusInside(dialog), `focus stays in the dialog after ${key}`).toBe(true);
    }
  }
}

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

test.describe('in a browser outside the Dhaka time zone', () => {
  // Dates are asserted in the Dhaka calendar while the browser runs in Los Angeles.
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('E2E-36-01 M records the money sent from Refunds to send; it persists and K sees it without the evidence', {
    tag: ['@t36', '@t36-T5', '@t36-T6', '@t36-T7', '@smoke', '@security', '@cross-03-36', '@cross-08-36', '@cross-26-36',
      '@cross-33-36', '@cross-34-36', '@cross-35-36', '@cross-42-36'],
  }, async ({ browser, actors, api }) => {
    test.setTimeout(480_000);
    const day = dhakaDay();
    const logOffset = statSync(apiLogPath).size;
    const admin = await actors('admin');
    const products = await seedRecordProducts(admin, 'Refund record journey');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(m.user);
    const kSession = await ApiSession.signIn(k);
    const ra = syntheticRecipient({ addressLine: `${injection.categoryName} Road 7` });
    const a = await refundableOrder(mSession, await plainOrder(api, k, products, ra), d1);
    const payable = logSecretAmount(a.amount);
    const collectedOn = moveCollectionBack(a.trackingNumber, 3);
    const today = day.today;
    const twoDaysBack = dateOffset(today, -2);
    const amount = logSecretAmount('386.17');
    const approval = await approvedRefund(mSession, m.user.username, accountSender(kSession), a, a, { amount });
    const approvedVersion = orderVersion(a.trackingNumber);
    const reference = markupRefundReference();
    const note = `${injection.categoryName}\nSecond line ${syntheticRefundNote()}`;
    const before = { money: collectedMoney(a.trackingNumber), events: orderEventCounts(a.trackingNumber) };
    const kPage = await userContext(browser, k, null);
    const ui = refundRequestUi(kPage.page);
    const record = recordRefundUi(m.page);
    const commands = countRefundCommands(m.page);
    const staffRecorded = recordPage(m.page);
    const customerRecorded = recordPage(kPage.page);
    const caching = recordOrderCaching([m.context, kPage.context]);
    const staffWatch = watchForInjection(m.page);
    const customerWatch = watchForInjection(kPage.page);
    const titles: string[] = [];
    const stored: string[] = [];
    const keep = async (seen: Page): Promise<void> => {
      titles.push(await seen.title());
      stored.push(await storedText(seen));
    };
    let requestId = '';
    let recorded!: RecordedRefund;
    try {
      for (const page of [m.page, kPage.page]) {
        expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'the browser runs in Los Angeles')
          .toBe('America/Los_Angeles');
      }
      await test.step('K opens the Order before the record: "approved, not sent yet", the Paid row, no Refunded row, no button', async () => {
        await openCustomerOrder(kPage.page, a, approvedCustomer(payable, approval));
        await expect(ui.chipApproved(amount)).toBeVisible();
        await ui.expectPaid(payable);
        await ui.expectNoRefundedRow();
        await expect(ui.requestButton).toHaveCount(0);
        await keep(kPage.page);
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
        await expect(record.evidence(amount, refundDateLabel(twoDaysBack), m.user.username, reference)).toHaveCount(0);
        await expect(record.staff.refundChip(refundCopy.chipApprovedStaff)).toBeVisible();
      });

      await test.step('the dialog is prefilled: the amount, today, min the collection date, max today, "Up to", the final line, no rest-closes line', async () => {
        await record.open();
        await expect(record.summary(amount, m.user.username, formatDateTime(approval.decidedAt))).toBeVisible();
        await expect(record.amount).toHaveValue(amount);
        await expect(record.date).toHaveValue(today);
        await expect(record.date).toHaveAttribute('min', collectedOn);
        await expect(record.date).toHaveAttribute('max', today);
        await expect(record.hint(refundCopy.upTo(amount))).toBeVisible();
        await expect(record.referenceHint).toBeVisible();
        await expect(record.finalLine).toBeVisible();
        await expect(record.anyRestCloses, 'the whole approval is recorded: nothing closes').toHaveCount(0);
        await expect(record.reference).toHaveValue('');
        await expect(record.anyPrimary, 'no reference yet').toBeDisabled();
      });

      await test.step('M dates the money two days back, types a markup reference and a two-line note and records: notice', async () => {
        await record.fill({ date: twoDaysBack, reference, note });
        await expect(record.primary(amount)).toBeEnabled();
        const answer = await record.press(amount);
        requestId = answer.headers()['x-request-id'] ?? '';
        expect(answer.status(), 'the record is accepted').toBe(200);
        expect(answer.headers()['cache-control'] ?? '', 'the answer is no-store').toMatch(/no-store/);
        expect(JSON.parse(answer.request().postData() ?? 'null'), 'the request body is exactly the five keys').toEqual({
          version: approvedVersion, amount, refundedOn: twoDaysBack, reference, note,
        });
        await expect(record.dialog).toBeHidden();
        await expect(record.recordedNotice).toBeVisible();
        await expect.poll(() => commands.sent('record'), 'one record request').toBe(1);
        recorded = expectedRecord(approval, m.user.username, { amount, refundedOn: twoDaysBack, reference, note });
      });

      const expectRecordedDetail = async (): Promise<void> => {
        await record.staff.expectTotals({ completed: amount, open: '0.00', refundable: moneyDifference(payable, amount) });
        await expect(record.refundedChip).toBeVisible();
        await expect(record.evidence(amount, refundDateLabel(twoDaysBack), m.user.username, reference)).toBeVisible();
        await expect(record.staff.main, 'the first line of the note is kept as text').toContainText(injection.categoryName);
        await expect(record.staff.main, 'and the second').toContainText('Second line');
        await expect(record.anyRecord, 'nothing is left to record').toHaveCount(0);
        await collectionUi(m.page).openPayment();
        await expect(record.staff.refundedVoidLine).toBeVisible();
        await expect(record.staff.voidButton, 'a Refund blocks voiding the cash').toHaveCount(0);
        await staffWatch.assertInert();
      };
      await test.step('the detail shows the Refund: totals, the "Refunded" chip, the evidence as text, no button, the Void line', async () => {
        await expectRecordedDetail();
        await keep(m.page);
      });

      await test.step('after a reload the same; the Order is gone from Refunds to send', async () => {
        await openCollectionDetail(m.page, a, recordedPayment(payable, recorded), { reload: true });
        await expectRecordedDetail();
        expect(await absentFromRefundsToSend(mSession, a.trackingNumber), 'recorded: A is not under Refunds to send').toBe(true);
      });

      await test.step('K reloads: "Refunded", "Sent on" the Dhaka date, the Refunded row, Request a refund; no evidence or staff name', async () => {
        await openCustomerOrder(kPage.page, a, refundedCustomer(payable, recorded, approval.reason));
        await expect(ui.chipRefunded(amount)).toBeVisible();
        await expect(ui.sentOn(refundDateLabel(twoDaysBack))).toBeVisible();
        await ui.expectRefundedRow(amount);
        await ui.expectPaid(payable);
        await expect(ui.requestButton).toBeVisible();
        await expect(ui.chipApproved(amount), 'no longer "not sent yet"').toHaveCount(0);
        const text = await ui.main.innerText();
        expect(holdsAny(text, [reference, 'Second line', m.user.username]), 'the customer view holds no evidence').toBe(false);
        await customerWatch.assertInert();
        await keep(kPage.page);
      });

      await test.step('the same record sent again is 409; one Refund, one notice; the collected money is unchanged', async () => {
        await expectStaffError(await refundApi(mSession).record(a.orderId, refundRecordBody({
          version: approvedVersion, amount, refundedOn: twoDaysBack, reference, note,
        })), 409, 'STALE_UPDATE');
        const rows = recordedRows(a.trackingNumber);
        expect(rows.length === 1 && rows[0].amount === amount && rows[0].refundedOn === twoDaysBack
          && dhakaDateOf(rows[0].recordedAt) === today && rows[0].recordedBy === m.user.username,
        'one Refund dated two days back and recorded today by M').toBe(true);
        expect(orderVersion(a.trackingNumber), 'the record bumped the version once').toBe(approvedVersion + 1);
        expectSame(refundEventCounts(a.trackingNumber), { REFUND_APPROVED: 1, REFUND_COMPLETED: 1, REFUND_REQUESTED: 1 }, 'one notice per step');
        expectSame(orderEventCounts(a.trackingNumber), { ...before.events, REFUND_COMPLETED: 1 }, 'no other notice was written');
        expectSame(collectedMoney(a.trackingNumber), before.money, 'the collected money is unchanged (R1)');
        expect(outboxRefundEvents(a.trackingNumber).filter((event) => event.type === 'REFUND_COMPLETED').length,
          'one completed notice').toBe(1);
      });

      const values = [a.trackingNumber, ra.recipientName, ra.mobile, ra.addressLine, k.email, reference, note, twoDaysBack,
        amount, payable].flatMap(scanForms);
      await test.step('no value in a URL, title, stored text or console line; no evidence in a customer answer; no-store', async () => {
        await staffRecorded.settled();
        await customerRecorded.settled();
        const all = [staffRecorded, customerRecorded];
        expect(customerRecorded.calls.some((call) => call.text !== ''), 'positive control: K read JSON answers').toBe(true);
        expect(holdsAny(customerRecorded.calls.map((call) => call.text).join('\n'),
          [...scanForms(reference), ...scanForms(note), m.user.username]), 'no answer K read holds evidence or a staff name').toBe(false);
        expect(holdsAny(all.flatMap((page) => page.urls).join('\n'), values), 'no value in a URL').toBe(false);
        expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
        expect(holdsAny(stored.join('\n'), values), 'no value in storage or cookies').toBe(false);
        expect(holdsAny(all.flatMap((page) => page.console).join('\n'), values), 'no value in the console').toBe(false);
        expect(caching.length > 0, 'positive control: Order reads were recorded').toBe(true);
        for (const answer of caching) {
          expect(answer.cacheControl, `an ${answer.path.match(orderAnswer)?.[1]} answer is no-store`).toBe('no-store');
        }
      });

      await test.step('the API log holds the record status line and none of the values', async () => {
        expect(holdsAny(await logSince(logOffset, requestId), values), 'the log holds no Order value, reference, note, date or log-secret amount')
          .toBe(false);
      });
    } finally {
      await kPage.context.close();
      await m.context.close();
      day.assertSameDay();
    }
  });
});

test('E2E-36-02 a second Refund closes the rest of its approval; totals add up, Void stays blocked and K sees it', {
  tag: ['@t36', '@t36-T5', '@t36-T6', '@regression', '@security', '@cross-35-36', '@cross-42-36'],
}, async ({ browser, actors, api }) => {
  test.setTimeout(480_000);
  const day = dhakaDay();
  const logOffset = statSync(apiLogPath).size;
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
  const a = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
  const payable = a.amount;
  const money = collectedMoney(a.trackingNumber);
  let accountState!: Awaited<ReturnType<typeof approvedRefund>>;
  let accountFirst!: Awaited<ReturnType<typeof recordedRefund>>;
  const kPage = await userContext(browser, k, null);
  const ui = refundRequestUi(kPage.page);
  const record = recordRefundUi(m.page);
  const staffRecorded = recordPage(m.page);
  const customerRecorded = recordPage(kPage.page);
  const caching = recordOrderCaching([m.context, kPage.context]);
  const titles: string[] = [];
  const stored: string[] = [];
  const keep = async (seen: Page): Promise<void> => {
    titles.push(await seen.title());
    stored.push(await storedText(seen));
  };
  let requestId = '';
  try {
    await test.step('setup by API: 200.00 is refunded; K asked again and A approved more', async () => {
      const first = await approvedRefund(mSession, m.user.username, accountSender(kSession), a, a, { amount: '200.00' });
      accountFirst = await recordedRefund(mSession, m.user.username, a, first,
        { amount: '200.00', refundedOn: today, reference: firstReference });
      accountState = await approvedRefund(adm.session, adm.user.username, accountSender(kSession), a, a,
        { amount: '300.00', earlier: accountFirst.entries });
    });

    await test.step('K reloads: the Refunded row 200.00, "approved, not sent yet" for 300.00 and no Request a refund', async () => {
      await openCustomerOrder(kPage.page, a, approvedCustomer(payable, accountState));
      await ui.expectRefundedRow('200.00');
      await expect(ui.chipApproved('300.00')).toBeVisible();
      await expect(ui.requestButton).toHaveCount(0);
    });

    await test.step('M opens the detail: Completed 200.00, Open 300.00, Refundable 540.00, the earlier entry in details, Void blocked', async () => {
      await openCollectionDetail(m.page, a, approvedPayment(accountState));
      await record.staff.expectTotals({ completed: '200.00', open: '300.00', refundable: '540.00' });
      await expect(record.staff.earlierRequests(1)).toBeVisible();
      await collectionUi(m.page).openPayment();
      await expect(record.staff.refundedVoidLine).toBeVisible();
      await expect(record.staff.voidLine, 'the approval line is gone').toHaveCount(0);
      await expect(record.staff.voidButton, 'a Refund blocks voiding the cash').toHaveCount(0);
      await keep(m.page);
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
      requestId = answer.headers()['x-request-id'] ?? '';
      expect(answer.status(), 'the short record is accepted').toBe(200);
      expect(JSON.parse(answer.request().postData() ?? 'null').note === note, 'the request carries the note').toBe(true);
      await expect(record.dialog).toBeHidden();
      await expect(record.recordedNotice).toBeVisible();
    });

    const recorded = await test.step('the detail: Completed 450.00, Open 0.00, Refundable 590.00, both entries Refunded, Void still blocked', async () => {
      const result = expectedRecord(accountState, m.user.username,
        { amount: '250.00', refundedOn: today, reference: secondReference, note });
      expect(result.refunded === '450.00' && result.refundable === '590.00', 'R is 450.00, refundable 590.00').toBe(true);
      await record.staff.expectTotals({ completed: '450.00', open: '0.00', refundable: '590.00' });
      await expect(record.evidence('250.00', refundDateLabel(today), m.user.username, secondReference)).toBeVisible();
      await expect(record.staff.earlierRequests(1)).toBeVisible();
      await expect(record.anyRecord).toHaveCount(0);
      await openCollectionDetail(m.page, a, recordedPayment(payable, result), { reload: true });
      await collectionUi(m.page).openPayment();
      await expect(record.staff.refundedVoidLine).toBeVisible();
      await expect(record.staff.voidButton).toHaveCount(0);
      expectSame(collectedMoney(a.trackingNumber), money, 'the collected money is unchanged (R1)');
      await keep(m.page);
      return result;
    });

    await test.step('K reloads: "Refunded · ৳250.00", "Sent on", the Refunded row 450.00, Request a refund; no evidence or staff data', async () => {
      await openCustomerOrder(kPage.page, a, refundedCustomer(payable, recorded, accountState.reason));
      await expect(ui.chipRefunded('250.00')).toBeVisible();
      await expect(ui.sentOn(refundDateLabel(today))).toBeVisible();
      await ui.expectRefundedRow('450.00');
      await expect(ui.requestButton).toBeVisible();
      const text = await ui.main.innerText();
      expect(holdsAny(text, [secondReference, note, m.user.username, adm.user.username]),
        'the customer view holds no evidence or staff name').toBe(false);
      await keep(kPage.page);
    });

    await test.step('K asks again (API): only 590.00 is open to ask; M\'s Approve shows the note and "Up to" 590.00', async () => {
      const reason = syntheticRefundReason();
      await accountSender(kSession)(a, reason, {
        paid: payable, refunded: '450.00', canRequestRefund: false, refund: { state: 'REQUESTED', reason },
      });
      const refund = staffRefundUi(m.page);
      await openCollectionDetail(m.page, a, refundedPaymentExpectation(payable, payable, {
        refunded: '450.00', openRefund: '590.00', refundable: '0.00',
        refunds: [...recorded.entries, pendingCustomer('590.00', reason)],
      }), { reload: true });
      await refund.openReview();
      await refund.approveRadio.check();
      await expect(refund.note(refundCopy.approveNote)).toBeVisible();
      await expect(refund.hint(refundCopy.upTo('590.00'))).toBeVisible();
      await refund.closeButton.click();
      await expect(refund.dialog).toBeHidden();
    });

    const values = [secondReference, note].flatMap(scanForms);
    await test.step('no evidence value in a URL, title, stored text or console line; no-store', async () => {
      await staffRecorded.settled();
      await customerRecorded.settled();
      const all = [staffRecorded, customerRecorded];
      expect(holdsAny(all.flatMap((page) => page.urls).join('\n'), values), 'no value in a URL').toBe(false);
      expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
      expect(holdsAny(stored.join('\n'), values), 'no value in storage or cookies').toBe(false);
      expect(holdsAny(all.flatMap((page) => page.console).join('\n'), values), 'no value in the console').toBe(false);
      expect(caching.length > 0, 'positive control: Order reads were recorded').toBe(true);
      for (const answer of caching) {
        expect(answer.cacheControl, `an ${answer.path.match(orderAnswer)?.[1]} answer is no-store`).toBe('no-store');
      }
    });

    await test.step('the API log holds the record status line and none of the values', async () => {
      expect(holdsAny(await logSince(logOffset, requestId), values), 'the log holds neither the reference nor the note')
        .toBe(false);
    });
  } finally {
    await kPage.context.close();
    await m.context.close();
    day.assertSameDay();
  }
});

test('E2E-36-02 the guest reads a second Refund below its approval; the button is back and no evidence reaches the guest', {
  tag: ['@t36', '@t36-T5', '@t36-T6', '@regression', '@security', '@cross-30-36', '@cross-35-36', '@cross-42-36'],
}, async ({ browser, actors, api, playwright }) => {
  test.setTimeout(480_000);
  const day = dhakaDay();
  const logOffset = statSync(apiLogPath).size;
  const admin = await actors('admin');
  const products = await seedRecordProducts(admin, 'Refund record second cycle');
  const d1 = await deliveryPerson(api);
  const mod = await apiStaff(api, 'MODERATOR');
  const adm = await apiStaff(api, 'ADMIN');
  const twoDaysBack = dateOffset(day.today, -2);
  const guestFirstReference = syntheticRefundReference();
  const guestReference = markupRefundReference();
  const guestNote = `${injection.categoryName}\nSecond line ${syntheticRefundNote()}`;
  const guestApproved = logSecretAmount('386.17');
  const guestAmount = logSecretAmount('271.35');
  const rg = syntheticRecipient();
  const g = await guestReviewOrder(playwright, 'plain', products, rg);
  const gCollected = await refundableOrder(mod.session, g, d1);
  moveCollectionBack(g.trackingNumber, 3);
  const guestApi = await playwright.request.newContext({ baseURL: apiUrl });
  let guestState!: Awaited<ReturnType<typeof approvedRefund>>;
  let guestFirst!: Awaited<ReturnType<typeof recordedRefund>>;
  const guestContext = await browser.newContext({ baseURL: frontendUrl });
  const gPage = await guestContext.newPage();
  const guestUi = refundRequestUi(gPage);
  const guestRecordedPage = recordPage(gPage);
  const caching = recordOrderCaching([guestContext]);
  const guestWatch = watchForInjection(gPage);
  const titles: string[] = [];
  const stored: string[] = [];
  const keep = async (seen: Page): Promise<void> => {
    titles.push(await seen.title());
    stored.push(await storedText(seen));
  };
  try {
    await test.step('setup by API: 200.00 is refunded; the guest asked again and A approved more', async () => {
      await expectOpened(await trackingApi(guestApi).lookup({ trackingNumber: g.trackingNumber, password: g.password }));
      const gFirst = await approvedRefund(mod.session, mod.user.username, guestSender(guestApi), g, gCollected, { amount: '200.00' });
      guestFirst = await recordedRefund(mod.session, mod.user.username, gCollected, gFirst,
        { amount: '200.00', refundedOn: twoDaysBack, reference: guestFirstReference });
      guestState = await approvedRefund(adm.session, adm.user.username, guestSender(guestApi), g, gCollected,
        { amount: guestApproved, earlier: guestFirst.entries });
    });

    await test.step('the guest: M records less with a markup reference and two-line note (API); "Refunded", the button is back, no evidence', async () => {
      const guestRecorded = await recordedRefund(mod.session, mod.user.username, gCollected, guestState,
        { amount: guestAmount, refundedOn: twoDaysBack, reference: guestReference, note: guestNote });
      const expectNoGuestEvidence = async (when: string) => {
        const text = await guestUi.main.innerText();
        expect(holdsAny(text, [guestFirstReference, guestReference, 'Second line', mod.user.username, adm.user.username]),
          `the guest view holds no evidence or staff name ${when}`).toBe(false);
        await guestWatch.assertInert();
        await keep(gPage);
      };
      await settledGoto(gPage, guestTrackingRoutes.formPage);
      await trackWithRefund(gPage, g, refundedCustomer(gCollected.amount, guestRecorded, guestState.reason));
      await expect(guestUi.chipRefunded(guestAmount)).toBeVisible();
      await expect(guestUi.sentOn(refundDateLabel(twoDaysBack))).toBeVisible();
      await guestUi.expectRefundedRow('471.35');
      await expect(guestUi.requestButton).toBeVisible();
      await expectNoGuestEvidence('after tracking');
      await reloadGuestOrder(gPage, g, refundedCustomer(gCollected.amount, guestRecorded, guestState.reason));
      await expect(guestUi.chipRefunded(guestAmount)).toBeVisible();
      await expectNoGuestEvidence('after a reload');
      expect(refundRows(g.trackingNumber).map((row) => row.state), 'two completed requests').toEqual(['COMPLETED', 'COMPLETED']);
      expect(recordedRows(g.trackingNumber).map((row) => row.amount), 'two Refunds').toEqual(['200.00', guestAmount]);
    });

    const values = [g.trackingNumber, rg.recipientName, rg.mobile, rg.addressLine, g.password, guestFirstReference, guestReference,
      guestNote, twoDaysBack, guestApproved, guestAmount, gCollected.amount].flatMap(scanForms);
    await test.step('no guest or evidence value in a URL, title, stored text, console line or guest answer; no-store', async () => {
      await guestRecordedPage.settled();
      expect(guestRecordedPage.calls.some((call) => call.text !== ''), 'positive control: the guest read JSON answers').toBe(true);
      expect(holdsAny(guestRecordedPage.calls.map((call) => call.text).join('\n'),
        [guestFirstReference, ...scanForms(guestReference), ...scanForms(guestNote), mod.user.username, adm.user.username]),
      'no answer the guest read holds evidence or a staff name').toBe(false);
      expect(holdsAny(guestRecordedPage.urls.join('\n'), values), 'no value in a URL').toBe(false);
      expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
      expect(holdsAny(stored.join('\n'), values), 'no value in storage or cookies').toBe(false);
      expect(holdsAny(guestRecordedPage.console.join('\n'), values), 'no value in the console').toBe(false);
      expect(caching.length > 0, 'positive control: Order reads were recorded').toBe(true);
      for (const answer of caching) {
        expect(answer.cacheControl, `an ${answer.path.match(orderAnswer)?.[1]} answer is no-store`).toBe('no-store');
      }
    });

    await test.step('the API log, up to the last read of the guest, holds none of the values', async () => {
      const read = guestRecordedPage.calls.filter((call) => call.path === guestTrackingRoutes.current && call.status === 200).at(-1);
      expect(holdsAny(await logSince(logOffset, read?.requestId ?? ''), values),
        'the log holds no guest value, reference, note, date or log-secret amount').toBe(false);
    });
  } finally {
    await guestApi.dispose();
    await guestContext.close();
    day.assertSameDay();
  }
});

test('E2E-36-03 A records first; the press of M is refused, shows the Refund of A, and one Refund exists',
  { tag: ['@chrome-only', '@t36', '@t36-T5', '@cross-34-36'] }, async ({ browser, actors, api }) => {
    test.setTimeout(420_000);
    const day = dhakaDay();
    const admin = await actors('admin');
    const products = await seedRecordProducts(admin, 'Refund record stale page');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(m.user);
    const kSession = await ApiSession.signIn(k);
    const adm = await apiStaff(api, 'ADMIN');
    const a = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
    const payable = a.amount;
    const today = day.today;
    const approval = await approvedRefund(mSession, m.user.username, accountSender(kSession), a, a, { amount: '300.00' });
    const record = recordRefundUi(m.page);
    let recorded!: RecordedRefund;
    try {
      await test.step('M opens the dialog with a valid 100.00 and a note; A records 100.00 by API; M presses: 409, the stale alert, A\'s Refund', async () => {
        await openCollectionDetail(m.page, a, approvedPayment(approval));
        await record.open();
        await record.fill({ amount: '100.00', reference: syntheticRefundReference(), note: syntheticRefundNote() });
        recorded = await recordedRefund(adm.session, adm.user.username, a, approval,
          { amount: '100.00', refundedOn: today, reference: syntheticRefundReference(), note: syntheticRefundNote() });
        const answer = await record.press('100.00');
        expect(answer.status(), 'the stale press is refused').toBe(409);
        await expect(record.staff.stale).toBeVisible();
        await expect(record.dialog).toBeHidden();
        await expect(record.refundedChip).toBeVisible();
        await expect(record.anyRecord, 'the approval is recorded: no button').toHaveCount(0);
        await expect(record.anyEvidence.first()).toContainText(adm.user.username);
        expect(recordedRows(a.trackingNumber).length, 'one Refund, A\'s').toBe(1);
      });

      await test.step('after a reload the same; still one Refund', async () => {
        await openCollectionDetail(m.page, a, recordedPayment(payable, recorded), { reload: true });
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

test('E2E-36-21 recording works by keyboard; Enter in the reference saves nothing; labels, targets and layout hold',
  { tag: ['@t36', '@t36-T7', '@a11y', '@compat'] }, async ({ browser, actors, api, playwright }) => {
    test.setTimeout(480_000);
    const day = dhakaDay();
    const admin = await actors('admin');
    const products = await seedRecordProducts(admin, 'Refund record access');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(m.user);
    const kSession = await ApiSession.signIn(k);
    const today = day.today;
    const [r0, r1, r2] = [
      await refundableOrder(mSession, await plainOrder(api, k, products), d1),
      await refundableOrder(mSession, await plainOrder(api, k, products), d1),
      await refundableOrder(mSession, await plainOrder(api, k, products), d1),
    ];
    const payable = r0.amount;
    const approval0 = await approvedRefund(mSession, m.user.username, accountSender(kSession), r0, r0, { amount: '300.00' });
    const approval1 = await approvedRefund(mSession, m.user.username, accountSender(kSession), r1, r1, { amount: '300.00' });
    const reference = syntheticRefundReference();
    const kPage = await userContext(browser, k, null);
    const ui = refundRequestUi(kPage.page);
    const record = recordRefundUi(m.page);
    const commands = countRefundCommands(m.page);
    const queue = queueUi(m.page);
    await kPage.page.setViewportSize({ width: 375, height: 812 });
    await m.page.setViewportSize({ width: 375, height: 812 });
    const accent = await accentColour(m.page);

    try {
      await test.step('375 px keyboard: Record refund sent is reachable with an amber ring; the dialog traps focus and labels its fields', async () => {
        await openCollectionDetail(m.page, r0, approvedPayment(approval0));
        await expectNoOverflow(m.page, 'the staff detail with an approved entry');
        await tabTo(m.page, record.recordButton, 200);
        expect(await outlineColour(record.recordButton), 'amber focus ring on Record refund sent').toBe(accent);
        await expectTargets([record.recordButton]);
        await m.page.keyboard.press('Enter');
        await expect(record.heading).toBeVisible();
        await expect.poll(() => focusInside(record.dialog), 'focus moves into the dialog').toBe(true);
        await expect(record.amount, 'the amount is labelled').toHaveAccessibleName(/^Amount/);
        await expect(record.date, 'the date is labelled').toHaveAccessibleName(refundCopy.recordDateLabel);
        await expect(record.reference, 'the reference is labelled').toHaveAccessibleName(/^Reference/);
        await expect(record.note, 'the note is labelled').toHaveAccessibleName(/^Note/);
        await expectFocusTrapped(m.page, record.dialog);
        await expectTargets([record.closeButton, record.anyPrimary]);
        await expectNoOverflow(m.page, 'the record dialog');
      });

      await test.step('375 px keyboard: an invalid amount is an inline alert described by the field and sends nothing; Escape returns focus', async () => {
        await tabTo(m.page, record.amount, 12);
        await m.page.keyboard.press('Control+a');
        await m.page.keyboard.type('300.01');
        await record.fieldAlert(record.amount, 'amount above the approval');
        await expect(record.anyPrimary, 'the primary is disabled while a field is invalid').toBeDisabled();
        await expectNoOverflow(m.page, 'the record dialog with an error');
        await m.page.keyboard.press('Escape');
        await expect(record.dialog).toBeHidden();
        await expect(record.recordButton, 'focus returns to the trigger').toBeFocused();
        expect(commands.sent('record'), 'Escape sends nothing').toBe(0);
      });

      await test.step('375 px keyboard: the reference is typed, Enter in it sends nothing, and the primary is pressed with Enter; the result is announced and the state is text', async () => {
        await m.page.keyboard.press('Enter');
        await expect(record.heading).toBeVisible();
        await expect(record.amount, 'the dialog opens with the approved amount again').toHaveValue('300.00');
        await tabTo(m.page, record.reference, 12);
        await m.page.keyboard.type(reference);
        // A record is final: Enter in the reference (a scanner's trailing Enter, say) neither saves nor closes.
        await m.page.keyboard.press('Enter');
        await expect(record.heading, 'Enter in the reference keeps the dialog open').toBeVisible();
        expect(commands.sent('record'), 'Enter in the reference sends nothing').toBe(0);
        await tabTo(m.page, record.primary('300.00'), 12);
        const answered = m.page.waitForResponse((response) => response.url().startsWith(apiUrl) && /\/refund\/record$/.test(new URL(response.url()).pathname));
        await m.page.keyboard.press('Enter');
        expect((await answered).status(), 'the keyboard record').toBe(200);
        await expect(record.recordedNotice, 'announced in a polite region').toBeVisible();
        await expect(record.refundedChip, 'state is text').toBeVisible();
        await expect(record.evidence('300.00', refundDateLabel(today), m.user.username, reference)).toBeVisible();
        await expect(record.recordButton).toHaveCount(0);
        await expectNoOverflow(m.page, 'the staff detail after a record');
        expect(commands.sent('record'), 'one record request').toBe(1);
      });

      const recorded0 = expectedRecord(approval0, m.user.username, { amount: '300.00', refundedOn: today, reference });
      await test.step('375 px: K reads "approved, not sent yet" and then "Refunded"; neither account detail overflows', async () => {
        await openCustomerOrder(kPage.page, r1, approvedCustomer(payable, approval1));
        await expect(ui.chipApproved('300.00'), 'state is text').toBeVisible();
        await expectNoOverflow(kPage.page, 'the account detail, approved and not sent');
        await openCustomerOrder(kPage.page, r0, refundedCustomer(payable, recorded0, approval0.reason));
        await expect(ui.chipRefunded('300.00'), 'state is text').toBeVisible();
        await expectNoOverflow(kPage.page, 'the account detail, refunded');
      });

      await test.step('375 px: the dialog with the rest-closes line fits and Escape sends nothing', async () => {
        await openCollectionDetail(m.page, r1, approvedPayment(approval1));
        await record.open();
        await record.amount.fill('250.00');
        await expect(record.restCloses('50.00')).toBeVisible();
        await expectNoOverflow(m.page, 'the record dialog with the rest-closes line');
        await m.page.keyboard.press('Escape');
        await expect(record.dialog).toBeHidden();
        expect(commands.sent('record'), 'still one record request').toBe(1);
      });

      await test.step('375 px: Refunds to send lists the approved Order; the tab and the page fit', async () => {
        await queue.load(() => settledGoto(m.page, staffOrderRoutes.queuePage));
        await expectNoOverflow(m.page, 'the queue');
        await queue.selectTab('REFUNDS_TO_SEND');
        await showRefundToSendRow(m.page, mSession, r1.trackingNumber);
        await expectTargets([queue.tab('REFUNDS_TO_SEND')]);
        await expectNoOverflow(m.page, 'the Refunds to send tab');
      });

      await test.step('375 and 1280 px: the staff detail with three completed entries has no overflow', async () => {
        let last: RecordedRefund = { entries: [], refunded: '0.00', refundable: r2.amount };
        for (const amount of ['300.00', '300.00', '200.00']) {
          const approval = await approvedRefund(mSession, m.user.username, accountSender(kSession), r2, r2, { amount, earlier: last.entries });
          last = await recordedRefund(mSession, m.user.username, r2, approval, { amount, refundedOn: today, reference: syntheticRefundReference() });
        }
        expect(last.entries.length, 'three completed entries').toBe(3);
        for (const width of widths) {
          await m.page.setViewportSize({ width, height: 900 });
          await openCollectionDetail(m.page, r2, recordedPayment(payable, last));
          await expectNoOverflow(m.page, `the staff detail with three completed entries at ${width} px`);
        }
      });

      await test.step('the guest tracking page shows "Refunded" without overflow at 375 and 1280 px', async () => {
        const gPlaced = await guestReviewOrder(playwright, 'plain', products);
        const g = await refundableOrder(mSession, gPlaced, d1);
        const lookup = await playwright.request.newContext({ baseURL: apiUrl });
        let approval;
        try {
          await expectOpened(await trackingApi(lookup).lookup({ trackingNumber: gPlaced.trackingNumber, password: gPlaced.password }));
          approval = await approvedRefund(mSession, m.user.username, guestSender(lookup), gPlaced, g, { amount: '300.00' });
        } finally {
          await lookup.dispose();
        }
        const recorded = await recordedRefund(mSession, m.user.username, g, approval,
          { amount: '300.00', refundedOn: today, reference: syntheticRefundReference() });
        const guest = await browser.newContext({ baseURL: frontendUrl });
        try {
          const page = await guest.newPage();
          for (const width of widths) {
            await page.setViewportSize({ width, height: 900 });
            await settledGoto(page, guestTrackingRoutes.formPage);
            await trackWithRefund(page, gPlaced, refundedCustomer(g.amount, recorded, approval.reason));
            await expect(refundRequestUi(page).chipRefunded('300.00')).toBeVisible();
            await expectNoOverflow(page, `guest tracking, refunded at ${width} px`);
          }
        } finally {
          await guest.close();
        }
      });

      await test.step('1280 px: the record dialog keeps its layout', async () => {
        await m.page.setViewportSize({ width: 1280, height: 900 });
        await openCollectionDetail(m.page, r1, approvedPayment(approval1));
        await record.open();
        await expectNoOverflow(m.page, 'the record dialog at 1280 px');
        await record.closeButton.click();
        await expect(record.dialog).toBeHidden();
        await kPage.page.setViewportSize({ width: 1280, height: 900 });
        await openCustomerOrder(kPage.page, r0, refundedCustomer(payable, recorded0, approval0.reason));
        await expectNoOverflow(kPage.page, 'the account detail at 1280 px');
      });
    } finally {
      await kPage.context.close();
      await m.context.close();
      day.assertSameDay();
    }
  });

test('E2E-36-10 the answer to a recorded Refund is lost; the page says it went through and one Refund exists',
  { tag: ['@chrome-only', '@t36', '@t36-T6', '@regression', '@recovery'] }, async ({ browser, actors, api }) => {
    test.setTimeout(600_000);
    const day = dhakaDay();
    const admin = await actors('admin');
    const products = await seedRecordProducts(admin, 'Refund record recovery');
    const k = await registerThroughApi(api);
    const d1 = await deliveryPerson(api);
    const m = await staffContext(browser, 'moderator');
    const mSession = await ApiSession.signIn(m.user);
    const kSession = await ApiSession.signIn(k);
    const today = day.today;
    const order = await refundableOrder(mSession, await plainOrder(api, k, products), d1);
    const approval = await approvedRefund(mSession, m.user.username, accountSender(kSession), order, order, { amount: '200.00' });
    const record = recordRefundUi(m.page);
    const commands = countRefundCommands(m.page);
    const reference = syntheticRefundReference();
    const note = syntheticRefundNote();
    try {
      await test.step('a lost answer: the page reloads and says "Your refund record went through."; a resend is 409; one Refund, one notice', async () => {
        await openCollectionDetail(m.page, order, approvedPayment(approval));
        await record.open();
        await record.fill({ reference, note });
        const stale = orderVersion(order.trackingNumber);
        const answers = await loseFirstResponse(m.page, isRefundRecordRequest);
        const reread = staffDetailResponseWhere(m.page);
        await record.primary('200.00').click();
        await reread;
        await expect(record.wentThroughAlert).toBeVisible();
        await expect(record.staff.wentThroughAlert, 'the record went through, not "decision"').toHaveCount(0);
        await expect(record.dialog).toBeHidden();
        expect(answers.map((answer) => answer.status), 'the server answered once').toEqual([200]);
        await expect.poll(() => commands.sent('record'), 'one record request').toBe(1);
        await expectStaffError(await refundApi(mSession).record(order.orderId, refundRecordBody({
          version: stale, amount: '200.00', refundedOn: today, reference,
        })), 409, 'STALE_UPDATE');
        expect(recordedRows(order.trackingNumber).length, 'one Refund').toBe(1);
        expectSame(refundEventCounts(order.trackingNumber), { REFUND_APPROVED: 1, REFUND_COMPLETED: 1, REFUND_REQUESTED: 1 },
          'one notice per step');
        await m.page.unrouteAll({ behavior: 'ignoreErrors' });
      });
    } finally {
      await m.context.close();
      day.assertSameDay();
    }
  });
