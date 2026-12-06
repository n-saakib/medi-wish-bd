import { readFileSync } from 'node:fs';
import { createCategory, expect, token } from './catalogSupport';
import {
  addFromCard, cartCopy, openCart, seedCartProduct, storedCart, test, watchStorageWrites, webStorageText,
} from './cartSupport';
import {
  bindingCookieName, checkoutCopy, checkoutPath, checkoutRoutes, checkoutTotal, checkoutUi, expectPlacementResponse,
  fillRecipient, guestPasswordPattern, isPlacementRequest, loseCheckoutAnswer, lostBody, openCheckoutByLink, placementResponseWhere, ready,
  recordCheckout, secretForms, storedOrders, storedPlacement, stubClipboard, syntheticRecipient,
} from './checkoutSupport';
import { word } from './searchSupport';
import { openStorefront, storefront, taka } from './storefrontSupport';
import { apiLogPath, apiUrl } from './testApi';

/**
 * Ticket 25 T6 regression spec (E2E-25-10): the one-time guest password stays out of storage, history, URLs, request
 * bodies, console output and the API log; it is gone after an in-app leave and Back and after a reload; a lost answer
 * replays on **Try again** without disclosing a password. The secrets are compared only inside assertions whose
 * messages never print them.
 *
 * Written test-first on 2026-12-06. Before the feature the test fails at its first positive control: `/cart` has no
 * **Checkout** link.
 */
const regression = (...extra: string[]) => ({ tag: ['@t25', '@t25-T6', '@regression', ...extra] });

/** Whether `text` contains any of `secrets`, ignoring case. Returns only a boolean, so no secret reaches a report. */
function leaks(text: string, secrets: string[]): boolean {
  const lower = text.toLowerCase();
  return secrets.some((secret) => lower.includes(secret.toLowerCase()));
}

test.describe('E2E-25-10 guest password display hygiene', () => {
  test('E2E-25-10 the guest password is shown once, copied on request and never stored, logged or sent again',
    regression('@security', '@recovery'), async ({ page, actors, context }) => {
      const writes = await watchStorageWrites(page);
      const clipboard = await stubClipboard(page);
      const consoleTexts: string[] = [];
      page.on('console', (message) => consoleTexts.push(message.text()));
      const requestUrls: string[] = [];
      const requestBodies: string[] = [];
      page.on('request', (request) => {
        requestUrls.push(request.url());
        const data = request.postData();
        if (data !== null) requestBodies.push(data);
      });
      const admin = await actors('admin');
      const category = await createCategory(admin, `Hygiene ${token()}`);
      const p1 = await seedCartProduct(admin, category.id, `${word()} hygiene`, '28.00');
      const total = checkoutTotal('28.00');
      const calls = recordCheckout(page);
      const ui = checkoutUi(page);
      // `history.state`, the URL and live web storage of the current entry; read on the entry that showed the password,
      // after leaving it and after Back to it, and at the end, then scanned once both passwords are known.
      const samples: string[] = [];
      const sample = async () => {
        samples.push(await page.evaluate(() => `${JSON.stringify(history.state)} ${location.href}`));
        samples.push(await webStorageText(page));
      };

      const fillAndOpenCheckout = async () => {
        await openStorefront(page, `/categories/${category.id}`);
        await addFromCard(storefront(page).card(p1.name), p1.name);
        await openCart(page);
        await openCheckoutByLink(page);
        await ready(ui, { items: '28.00' });
        await fillRecipient(ui, syntheticRecipient());
      };

      let password = '';
      let tracking = '';
      await test.step('the placement answer and the /checkout document are no-store', async () => {
        await fillAndOpenCheckout();
        const answered = placementResponseWhere(page);
        await ui.placeOrder.click();
        const body = await expectPlacementResponse(await answered, { status: 201, guest: true });
        password = body.guestPassword!;
        tracking = body.order.trackingNumber;
        await expect(ui.passwordCode).toHaveText(password);
        const document = await page.request.get(checkoutPath);
        expect(document.headers()['cache-control'] ?? '', 'the /checkout document').toMatch(/no-store/);
      });

      await test.step('Copy hands the displayed password to the clipboard', async () => {
        await ui.copyPassword.click();
        await expect.poll(() => clipboard.writes.includes(password), 'the stub received the password').toBe(true);
        await sample();
      });

      await test.step('Continue shopping, then Back, shows no password and no Tracking Number', async () => {
        await ui.continueShopping.click();
        await expect(page).toHaveURL('/');
        await sample();
        await page.goBack();
        await expect(page).toHaveURL(checkoutPath);
        await sample();
        await expect(ui.main.getByRole('heading', { name: cartCopy.empty, exact: true })).toBeVisible();
        await expect(ui.passwordCode).toHaveCount(0);
        await expect(ui.trackingCode).toHaveCount(0);
        expect(leaks(await page.locator('body').innerText(), [password, tracking]), 'nothing of the Order shows').toBe(false);
      });

      let secondPassword = '';
      await test.step('a lost answer replays on Try again: 200, the same Order, no password', async () => {
        await fillAndOpenCheckout();
        const lose = await loseCheckoutAnswer(page, isPlacementRequest);
        await ui.placeOrder.click();
        await lose.arrived();
        await lose.stop();
        const lost = lostBody(lose.answers[0]);
        secondPassword = lost.guestPassword ?? '';
        expect(guestPasswordPattern.test(secondPassword), 'the lost 201 carried a password').toBe(true);
        const answered = placementResponseWhere(page);
        await ui.tryAgain.click();
        const body = await expectPlacementResponse(await answered, { status: 200, guest: true });
        expect(body.order.trackingNumber).toBe(lost.order.trackingNumber);
        await expect(ui.text(checkoutCopy.payOnDelivery(taka(total)))).toBeVisible();
        await expect(ui.text(checkoutCopy.alreadyPlaced(body.order.trackingNumber))).toBeVisible();
        await expect(ui.text(checkoutCopy.contactSupport)).toBeVisible();
        await expect(ui.passwordCode).toHaveCount(0);
        const placementId = calls.placements().at(-1)!.body!.placementId;
        expect(storedOrders({ placementIds: [placementId] })).toHaveLength(1);
        await expect.poll(() => storedPlacement(page)).toBeNull();
        await expect.poll(async () => (await storedCart(page))?.lines.length ?? 0).toBe(0);
      });

      await test.step('a reload is no-store and shows no password, no Tracking Number and an empty cart', async () => {
        const reloaded = await page.reload();
        expect(reloaded?.headers()['cache-control'] ?? '', 'the reloaded document').toMatch(/no-store/);
        await expect(ui.main.getByRole('heading', { name: cartCopy.empty, exact: true })).toBeVisible();
        await expect(ui.passwordCode).toHaveCount(0);
        await expect(ui.trackingCode).toHaveCount(0);
      });

      await test.step('no form of either password and not the binding cookie appears anywhere the page or API keeps', async () => {
        const cookie = (await context.cookies(apiUrl + checkoutRoutes.guestOrders)).find(({ name }) => name === bindingCookieName);
        expect(cookie, 'the binding cookie').toBeDefined();
        const secrets = [...secretForms(password), ...secretForms(secondPassword), cookie!.value];
        expect(leaks(JSON.stringify(writes), secrets), 'web storage writes').toBe(false);
        expect(await page.evaluate(async () => (await indexedDB.databases()).length), 'no IndexedDB').toBe(0);
        await sample();
        expect(samples.length, 'four samples were taken').toBe(8);
        expect(leaks(samples.join('\n'), secrets), 'history.state, location and live web storage on every sampled entry')
          .toBe(false);
        const otherCookies = (await context.cookies()).filter(({ name }) => name !== bindingCookieName);
        expect(leaks(otherCookies.map(({ value }) => value).join('\n'), secretForms(password).concat(secretForms(secondPassword))),
          'cookie values').toBe(false);
        expect(leaks(requestUrls.join('\n'), secrets), 'request URLs').toBe(false);
        expect(leaks(requestBodies.join('\n'), secrets), 'request bodies').toBe(false);
        expect(leaks(consoleTexts.join('\n'), secrets), 'console messages').toBe(false);
        const log = readFileSync(apiLogPath, 'utf8');
        expect(log.includes('HTTP response status='), 'positive control: the API log records responses').toBe(true);
        expect(leaks(log, secrets), 'the API log').toBe(false);
      });
    });
});
