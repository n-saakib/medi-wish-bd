import { formatDateTime, otherCode, recordPage, type RecordedCall } from './accountRecoverySupport';
import { createCategory, expect, getProduct, token, updateProduct } from './catalogSupport';
import { addFromCard, deactivateProduct, openCart, repriceProduct, seedCartProduct, test } from './cartSupport';
import {
  checkoutUi, expectPlacementResponse, fillRecipient, openCheckoutByLink, placeGuestOrderThroughApi, placementResponseWhere,
  ready, secretForms, seedDiscountedProduct, storedOrders, syntheticRecipient,
} from './checkoutSupport';
import { cancelUi } from './cancellationSupport';
import { expectTracker } from './deliveryOutcomeSupport';
import { allDiscounts, discountApi } from './discountSupport';
import {
  accessCookie, browserStoreText, endTracking, expectAccessNotice, expectEmptyForm, expectEmptyValue, expectRefusedTrack,
  expectTextHolds, expectTracked, expectTrackedView, guestTrackingCopy, guestTrackingRoutes, isCurrentRequest, mainTrackingLinks, trackingResponseWhere,
  trackingUi, trackOrder,
} from './guestTrackingSupport';
import { expectSame, holdsAny, orderHistoryCopy, orderSnapshot, type CustomerOrderStatus } from './orderHistorySupport';
import { syntheticMobile, urlScanText } from './profileSupport';
import { word } from './searchSupport';
import { openStorefront, pageTitle, storefront } from './storefrontSupport';
import { apiUrl } from './testApi';

/**
 * Ticket 30 T5 page specs (E2E-30-01, 02, 04): `/track` and `/track/order` against the real jar, PostgreSQL and the
 * built Next server. Each test places its own guest Orders and keeps within its lookup budget (e2e plan, Fixtures); no
 * Tracking Number, password, Order id or recipient is written to a title or log, and assertion messages name the step.
 *
 * Written test-first on 2026-12-08. Before the feature each test fails at its first positive control: the header has no
 * **Track order** link and `/track` answers 404 (no "Track your order" heading).
 */
const t5 = (...extra: string[]) => ({ tag: ['@t30', '@t30-T5', ...extra] });

/** The guest-order API calls in `calls` from index `from` on. */
function trackingCalls(calls: RecordedCall[], from = 0): RecordedCall[] {
  return calls.slice(from).filter((call) => call.path === guestTrackingRoutes.lookup || call.path === guestTrackingRoutes.current);
}

test.describe('E2E-30-01 shared mobile', () => {
  test('E2E-30-01 I1: Orders A and B share a mobile; only the right pair opens each, across reload, Back and Forward',
    t5('@cross-25-30'), async ({ page, actors, playwright }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Track ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} tracked`, '21.00');
      const q = await seedCartProduct(admin, category.id, `${word()} other`, '13.00');
      const mobile = syntheticMobile();
      const recorded = recordPage(page);
      const checkout = checkoutUi(page);
      const ui = trackingUi(page);
      const titles: string[] = [];
      const keepTitle = async () => { titles.push(await page.title()); };

      const a = { trackingNumber: '', password: '', placedAt: '' };
      await test.step('step 1: a guest places A with mobile M in the browser; the Order placed view has no tracking link', async () => {
        await openStorefront(page, `/categories/${category.id}`);
        await addFromCard(storefront(page).card(p.name), p.name);
        await openCart(page);
        await openCheckoutByLink(page);
        await ready(checkout, { items: '21.00' });
        await fillRecipient(checkout, syntheticRecipient({ mobile }));
        const answered = placementResponseWhere(page);
        await checkout.placeOrder.click();
        const placed = await expectPlacementResponse(await answered, { status: 201, guest: true });
        await expect(checkout.placedHeading).toBeVisible();
        Object.assign(a, { trackingNumber: (await checkout.trackingCode.innerText()).trim(),
          password: (await checkout.passwordCode.innerText()).trim(), placedAt: placed.order.placedAt });
        expect(a.trackingNumber === placed.order.trackingNumber, 'the view shows A\'s Tracking Number').toBe(true);
        expect(a.password === placed.guestPassword, 'the view shows A\'s password').toBe(true);
        await expect(mainTrackingLinks(page), 'no tracking link on the guest Order placed view (C17)').toHaveCount(0);
        await keepTitle();
      });

      const b = await test.step('step 2: B (Q × 2, mobile M) is placed through the API in another context', () =>
        placeGuestOrderThroughApi(playwright, [{ productId: q.id, quantity: 2 }], syntheticRecipient({ mobile })));
      const [storedA] = storedOrders({ trackingNumbers: [a.trackingNumber] });
      const [storedB] = storedOrders({ trackingNumbers: [b.trackingNumber] });
      const snapshots = orderSnapshot([a.trackingNumber, b.trackingNumber]);
      expect(snapshots.map((order) => order.customerUsername), 'A and B are guest Orders').toEqual([null, null]);

      await test.step('step 3: the header Track order link opens an empty /track; placement granted no access (R1)', async () => {
        await recorded.settled();
        const callsFrom = recorded.calls.length;
        await ui.headerLink.click();
        await expectEmptyForm(page);
        await expect(page, 'the /track title').toHaveTitle(pageTitle(guestTrackingCopy.title));
        await keepTitle();
        await recorded.settled();
        expect(trackingCalls(recorded.calls, callsFrom), 'no lookup or GET current was sent').toEqual([]);
      });

      let viewText = '';
      await test.step('step 4: A with B\'s password is the generic failure; A\'s pair in lower case without hyphens opens A', async () => {
        await expectRefusedTrack(await trackOrder(page, a.trackingNumber, b.password), 401);
        await expect(ui.alertWith(guestTrackingCopy.mismatch)).toBeVisible();
        await expect(page).toHaveURL(guestTrackingRoutes.formPage);
        expect(await ui.trackingNumber.inputValue() === a.trackingNumber, 'the Tracking Number is kept').toBe(true);
        await expectEmptyValue(ui.password, 'the password is cleared');
        await expect(ui.lines).toHaveCount(0);
        expect(holdsAny(await ui.main.innerText(), [p.name, q.name]), 'nothing of A or B shows').toBe(false);
        await keepTitle();

        const answer = await trackOrder(page, a.trackingNumber.toLowerCase(), a.password.toLowerCase().replace(/-/g, ''));
        await expectTracked(answer, storedA, a.placedAt);
        await expectTrackedView(page, storedA, a.placedAt);
        await expect(page, 'the /track/order title').toHaveTitle(pageTitle(guestTrackingCopy.orderTitle));
        await expect(ui.lines).toHaveCount(1);
        await expect(ui.line(p.name)).toBeVisible();
        expect(await ui.disclosure.evaluate((element) => (element as HTMLDetailsElement).open), 'closed on arrival').toBe(false);
        await ui.disclosureSummary.click();
        await expectTextHolds(ui.disclosure, `${storedA.recipientName} · ${storedA.mobile}`, 'A\'s recipient and mobile');
        await expectTextHolds(ui.disclosure, `${storedA.addressLine}, ${storedA.city}`, 'A\'s address');
        await expect(ui.disclosure).toContainText(formatDateTime(a.placedAt));
        await keepTitle();
        viewText = await ui.main.innerText();
      });

      await test.step('step 5: a reload keeps A after a 200 read and no lookup; Back shows the empty form; Forward shows A', async () => {
        await recorded.settled();
        const callsFrom = recorded.calls.length;
        const reread = trackingResponseWhere(page, isCurrentRequest);
        await page.reload();
        expect((await reread).status(), 'the read after the reload').toBe(200);
        await expectTrackedView(page, storedA, a.placedAt);
        await ui.disclosureSummary.click();
        expect(await ui.main.innerText() === viewText, 'A is unchanged after the reload').toBe(true);
        await recorded.settled();
        expect(trackingCalls(recorded.calls, callsFrom).filter((call) => call.path === guestTrackingRoutes.lookup),
          'no lookup on reload').toEqual([]);

        await page.goBack();
        await expectEmptyForm(page);
        const forward = trackingResponseWhere(page, isCurrentRequest);
        await page.goForward();
        expect((await forward).status(), 'the read after Forward').toBe(200);
        await expectTrackedView(page, storedA, a.placedAt);
        await keepTitle();
      });

      await test.step('step 6: Track another order ends access; B\'s pair then shows only B', async () => {
        await endTracking(page);
        await keepTitle();
        await expectTracked(await trackOrder(page, b.trackingNumber, b.password), storedB, b.placedAt);
        await expectTrackedView(page, storedB, b.placedAt);
        await expect(ui.line(q.name)).toContainText(orderHistoryCopy.lineMeta(q.saleUnit, 2, '৳'));
        expect((await ui.main.innerText()).includes(p.name), 'no text of A\'s line remains').toBe(false);
        expect(await accessCookie(page.context()) !== null, 'B\'s access is held').toBe(true);
        await keepTitle();
      });

      await test.step('no URL, title or console message holds a Tracking Number or password; A and B are unchanged', async () => {
        await recorded.settled();
        const secrets = [a.trackingNumber, b.trackingNumber, ...secretForms(a.password), ...secretForms(b.password)];
        const scanned = [
          ...recorded.urls.map(urlScanText),
          ...recorded.calls.map((call) => urlScanText(`${apiUrl}${call.path}${call.query}`)),
          ...titles, ...recorded.console,
        ];
        expect(scanned.some((text) => holdsAny(text, secrets)), 'no URL, title or console line holds a credential').toBe(false);
        expectSame(orderSnapshot([a.trackingNumber, b.trackingNumber]), snapshots, 'A and B are unchanged');
      });
    });
});

test.describe('E2E-30-02 accepted snapshot', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('E2E-30-02 the tracked Order shows its full contents and accepted snapshot after catalog and Discount changes',
    t5('@cross-14-30', '@cross-16-30', '@cross-25-30'), async ({ page, actors, playwright }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Snapshot ${token()}`);
      const { product: a, discountId } = await seedDiscountedProduct(admin, category.id, `${word()} Cetrizol`);
      const b = await seedCartProduct(admin, category.id, `${word()} Strips`, '135.00', null, { saleUnit: 'Box of 10 strips' });
      const g = await placeGuestOrderThroughApi(playwright,
        [{ productId: a.id, quantity: 2 }, { productId: b.id, quantity: 1 }], syntheticRecipient());
      const [stored] = storedOrders({ trackingNumbers: [g.trackingNumber] });
      const renamed = `${a.name} renamed`;
      const ui = trackingUi(page);

      await test.step('the Admin reprices and renames A, ends its Discount and deactivates B', async () => {
        await repriceProduct(admin, a.id, '50.00', '60.00');
        await updateProduct(admin, await getProduct(admin, a.id), { name: renamed });
        const discount = (await allDiscounts(admin, 'ACTIVE')).find((item) => item.id === discountId);
        expect(discount, 'A\'s Discount is active').toBeDefined();
        await discountApi(admin).end(discount!);
        await deactivateProduct(admin, b.id);
      });

      await test.step('tracking G shows the stored snapshot in Dhaka time; the disclosure opens to the recipient as placed', async () => {
        await page.goto(guestTrackingRoutes.formPage);
        expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'the browser runs in Los Angeles')
          .toBe('America/Los_Angeles');
        const body = await expectTracked(await trackOrder(page, g.trackingNumber, g.password), stored, g.placedAt);
        expect(body.summary.saving, 'saving is the stored saving').toBe(stored.savingTotal);
        expect(Number(body.summary.saving), 'the Order had a saving').toBeGreaterThan(0);
        // Dhaka is 13–14 hours ahead of Los Angeles, so the Dhaka text cannot equal the Los Angeles one.
        await expectTrackedView(page, stored, g.placedAt);
        await expect(ui.line(a.name)).toContainText(orderHistoryCopy.lineMeta(a.saleUnit, 2, '৳'));
        await expect(ui.main, 'the original name, not the rename').not.toContainText(renamed);
        await ui.disclosureSummary.click();
        expect(await ui.disclosure.evaluate((element) => (element as HTMLDetailsElement).open), 'opened').toBe(true);
        await expectTextHolds(ui.disclosure, `${stored.recipientName} · ${stored.mobile}`, 'the recipient and mobile');
        await expectTextHolds(ui.disclosure, `${stored.addressLine}, ${stored.city}`, 'the address');
        await expect(ui.placedTime).toHaveAttribute('datetime', g.placedAt);
      });

      await test.step('the view offers only Track another order, Ticket 38\'s Cancel order and the read-only Ticket 41 tracker: no refund, payment or saving row', async () => {
        // A Placed Order under the default cutoff is SELF_SERVICE (Ticket 38), so Cancel order joins Track another order.
        await expect(ui.main.getByRole('button'), 'two buttons on the view').toHaveCount(2);
        await expect(ui.trackAnother).toBeVisible();
        await expect(cancelUi(page).action).toBeVisible();
        await expect(ui.main).not.toContainText(/refund|payment|originally ৳/i);
        await expectTracker(page, stored.status as CustomerOrderStatus);
        await expect(ui.myOrders, 'no My orders link on the tracked view').toHaveCount(0);
        expectSame(orderSnapshot([g.trackingNumber])[0].lines, stored.lines, 'the stored lines are unchanged');
      });
    });
});

test.describe('E2E-30-04 failure and direct view with reload', () => {
  test('E2E-30-04 a failed lookup and a direct /track/order each survive a reload; the in-place form opens the Order',
    t5(), async ({ page, actors, playwright }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Direct ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} direct`, '19.00');
      const g = await placeGuestOrderThroughApi(playwright, [{ productId: p.id, quantity: 1 }], syntheticRecipient());
      const [stored] = storedOrders({ trackingNumbers: [g.trackingNumber] });
      const recorded = recordPage(page);
      const ui = trackingUi(page);

      await test.step('step 1: /track/order without access shows the notice and the form in place, before and after a reload',
        async () => {
          for (const [load, when] of [[() => page.goto(guestTrackingRoutes.orderPage), 'opened'],
            [() => page.reload(), 'reloaded']] as const) {
            const read = trackingResponseWhere(page, isCurrentRequest);
            await load();
            expect((await read).status(), `the read answers 401 (${when})`).toBe(401);
            await expectAccessNotice(page);
            expect((await ui.main.innerText()).includes(p.name), `no Order data (${when})`).toBe(false);
          }
        });

      const wrong = otherCode(g.password);
      await test.step('step 2: a wrong password on /track fails; after a reload the form is empty and nothing is stored', async () => {
        await page.goto(guestTrackingRoutes.formPage);
        await expectRefusedTrack(await trackOrder(page, g.trackingNumber, wrong), 401);
        await expect(ui.alertWith(guestTrackingCopy.mismatch)).toBeVisible();
        await page.reload();
        await expectEmptyForm(page);
        await expect(ui.alert).toHaveCount(0);
        expect(holdsAny(await browserStoreText(page), [g.trackingNumber, ...secretForms(wrong), ...secretForms(g.password)]),
          'no form value is stored').toBe(false);
      });

      await test.step('step 3: the in-place form on /track/order opens G without leaving the URL', async () => {
        const read = trackingResponseWhere(page, isCurrentRequest);
        await page.goto(guestTrackingRoutes.orderPage);
        expect((await read).status(), 'no access yet').toBe(401);
        await expectAccessNotice(page);
        const urlsFrom = recorded.urls.length;
        await expectTracked(await trackOrder(page, g.trackingNumber, g.password), stored, g.placedAt);
        await expectTrackedView(page, stored, g.placedAt);
        expect(recorded.urls.slice(urlsFrom).some((url) => new URL(url).pathname === guestTrackingRoutes.formPage),
          'no navigation to /track').toBe(false);
      });
    });
});
