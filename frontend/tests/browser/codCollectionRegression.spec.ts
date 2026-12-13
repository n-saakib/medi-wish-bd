import { readFileSync, statSync } from 'node:fs';
import type { BrowserContext } from '@playwright/test';
import { holdNext, loseFirstResponse, recordPage, storedText } from './accountRecoverySupport';
import { ApiSession, apiStaff, apiSuperAdmin, changeRole, findUser, readUserRoles } from './apiSession';
import { expect, staffContext } from './catalogSupport';
import { test } from './cartSupport';
import { syntheticRecipient } from './checkoutSupport';
import {
  collectedExpectation, collectedOrder, collectionApi, collectionCopy, collectionRows, collectionTotal, collectionUi,
  countCollectionCommands, deliveredAt, expectCollectionAnswer, expectRecordRequestBody, isCollectionRequest,
  isVoidRequest, minuteFloor, moneySum, openCollectionDetail, recordBody, syntheticCollectionNote, syntheticVoidReason,
} from './codCollectionSupport';
import { deliveredOrder, expectCustomerOrder, expectGuestView } from './deliveryOutcomeSupport';
import { deliveryPerson, settledGoto, userContext } from './dispatchSupport';
import { guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { guestReviewOrder, plainOrder, seedReviewProducts } from './manualReviewSupport';
import { expectSame, holdsAny } from './orderHistorySupport';
import { encodedForms } from './profileSupport';
import {
  expectStaffDetailResponse, orderVersion, staffDetailResponseWhere, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, injection, watchForInjection } from './storefrontSupport';
import { refundCheck, refundRequestUi } from './refundSupport';
import { registerThroughApi } from './support';
import { apiLogPath, frontendUrl } from './testApi';

/**
 * Ticket 42 T6 regression, security and recovery specs (E2E-42-11, 13, 14, 15). Staff queues are global, so every test
 * names its Orders by Tracking Number. No Tracking Number, id, password, recipient, amount, note or reason is written to a
 * title or message. No bare `page.reload()` or `page.goto()` (Ticket 40 e2e plan §4).
 *
 * Written test-first on 2026-12-10. Before the feature each test fails at its first positive control: the staff detail
 * has no **Record cash collected** and the collection routes answer 404 (or 403 through CSRF).
 */
const t6 = (...extra: string[]) => ({ tag: ['@t42', '@t42-T6', ...extra] });

/** The Order routes whose every answer is `no-store` (implementation plan §4: staff, account and guest reads). */
const orderAnswer = /^\/api\/(delivery\/orders|staff\/orders|user\/me\/orders|guest-orders)(\/|$)/;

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

test.describe('E2E-42-11 the stale page cannot record a second collection', () => {
  test('E2E-42-11 A records the total; the stale page of M, with a different amount and a note, is 409 and shows A\'s entry',
    t6('@concurrency'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Collection stale');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const a = await staffContext(browser, 'admin');
      const mSession = await ApiSession.signIn(m.user);
      const p = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
      const payable = storedOrderOf(p.trackingNumber).originalTotal;
      const mCollection = collectionUi(m.page);
      const aCollection = collectionUi(a.page);
      const total = collectionTotal();
      try {
        await test.step('M and A both open delivered P with the primary action', async () => {
          await openCollectionDetail(m.page, p);
          await openCollectionDetail(a.page, p);
          await expect(mCollection.recordButton).toBeVisible();
          await expect(aCollection.recordButton).toBeVisible();
        });

        await test.step('A records the total and sees "Cash collection recorded."', async () => {
          await aCollection.openRecord(p.trackingNumber);
          await expectCollectionAnswer(await aCollection.record(), p,
            collectedExpectation(payable, payable, { actor: a.user.username }));
          await expect(aCollection.recordedNotice).toBeVisible();
        });

        const version = orderVersion(p.trackingNumber);
        await test.step('M\'s stale page records a different amount with a note: 409, the page reloads with the stale alert and A\'s entry', async () => {
          await mCollection.openRecord(p.trackingNumber);
          const amount = moneySum(payable, '2.00');
          await mCollection.fillRecord({ amount });
          const answer = await mCollection.record({ note: syntheticCollectionNote() });
          expect(answer.status(), 'the stale record is refused').toBe(409);
          await expect(mCollection.stale).toBeVisible();
          await expect(mCollection.recordDialog, 'the dialog closed on 409').toBeHidden();
          await expect(mCollection.chip('COLLECTED')).toBeVisible();
          await expect(mCollection.recordButton, 'no primary action once collected').toHaveCount(0);
          await mCollection.openPayment();
          await mCollection.expectRow(collectionCopy.collected, payable);
          await expect(mCollection.anyEntryLine).toContainText(a.user.username);
          expect(await mCollection.anyEntryLine.count(), 'one entry on the page').toBe(1);
        });

        await test.step('the database holds exactly A\'s row and the version A set', async () => {
          expectSame(collectionRows(p.trackingNumber).map((row) => [row.amount, row.actor, row.voided]), [[payable, a.user.username, false]], 'one row, A\'s');
          expect(orderVersion(p.trackingNumber), 'the refused record did not bump the version').toBe(version);
          expectSame(collectionTotal(), {
            rows: total.rows + 1, sum: moneySum(total.sum, payable),
          }, 'one more active row and A\'s amount');
        });
      } finally {
        await a.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-42-13 double submit and lost answers', () => {
  test('E2E-42-13 one request per press, a lost record answer and a lost void answer both say "Your change went through."',
    t6('@recovery'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Collection recovery');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const p1 = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
      const p2 = await deliveredOrder(mSession, await plainOrder(api, k, products), d1);
      const p3 = await collectedOrder(mSession, await plainOrder(api, k, products), d1);
      const collection = collectionUi(m.page);
      const commands = countCollectionCommands(m.page);
      try {
        await test.step('(a) a held record disables the button; a double press sends one request and writes one row', async () => {
          const payable = storedOrderOf(p1.trackingNumber).originalTotal;
          await openCollectionDetail(m.page, p1);
          const release = await holdNext(m.page, isCollectionRequest);
          await collection.openRecord(p1.trackingNumber);
          const sent = m.page.waitForRequest((request) => isCollectionRequest(new URL(request.url()), request.method()));
          await collection.recordSubmit.dblclick();
          await sent;
          await expect(collection.recordSubmit, 'disabled while held').toBeDisabled();
          release();
          await expect(collection.recordedNotice).toBeVisible();
          await expect(collection.chip('COLLECTED')).toBeVisible();
          await expect.poll(() => commands.sent('record'), 'one record request').toBe(1);
          expectSame(collectionRows(p1.trackingNumber).map((row) => [row.amount, row.actor, row.voided]), [[payable, m.user.username, false]], 'one row');
          await m.page.unrouteAll({ behavior: 'ignoreErrors' });
        });

        await test.step('(b) a lost record answer: the detail reloads collected, "Your change went through.", one POST, one row', async () => {
          const payable = storedOrderOf(p2.trackingNumber).originalTotal;
          await openCollectionDetail(m.page, p2);
          const answers = await loseFirstResponse(m.page, isCollectionRequest);
          await collection.openRecord(p2.trackingNumber);
          const reread = staffDetailResponseWhere(m.page);
          await collection.recordSubmit.click();
          const detail = await expectStaffDetailResponse(await reread, storedOrderOf(p2.trackingNumber),
            { id: p2.orderId, version: orderVersion(p2.trackingNumber), payment: collectedExpectation(payable, payable,
              { actor: m.user.username }) });
          expect(detail.payment.state, 'collected after the reload').toBe('COLLECTED');
          await expect(collection.chip('COLLECTED')).toBeVisible();
          await expect(collection.wentThroughNotice).toBeVisible();
          await expect(collection.recordDialog, 'the dialog closed').toBeHidden();
          expect(answers.map((answer) => answer.status), 'the server answered once').toEqual([200]);
          await expect.poll(() => commands.sent('record'), 'one more POST, no resend').toBe(2);
          expect(collectionRows(p2.trackingNumber).length, 'one row').toBe(1);
          await m.page.unrouteAll({ behavior: 'ignoreErrors' });
        });

        await test.step('(c) a lost void answer: the detail reloads not collected with M\'s voided entry, "Your change went through."', async () => {
          await openCollectionDetail(m.page, p3, collectedExpectation(storedOrderOf(p3.trackingNumber).originalTotal,
            storedOrderOf(p3.trackingNumber).originalTotal, { actor: m.user.username }));
          const answers = await loseFirstResponse(m.page, isVoidRequest);
          await collection.openPayment();
          await collection.openVoid();
          await collection.reason.fill(syntheticVoidReason());
          const reread = staffDetailResponseWhere(m.page);
          await collection.voidSubmit.click();
          const detail = await expectStaffDetailResponse(await reread, storedOrderOf(p3.trackingNumber),
            { id: p3.orderId, version: orderVersion(p3.trackingNumber), payment: { entries: 1, voided: 1 } });
          expect(detail.payment.state, 'not collected after the reload').toBe('NOT_COLLECTED');
          expect(detail.payment.collections[0].voidedBy, 'the voider is M').toBe(m.user.username);
          await expect(collection.chip('NOT_COLLECTED')).toBeVisible();
          await expect(collection.wentThroughNotice).toBeVisible();
          await expect(collection.voidDialog, 'the dialog closed').toBeHidden();
          expect(answers.map((answer) => answer.status), 'the server answered once').toEqual([200]);
          await expect.poll(() => commands.sent('void'), 'exactly one void POST').toBe(1);
          expectSame(collectionRows(p3.trackingNumber).map((row) => [row.voided, row.voidedBy]), [[true, m.user.username]], 'one voided row, M\'s');
          await m.page.unrouteAll({ behavior: 'ignoreErrors' });
        });
      } finally {
        await m.context.close();
      }
    });
});

test.describe('E2E-42-14 a Moderator who loses the role with the dialog open', () => {
  test('E2E-42-14 a demoted Moderator\'s record answers 401 and goes to sign-in with no row; an Admin records the Order',
    t6('@security', '@cross-08-42'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Collection demotion');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const owner = await apiSuperAdmin(api);
      const m2 = await apiStaff(api, 'MODERATOR');
      const adm = await apiStaff(api, 'ADMIN');
      const m2Id = (await findUser(owner.session, m2.user.username)).id;
      const p = await deliveredOrder(m2.session, await plainOrder(api, k, products), d1);
      const payable = storedOrderOf(p.trackingNumber).originalTotal;
      const page = await userContext(browser, m2.user, null);
      const collection = collectionUi(page.page);
      const commands = countCollectionCommands(page.page);
      try {
        await test.step('M2 opens the dialog on P; the Super Admin demotes M2; the submit answers 401 and goes to sign-in', async () => {
          await openCollectionDetail(page.page, p);
          await collection.openRecord(p.trackingNumber);
          await changeRole(owner.session, m2Id, 'CUSTOMER', (await readUserRoles(owner.session, m2Id)).rolesVersion);
          const statuses: number[] = [];
          page.page.on('response', (response) => {
            if (isCollectionRequest(new URL(response.url()), response.request().method())) statuses.push(response.status());
          });
          await collection.recordSubmit.click();
          await expect(page.page, 'the revoked session goes to sign-in').toHaveURL(/\/sign-in(?:\?|$)/);
          expect(statuses.length > 0, 'the record reached the server').toBe(true);
          expect(statuses.every((status) => status === 401), 'every answer is 401, not 403').toBe(true);
          expect(collectionRows(p.trackingNumber).length, 'no row').toBe(0);
          expect(commands.sent('record') > 0, 'the page sent the request').toBe(true);
        });

        await test.step('positive control: an Admin records the same Order', async () => {
          await expectCollectionAnswer(await collectionApi(adm.session).record(p.orderId, recordBody({
            version: orderVersion(p.trackingNumber), amount: payable, collectedAt: minuteFloor(deliveredAt(p.trackingNumber)),
          })), p, collectedExpectation(payable, payable, { actor: adm.user.username }));
          expectSame(collectionRows(p.trackingNumber).map((row) => row.actor), [adm.user.username], 'one row, the Admin\'s');
        });
      } finally {
        await page.context.close();
      }
    });
});

test.describe('E2E-42-15 money data stays private', () => {
  test('E2E-42-15 the amount, note, reason and Tracking Number stay out of URLs, titles, storage, console, logs and customer pages',
    t6('@security'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(360_000);
      const logOffset = statSync(apiLogPath).size;
      const admin = await actors('admin');
      const products = await seedReviewProducts(admin, 'Collection privacy');
      const k = await registerThroughApi(api);
      const d1 = await deliveryPerson(api);
      const m = await staffContext(browser, 'moderator');
      const mSession = await ApiSession.signIn(m.user);
      const [ra, rg] = [syntheticRecipient({ addressLine: `${injection.categoryName} Road 7` }), syntheticRecipient()];
      const note = `${injection.categoryName} ${syntheticCollectionNote()}`;
      const reason = `${injection.categoryName} ${syntheticVoidReason()}`;
      const a = await deliveredOrder(mSession, await plainOrder(api, k, products, ra), d1);
      const gPlaced = await guestReviewOrder(playwright, 'plain', products, rg);
      const g = await deliveredOrder(mSession, gPlaced, d1);
      const payableA = storedOrderOf(a.trackingNumber).originalTotal;
      const payableG = storedOrderOf(g.trackingNumber).originalTotal;
      const amountA = moneySum(payableA, '7.31');
      const amountG = moneySum(payableG, '5.17');
      const kPage = await userContext(browser, k, null);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      const staffRecorded = recordPage(m.page);
      const customerRecorded = recordPage(kPage.page);
      const caching = recordOrderCaching([m.context, kPage.context, guest]);
      const staffWatch = watchForInjection(m.page);
      const collection = collectionUi(m.page);
      const titles: string[] = [];
      const stored: string[] = [];
      try {
        let requestId = '';
        await test.step('M records A with a markup note, voids it with a markup reason and records G; the page shows them as text', async () => {
          await openCollectionDetail(m.page, a);
          await collection.openRecord(a.trackingNumber);
          await collection.fillRecord({ amount: amountA });
          const recorded = await collection.record({ note });
          requestId = recorded.headers()['x-request-id'] ?? '';
          expect(recorded.headers()['cache-control'], 'the record answer is no-store').toBe('no-store');
          expectRecordRequestBody(recorded.request().postData());
          await expectCollectionAnswer(recorded, a, collectedExpectation(payableA, amountA, { actor: m.user.username, note }));
          await collection.openPayment();
          await expect(collection.payment).toContainText(note);
          titles.push(await m.page.title());
          stored.push(await storedText(m.page));
          await collection.openVoid();
          const voided = await collection.void(reason);
          expect(voided.headers()['cache-control'], 'the void answer is no-store').toBe('no-store');
          // Ticket 35 (D14, A7): the void withdraws the pending excess request the record opened.
          await expectCollectionAnswer(voided, a, { entries: 1, voided: 1, refund: refundCheck({
            refundable: '0.00',
            refunds: [{ source: 'COLLECTION_EXCESS', state: 'WITHDRAWN', requestedAmount: '7.31', decidedBy: m.user.username }],
          }) });
          await collection.openPayment();
          await collection.open(collection.earlier);
          await expect(collection.earlier).toContainText(reason);
          titles.push(await m.page.title());
          stored.push(await storedText(m.page));

          await openCollectionDetail(m.page, g);
          await collection.openRecord(g.trackingNumber);
          await collection.fillRecord({ amount: amountG });
          await expectCollectionAnswer(await collection.record({ note }), g,
            collectedExpectation(payableG, amountG, { actor: m.user.username, note }));
          await staffWatch.assertInert();
        });

        await test.step('the Customer and the guest see the Delivered state and the Paid line but never the note or reason', async () => {
          await expectCustomerOrder(kPage.page, a, 'DELIVERED', [note, reason, amountA, m.user.username]);
          const gPage = await guest.newPage();
          const guestRecorded = recordPage(gPage);
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          await trackOrder(gPage, g.trackingNumber, gPlaced.password);
          await expectGuestView(gPage, 'DELIVERED', [note, m.user.username, rg.recipientName]);
          const gRefund = refundRequestUi(gPage);
          await expect(gRefund.chipRequested, 'the excess opened a refund request the guest sees').toBeVisible();
          await expect(gRefund.anyYourReason, 'an excess request has no customer reason').toHaveCount(0);
          await expect(gPage.getByRole('main'), 'the Paid line shows the active collection').toContainText(`৳${Number(amountG).toLocaleString('en-US', { minimumFractionDigits: 2 })}`);
          await customerRecorded.settled();
          await guestRecorded.settled();
          const read = [...customerRecorded.calls, ...guestRecorded.calls].map((call) => call.text).join('\n');
          expect(guestRecorded.calls.some((call) => call.path === guestTrackingRoutes.current && call.status === 200),
            'positive control: the guest read its Order').toBe(true);
          expect(holdsAny(read, [...encodedForms(note), ...encodedForms(reason), amountA, '"collections"', '"excess"']),
            'no answer a customer or guest read holds the note, reason, voided amount or collection keys').toBe(false);
        });

        const values = [a.trackingNumber, g.trackingNumber, ra.recipientName, ra.mobile, ra.addressLine, rg.recipientName,
          rg.mobile, rg.addressLine, gPlaced.password, k.email, note, reason, amountA, amountG].flatMap(encodedForms);
        await test.step('no value in a URL, title, stored text or console line', async () => {
          await staffRecorded.settled();
          expect(holdsAny([...staffRecorded.urls, ...customerRecorded.urls].join('\n'), values), 'no value in a URL').toBe(false);
          expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
          expect(holdsAny(stored.join('\n'), values), 'no value in storage or cookies').toBe(false);
          expect(holdsAny([...staffRecorded.console, ...customerRecorded.console].join('\n'), values),
            'no value in the console').toBe(false);
        });

        await test.step('every collection answer is no-store; the API log holds the status line and none of the values', async () => {
          const answers = staffRecorded.calls.filter((call) => call.method === 'POST' && /\/collection(\/void)?$/.test(call.path));
          expect(answers.length > 0, 'positive control: collection answers were recorded').toBe(true);
          for (const call of answers) expect(call.status, 'the collection commands were accepted').toBe(200);
          expect(caching.length > answers.length, 'positive control: Order reads were recorded').toBe(true);
          for (const answer of caching) {
            expect(answer.cacheControl, `an ${answer.path.match(orderAnswer)?.[1]} answer is no-store`).toBe('no-store');
          }
          let slice = '';
          await expect.poll(() => {
            const log = readFileSync(apiLogPath);
            slice = completeLogLines(log.subarray(logOffset).toString('utf8'));
            return hasStatusLog(slice, requestId, 200);
          }, { message: 'the API log has the record status line', timeout: 10_000 }).toBe(true);
          // The record time is not a value: an amount such as 43.56 can match a timestamp's seconds (13:46:43.563Z).
          const unstamped = slice.replace(/"@timestamp":"[^"]*"/g, '');
          expect(holdsAny(unstamped, values), 'the log holds no Order value, password, amount, note or reason').toBe(false);
        });
      } finally {
        await guest.close();
        await kPage.context.close();
        await m.context.close();
      }
    });
});
