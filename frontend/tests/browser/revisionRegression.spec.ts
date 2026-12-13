import { readFileSync, statSync } from 'node:fs';
import type { BrowserContext } from '@playwright/test';
import { holdNext, loseFirstResponse, recordPage, storedText } from './accountRecoverySupport';
import { apiStaff } from './apiSession';
import { expect, getProduct, priceProduct, staffContext, updateProduct } from './catalogSupport';
import { signInWithCart, test } from './cartSupport';
import {
  cancelInPage, defaultCutoff, expectCancelledDetail, isCustomerCancelRequest, openCustomerOrder, readCutoff, staffCancelUi,
} from './cancellationSupport';
import { syntheticRecipient } from './checkoutSupport';
import { discountApi } from './discountSupport';
import {
  cashPattern, deliveryPerson, deliveryUi, deliveryItems, expectDeliveryItem, openDispatchDetail, pickUpInPage, readyOrder,
  settledGoto, userContext,
} from './dispatchSupport';
import { expectTrackedOrder, guestTrackingRoutes, trackOrder } from './guestTrackingSupport';
import { moneyFingerprint } from './manualReviewSupport';
import { detailUi, expectSame, holdsAny } from './orderHistorySupport';
import { encodedForms } from './profileSupport';
import {
  accountRevisionOrder, contentsCopy, contentsUi, countRevisionCalls, expectedRevisedTotals, expectRevisedCustomerView,
  expectRevisionRefusal, expectTotalsLine, guestRevisionOrder, isRevisionRequest, reviseInPage, reviseUi,
  revisedOrder, revisionRows, seedRevisionProducts, storedRevisionNumber, syntheticAgreementNote, takaRegExp,
} from './revisionSupport';
import {
  expectStaffDetailResponse, expectStaffError, orderVersion, staffDetailResponseWhere, statusEvents, storedOrderOf,
} from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, injection, openStorefront, watchForInjection } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiLogPath, frontendUrl } from './testApi';

/**
 * Ticket 39 T6 regression, security and recovery specs (E2E-39-11…15). The cutoff is read, never changed. No Tracking
 * Number, id, password, recipient, product or note is written to a title or message. Line numbers: `pack` is line 1 and
 * `plain` line 2 of the `threePack` and `twoPackOnePlain` Orders.
 *
 * Written test-first on 2026-12-13. Before the feature each test fails at its first positive control: the staff detail
 * has no **Reduce or remove** and the revise route answers 404.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t39', '@t39-T6', ...extra] });

/** The Order and cutoff routes whose every answer is `no-store`. */
const orderAnswer = /^\/api\/(staff\/orders|user\/me\/orders|guest-orders|admin\/settings\/cancellation-cutoff)(\/|$)/;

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

test.describe('E2E-39-11 promotion expiry and catalog edits never reprice a revision', () => {
  test('E2E-39-11 after the Discount ends, the price rises and the sale unit changes, a reduction keeps 27.00 and the placed unit',
    t6('@regression', '@cross-14-39', '@cross-16-39'), async ({ page, browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedRevisionProducts(admin, 'Revise reprice');
      const k = await registerThroughApi(api);
      const p = await accountRevisionOrder(api, k, 'threePack', products);
      const stored = storedOrderOf(p.trackingNumber);
      const figures = expectedRevisedTotals(stored, [2, 1]);
      const money = moneyFingerprint(p.trackingNumber);
      const placedUnit = 'Strip of 10 tablets';
      const m = await staffContext(browser, 'moderator');
      try {
        await test.step('A ends the Discount, raises the price and changes the sale unit text in the catalog', async () => {
          await discountApi(admin).end(products.packDiscount);
          const priced = await priceProduct(admin, await getProduct(admin, products.pack.id), '40.00');
          await updateProduct(admin, priced, { saleUnit: 'Strip of 20 tablets' });
        });

        await test.step('M reduces pack to 2 in the browser and reloads: the accepted unit price 27.00 and the placed unit', async () => {
          await openDispatchDetail(m.page, p);
          const answer = await reviseInPage(m.page, { [products.pack.name]: 2 }, syntheticAgreementNote(), 2);
          await expectStaffDetailResponse(answer, stored,
            { id: p.orderId, version: orderVersion(p.trackingNumber), revised: { revisions: 1, quantities: [2, 1] } });
          await openDispatchDetail(m.page, p, { revised: { revisions: 1, quantities: [2, 1] } });
          const ui = reviseUi(m.page);
          await expect(ui.line(products.pack.name).first()).toContainText(placedUnit);
          await expect(ui.line(products.pack.name).first()).toContainText(takaRegExp('27.00'));
          await expect(ui.main).not.toContainText('Strip of 20 tablets');
          await expectTotalsLine(m.page, contentsCopy.currentTotal, figures.total);
          await expect(contentsUi(m.page).rows, 'no extra line: pack and plain only').toHaveCount(2);
        });

        await test.step('K reloads the Order: the same unit and price, the revised total; the storefront shows the new price', async () => {
          await signInWithCart(page, k);
          await openCustomerOrder(page, p, 'SELF_SERVICE', { quantities: [2, 1] });
          await expect(detailUi(page).line(products.pack.name)).toContainText(placedUnit);
          await expect(detailUi(page).line(products.pack.name)).toContainText(takaRegExp('27.00'));
          await expectRevisedCustomerView(page, { names: [products.pack.name, products.plain.name], originals: [3, 1],
            quantities: [2, 1], figures });
          await openStorefront(page, `/products/${products.pack.id}`);
          await expect(page.getByRole('main'), 'positive control: the storefront shows the new price')
            .toContainText(takaRegExp('40.00'));
        });

        await test.step('SQL: the accepted snapshot and money are unchanged', async () => {
          expect(revisionRows(p.trackingNumber)).toHaveLength(1);
          expectSame(moneyFingerprint(p.trackingNumber), money, 'the accepted snapshot is unchanged');
        });
      } finally {
        await m.context.close();
      }
    });
});

test.describe('E2E-39-12 revision versus pickup from two browsers', () => {
  test('E2E-39-12 a pickup before the save wins (409); a revision before a stale pickup card wins (changed notice)',
    t6('@regression', '@cross-40-39'), async ({ browser, actors, api }) => {
      test.setTimeout(360_000);
      const admin = await actors('admin');
      const products = await seedRevisionProducts(admin, 'Revise race');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const d1 = await deliveryPerson(api);
      const p = await readyOrder(mod.session, await accountRevisionOrder(api, k, 'threePack', products), d1);
      const p2 = await readyOrder(mod.session, await accountRevisionOrder(api, k, 'threePack', products), d1);
      const m = await staffContext(browser, 'moderator');
      const dp = await userContext(browser, d1.user);
      try {
        const delivery = deliveryUi(dp.page);
        const ui = reviseUi(m.page);
        await test.step('(a) M has the dialog open; D1 picks P up; M saves: 409, reload, Out for delivery, stale notice, no control', async () => {
          await delivery.open();
          await delivery.selectTab('READY_FOR_DELIVERY');
          await openDispatchDetail(m.page, p);
          const reread = staffDetailResponseWhere(m.page);
          const answer = await reviseInPage(m.page, { [products.pack.name]: 2 }, syntheticAgreementNote(), 2, async () => {
            expect((await pickUpInPage(dp.page, p.trackingNumber)).status(), 'D1 picked P up').toBe(200);
          });
          await expectRevisionRefusal(answer);
          const detail = await expectStaffDetailResponse(await reread, storedOrderOf(p.trackingNumber),
            { id: p.orderId, version: orderVersion(p.trackingNumber) });
          expect(detail.status).toBe('OUT_FOR_DELIVERY');
          await expect(ui.staleNotice).toBeVisible();
          await expect(ui.statusChip('OUT_FOR_DELIVERY')).toBeVisible();
          await expect(ui.reduceAction).toHaveCount(0);
          expect(revisionRows(p.trackingNumber), 'no revision record').toEqual([]);
          const item = (await deliveryItems(d1.session, 'OUT_FOR_DELIVERY')).find((entry) => entry.trackingNumber === p.trackingNumber);
          expect(item, 'P is on D1\'s Out list').toBeDefined();
          expectDeliveryItem(item, { stored: storedOrderOf(p.trackingNumber), id: p.orderId, status: 'OUT_FOR_DELIVERY' });
        });

        await test.step('(b) D1\'s card for Ready P2 is open; M revises P2 (pack only); D1 presses Picked up: refused, changed notice', async () => {
          await delivery.open();
          await delivery.selectTab('READY_FOR_DELIVERY');
          await expect(delivery.card(p2.trackingNumber)).toBeVisible();
          await openDispatchDetail(m.page, p2);
          const answer = await reviseInPage(m.page, { [products.pack.name]: 2 }, syntheticAgreementNote(), 2);
          await expectStaffDetailResponse(answer, storedOrderOf(p2.trackingNumber), { id: p2.orderId,
            version: orderVersion(p2.trackingNumber), revised: { revisions: 1, quantities: [2, 1] } });
          const events = statusEvents(p2.trackingNumber);
          await expectStaffError(await pickUpInPage(dp.page, p2.trackingNumber), 409, 'STALE_UPDATE');
          await expect(delivery.changed).toBeVisible();
          expectSame(statusEvents(p2.trackingNumber), events, 'no pickup row was written');
          await delivery.reload();
          const listed = await delivery.selectTab('READY_FOR_DELIVERY');
          const item = listed.items.find((entry) => entry.trackingNumber === p2.trackingNumber);
          expect(item, 'P2 stays Ready').toBeDefined();
          expectDeliveryItem(item, { stored: storedOrderOf(p2.trackingNumber), id: p2.orderId, status: 'READY_FOR_DELIVERY',
            revised: { quantities: [2, 1] } });
          await expect(delivery.card(p2.trackingNumber)).toContainText(
            cashPattern(expectedRevisedTotals(storedOrderOf(p2.trackingNumber), [2, 1]).total));
        });
      } finally {
        await dp.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-39-13 double submit and lost answers', () => {
  test('E2E-39-13 a held save sends once; a lost answer reloads showing the revision and "Your revision went through."',
    t6('@recovery'), async ({ browser, actors, api }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedRevisionProducts(admin, 'Revise recovery');
      const k = await registerThroughApi(api);
      const p = await accountRevisionOrder(api, k, 'threePack', products);
      const s = await accountRevisionOrder(api, k, 'threePack', products);
      const m = await staffContext(browser, 'moderator');
      try {
        const ui = reviseUi(m.page);
        await test.step('(a) a held save: Save is disabled, a double press sends one request, one record', async () => {
          const recorded = recordPage(m.page);
          await openDispatchDetail(m.page, p);
          await ui.reduceAction.click();
          await expect(ui.reviseHeading).toBeVisible();
          await ui.input(products.pack.name).fill('2');
          await ui.note.fill(syntheticAgreementNote());
          const release = await holdNext(m.page, isRevisionRequest);
          const sent = m.page.waitForRequest((request) => isRevisionRequest(new URL(request.url()), request.method()));
          await ui.save(2).dblclick();
          await sent;
          await expect(ui.anySave, 'disabled while held').toBeDisabled();
          release();
          await expect(ui.revised).toBeVisible();
          await recorded.settled();
          expect(countRevisionCalls(recorded), 'one revision request').toBe(1);
          expect(revisionRows(p.trackingNumber), 'one revision record').toHaveLength(1);
        });

        await test.step('(b) a lost answer: the page reloads showing the revised contents and the went-through notice; one record', async () => {
          const recorded = recordPage(m.page);
          const stored = storedOrderOf(s.trackingNumber);
          await openDispatchDetail(m.page, s);
          const answers = await loseFirstResponse(m.page, isRevisionRequest);
          const reread = staffDetailResponseWhere(m.page);
          await ui.reduceAction.click();
          await ui.input(products.pack.name).fill('2');
          await ui.note.fill(syntheticAgreementNote());
          await ui.save(2).click();
          const detail = await expectStaffDetailResponse(await reread, stored,
            { id: s.orderId, version: orderVersion(s.trackingNumber), revised: { revisions: 1, quantities: [2, 1] } });
          expect(detail.revisions, 'the reload shows the revision').toHaveLength(1);
          await expect(ui.reviseWentThrough).toBeVisible();
          expect(answers.map((answer) => answer.status), 'the server answered once').toEqual([200]);
          await recorded.settled();
          expect(countRevisionCalls(recorded), 'no second POST').toBe(1);
          expect(revisionRows(s.trackingNumber), 'one revision record').toHaveLength(1);
          await m.page.unrouteAll({ behavior: 'ignoreErrors' });
        });
      } finally {
        await m.context.close();
      }
    });
});

test.describe('E2E-39-14 the note and private data stay private', () => {
  test('E2E-39-14 a markup note shows as text to staff only; no value in URLs, titles, storage, console or the log',
    t6('@security'), async ({ browser, actors, api, playwright }) => {
      test.setTimeout(300_000);
      const logOffset = statSync(apiLogPath).size;
      const admin = await actors('admin');
      const products = await seedRevisionProducts(admin, 'Revise privacy');
      const k = await registerThroughApi(api);
      const [rk, rg] = [syntheticRecipient(), syntheticRecipient()];
      const note = `${injection.categoryName} ${syntheticAgreementNote()}`;
      const p = await accountRevisionOrder(api, k, 'threePack', products, rk);
      const g = await guestRevisionOrder(playwright, 'threePack', products, rg);
      const m = await staffContext(browser, 'moderator');
      const customer = await userContext(browser, k, null);
      const guest = await browser.newContext({ baseURL: frontendUrl });
      const staffRecorded = recordPage(m.page);
      const customerRecorded = recordPage(customer.page);
      const watch = watchForInjection(m.page);
      const caching = recordOrderCaching([m.context, customer.context, guest]);
      const titles: string[] = [];
      const stored: string[] = [];
      try {
        let requestId = '';
        const gPage = await guest.newPage();
        const guestRecorded = recordPage(gPage);
        await test.step('M revises P and G with the markup note; the History shows it as literal text', async () => {
          for (const order of [p, g]) {
            await openDispatchDetail(m.page, order);
            const answer = await reviseInPage(m.page, { [products.pack.name]: 2 }, note, 2);
            requestId = answer.headers()['x-request-id'] ?? requestId;
            expect(answer.headers()['cache-control'], 'the revision answer is no-store').toBe('no-store');
            await expectStaffDetailResponse(answer, storedOrderOf(order.trackingNumber), { id: order.orderId,
              version: orderVersion(order.trackingNumber), revised: { revisions: 1, quantities: [2, 1] } });
            const ui = reviseUi(m.page);
            await openDispatchDetail(m.page, order, { revised: { revisions: 1, quantities: [2, 1] } });
            await ui.open(ui.history);
            await expect(ui.history).toContainText(note);
            titles.push(await m.page.title());
            stored.push(await storedText(m.page));
          }
          await watch.assertInert();
        });

        await test.step('the Customer and the guest see the revised Order but never the note or the staff actor', async () => {
          await openCustomerOrder(customer.page, p, 'SELF_SERVICE', { quantities: [2, 1] });
          expect(holdsAny(await detailUi(customer.page).main.innerText(), [note, m.user.username]), 'no note or actor for K')
            .toBe(false);
          titles.push(await customer.page.title());
          stored.push(await storedText(customer.page));
          await settledGoto(gPage, guestTrackingRoutes.formPage);
          const tracked = await trackOrder(gPage, g.trackingNumber, g.password);
          expectTrackedOrder(await tracked.current!.json(), storedOrderOf(g.trackingNumber),
            { placedAt: g.placedAt, cancellation: 'SELF_SERVICE', quantities: [2, 1] });
          expect(holdsAny(await gPage.locator('main').innerText(), [note, m.user.username]), 'no note or actor for the guest')
            .toBe(false);
          titles.push(await gPage.title());
          stored.push(await storedText(gPage));
          await customerRecorded.settled();
          await guestRecorded.settled();
          for (const recorded of [customerRecorded, guestRecorded]) {
            expect(holdsAny(recorded.calls.map((call) => call.text).join('\n'), [...encodedForms(note), m.user.username]),
              'no customer or guest answer holds the note or the actor').toBe(false);
          }
        });

        const values = [p.trackingNumber, g.trackingNumber, rk.recipientName, rk.mobile, rk.addressLine, rg.recipientName,
          rg.mobile, rg.addressLine, g.password, note, products.pack.name, products.plain.name].flatMap(encodedForms);
        await test.step('no value in a URL, title, stored text or console line; every answer no-store', async () => {
          await staffRecorded.settled();
          const all = [staffRecorded, customerRecorded, guestRecorded];
          expect(holdsAny(all.flatMap((recorded) => recorded.urls).join('\n'), values), 'no value in a URL').toBe(false);
          expect(holdsAny(titles.join('\n'), values), 'no value in a title').toBe(false);
          expect(holdsAny(stored.join('\n'), values), 'no value in storage or cookies').toBe(false);
          expect(holdsAny(all.flatMap((recorded) => recorded.console).join('\n'), values), 'no value in the console').toBe(false);
          expect(caching.length > 0, 'positive control: Order answers were recorded').toBe(true);
          for (const answer of caching) expect(answer.cacheControl, 'every Order answer is no-store').toBe('no-store');
        });

        await test.step('the API log holds the status line and none of the values', async () => {
          let slice = '';
          await expect.poll(() => {
            slice = completeLogLines(readFileSync(apiLogPath).subarray(logOffset).toString('utf8'));
            return hasStatusLog(slice, requestId, 200);
          }, { message: 'the API log has the revision status line', timeout: 10_000 }).toBe(true);
          expect(holdsAny(slice, values), 'the log holds no Order value, password or note').toBe(false);
        });
      } finally {
        await guest.close();
        await customer.context.close();
        await m.context.close();
      }
    });
});

test.describe('E2E-39-15 customer views after several revisions and a later cancellation', () => {
  test('E2E-39-15 K sees the latest contents, cancels the revised Order; staff History lists both revisions then the cancellation',
    t6('@cross-30-39', '@cross-33-39', '@cross-38-39'), async ({ browser, actors, api }) => {
      test.setTimeout(300_000);
      const admin = await actors('admin');
      const products = await seedRevisionProducts(admin, 'Revise cancel');
      const k = await registerThroughApi(api);
      const mod = await apiStaff(api, 'MODERATOR');
      const adm = await apiStaff(api, 'ADMIN');
      const p = await accountRevisionOrder(api, k, 'threePack', products);
      const money = moneyFingerprint(p.trackingNumber);
      const customer = await userContext(browser, k);
      const m = await staffContext(browser, 'moderator');
      try {
        await test.step('K opens the Order and leaves the page open; M revises it twice through the API', async () => {
          await openCustomerOrder(customer.page, p, 'SELF_SERVICE');
          const first = await revisedOrder(mod.session, p, { 1: 2 });
          await revisedOrder(mod.session, p, { 1: 1, 2: 0 }, { from: first });
          expect(revisionRows(p.trackingNumber), 'two revision records').toHaveLength(2);
        });

        await test.step('K\'s settled reload shows the latest lines and "Originally", no partial state; the cutoff is the default', async () => {
          await openCustomerOrder(customer.page, p, 'SELF_SERVICE', { quantities: [1, 0] });
          await expectRevisedCustomerView(customer.page, { names: [products.pack.name, products.plain.name], originals: [3, 1],
            quantities: [1, 0], figures: expectedRevisedTotals(storedOrderOf(p.trackingNumber), [1, 0]) });
          expect((await readCutoff(adm.session)).cutoff, 'positive control: the default cutoff').toBe(defaultCutoff);
        });

        await test.step('K cancels the Placed Order (self-service) and reloads: Cancelled with the same revised lines', async () => {
          await expectCancelledDetail(await cancelInPage(customer.page, isCustomerCancelRequest), p, { quantities: [1, 0] });
          await openCustomerOrder(customer.page, p, 'NONE', { quantities: [1, 0] });
          await expect(detailUi(customer.page).line(products.plain.name)).toHaveCount(1);
        });

        await test.step('M opens the Order: History lists revision v2, v3 and then the customer cancellation', async () => {
          const detail = await openDispatchDetail(m.page, p, { revised: { revisions: 2, quantities: [1, 0] } });
          const ui = reviseUi(m.page);
          await ui.open(ui.history);
          const text = await ui.history.innerText();
          expect(detail.history.at(-1)!.byCustomer, 'the last entry is the customer cancellation').toBe(true);
          const entries = [ui.anyRevisionLine(2), ui.anyRevisionLine(3), staffCancelUi(m.page).byCustomerLine(detail.history.at(-1)!.at)];
          for (const entry of entries) await expect(entry).toBeVisible();
          // Ordered by each entry's own text (distinct per entry), not by minute-resolution times that may coincide.
          const positions = await Promise.all(entries.map(async (entry) => text.indexOf((await entry.innerText()).trim())));
          expect(positions.every((position) => position >= 0), 'every entry is listed').toBe(true);
          expect([...positions].sort((a, b) => a - b), 'the entries are in API order').toEqual(positions);
          expect(new Set(positions).size, 'three distinct entries').toBe(3);
          await expect(ui.reduceAction, 'no control on a Cancelled Order').toHaveCount(0);
        });

        await test.step('SQL: the accepted snapshot is unchanged; two records; the revision number is 3', async () => {
          expectSame(moneyFingerprint(p.trackingNumber), money, 'the original snapshot is unchanged');
          expect(storedRevisionNumber(p.trackingNumber)).toBe(3);
        });
      } finally {
        await m.context.close();
        await customer.context.close();
      }
    });
});
