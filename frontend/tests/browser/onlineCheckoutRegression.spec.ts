import { randomUUID } from 'node:crypto';
import { createCategory, expect, token } from './catalogSupport';
import { addFromCard, openCart, seedCartProduct, test } from './cartSupport';
import {
  checkoutCopy, checkoutTotal, checkoutUi, csrfToken, expectCheckoutError, fillRecipient, isPlacementRequest,
  loseCheckoutAnswer, lostBody, openCheckoutByLink, placementResponseWhere, ready, recordCheckout, storedOrders,
  storedPlacement, syntheticRecipient,
} from './checkoutSupport';
import {
  expectPaymentError, gatewayStub, initiate, openGuestCheckout, paymentAttempts, paymentCopy, paymentRoutes, paymentUi,
  placeFromCheckout, pressPay, reduceOrder,
} from './paymentSupport';
import { word } from './searchSupport';
import { openStorefront, storefront, taka } from './storefrontSupport';
import { frontendUrl } from './testApi';

/**
 * Ticket 27 T6 regression specs (R1; E2E-27-05, 06): switching the method never converts or duplicates an Order, and a
 * stale "Order placed" view cannot pay at a stale amount. The reduction is the SQL stand-in for Ticket 39
 * (`paymentSupport.reduceOrder`), touching only the test's own Order.
 *
 * Written test-first on 2026-12-08. Before the feature each test fails at its first positive control: `/checkout` has
 * no **Pay online** radio.
 */
const t6 = (...extra: string[]) => ({ tag: ['@t27', '@t27-T6', '@regression', ...extra] });

test.beforeEach(async () => { await gatewayStub().reset(); });

test.describe('E2E-27-05 method switching', () => {
  test('E2E-27-05 switching the method never converts or duplicates an Order',
    t6('@cross-25-27'), async ({ page, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Switch ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} switch`, '22.00');
      const items = '22.00';
      const total = checkoutTotal(items);
      const stub = gatewayStub();
      const calls = recordCheckout(page);
      const ui = checkoutUi(page);
      const pay = paymentUi(page);
      const recipient = syntheticRecipient();

      let firstTracking = '';
      await test.step('step 1: Pay online, then Cash on Delivery, places a COD Order with no Pay button', async () => {
        await openGuestCheckout(page, category.id, p, items);
        await ui.payment.online.check();
        await ui.payment.cod.check();
        const body = await placeFromCheckout(page, ui, { recipient, guest: true, method: 'COD' });
        firstTracking = body.order.trackingNumber;
        expect(calls.placements()[0].body?.paymentMethod).toBe('COD');
        await expect(ui.text(checkoutCopy.payOnDelivery(taka(total)))).toBeVisible();
        await expect(pay.anyPay, 'no Pay button for COD').toHaveCount(0);
        expect((await stub.callsForRecipient(recipient.recipientName)).length, 'no gateway call').toBe(0);
      });

      let secondTracking = '';
      let secondId = '';
      await test.step('step 2: a lost COD placement resubmitted as Pay online conflicts and stays COD', async () => {
        await openStorefront(page, `/categories/${category.id}`);
        await addFromCard(storefront(page).card(p.name), p.name);
        await openCart(page);
        await openCheckoutByLink(page);
        await ready(ui, { items });
        await expect(ui.payment.cod).toBeChecked();
        await fillRecipient(ui, recipient);
        const lose = await loseCheckoutAnswer(page, isPlacementRequest);
        await ui.placeOrder.click();
        await lose.arrived();
        secondTracking = lostBody(lose.answers[0]).order.trackingNumber;
        expect(secondTracking === firstTracking, 'a new placement id made a new Order').toBe(false);
        secondId = calls.placements().at(-1)!.body!.placementId;
        await lose.stop();
        await page.reload();
        await ready(ui, { items });
        await ui.payment.online.check();
        await fillRecipient(ui, recipient);
        const answered = placementResponseWhere(page);
        await ui.placeOrder.click();
        const conflict = await expectCheckoutError(await answered, 409, 'PLACEMENT_CONFLICT');
        expect(conflict.trackingNumber === secondTracking, 'the stored Tracking Number').toBe(true);
        await expect(ui.placedHeading).toBeVisible();
        await expect(pay.anyPay, 'the already-placed view has no Pay button').toHaveCount(0);
        const orders = storedOrders({ placementIds: [secondId] });
        expect(orders.map((order) => order.paymentMethod), 'one Order, still COD').toEqual(['COD']);
        expect(new Set(calls.placements().slice(1).map((call) => call.body?.placementId)).size, 'no second id').toBe(1);
        await expect.poll(() => storedPlacement(page)).toBeNull();
      });

      await test.step('step 3: an initiation for the COD Order on the same binding is PAYMENT_CHANGED', async () => {
        const http = page.context().request;
        const csrf = await csrfToken(http);
        const refused = await initiate(http, paymentRoutes.guest,
          { trackingNumber: secondTracking, attemptKey: randomUUID(), expectedAmount: total }, { csrf });
        await expectPaymentError(refused, 409, 'PAYMENT_CHANGED');
        expect(paymentAttempts(firstTracking).length, 'no attempt for the first Order').toBe(0);
        expect(paymentAttempts(secondTracking).length, 'no attempt for the second Order').toBe(0);
        expect((await stub.callsForRecipient(recipient.recipientName)).length, 'no gateway call').toBe(0);
      });
    });
});

test.describe('E2E-27-06 stale amount', () => {
  test('E2E-27-06 a stale Order placed view cannot pay at a stale amount',
    t6(), async ({ page, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Stale ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} stale`, '19.00');
      const items = '38.00';
      const total = checkoutTotal(items);
      const stub = gatewayStub();
      const ui = checkoutUi(page);
      const pay = paymentUi(page);
      const recipient = syntheticRecipient();

      let trackingNumber = '';
      await test.step('step 1: a guest places ONLINE with a line of quantity 2; the view offers Pay at the total', async () => {
        await openGuestCheckout(page, category.id, p, items, 2);
        trackingNumber = (await placeFromCheckout(page, ui, { recipient, guest: true }))
          .order.trackingNumber;
        await expect(pay.payNow(total)).toBeVisible();
      });

      await test.step('step 2: the Order is reduced by one unit (Ticket 39 stand-in)', async () => {
        expect(reduceOrder(trackingNumber), 'the new total').toBe(checkoutTotal('19.00'));
      });

      await test.step('step 3: Pay answers PAYMENT_CHANGED, shows the message and Track order, and stays on the site', async () => {
        const refused = await pressPay(page, total);
        await expectPaymentError(refused, 409, 'PAYMENT_CHANGED');
        await expect(pay.message(paymentCopy.paymentChanged)).toBeVisible();
        await expect(pay.trackOrder).toHaveAttribute('href', '/track');
        expect(page.url().startsWith(frontendUrl), 'no navigation').toBe(true);
        expect(paymentAttempts(trackingNumber).length, 'no attempt').toBe(0);
        expect((await stub.callsForRecipient(recipient.recipientName)).length, 'no gateway call').toBe(0);
      });
    });
});
