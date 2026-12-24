import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { formatDateTime, holdNext, recordPage, storedText } from './accountRecoverySupport';
import { AddressApi, addressEdit, syntheticAddress } from './addressSupport';
import { cancelUi } from './cancellationSupport';
import {
  accountCartApi, addFromCard, deactivateProduct, expectTargets, horizontalOverflow, loadWithAccountCart, openCart,
  repriceProduct, seedCartProduct, signInWithCart, signOutOfAccount, summaryRow, test,
} from './cartSupport';
import { createCategory, expect, getProduct, tabTo, token, updateProduct } from './catalogSupport';
import {
  checkoutPath, checkoutUi, expectPlacementResponse, fillRecipient, illustrativeDeliveryFee, openCheckoutByLink,
  orderIdOf, placeAccountOrderThroughApi, placeGuestOrderThroughApi, placementResponseWhere, ready, recipientOf,
  seedDiscountedProduct, storedOrders, syntheticRecipient,
} from './checkoutSupport';
import { expectTracker } from './deliveryOutcomeSupport';
import { allDiscounts, discountApi } from './discountSupport';
import {
  expectEmptyForm, expectTracked, guestPromptLink, guestTrackingCopy, guestTrackingRoutes, trackingUi, trackOrder,
} from './guestTrackingSupport';
import {
  accountOrdersLink, detailResponseWhere, detailUi, expectDetailResponse, expectHistoryResponse, expectSame,
  expectSameNotFound, historyApi, historyResponseWhere, historyUi, holdsAny, isHistoryRequest, openOrdersFromAccount,
  orderHistoryCopy, orderHistoryRoutes, orderSnapshot, seedAccountOrders, type CustomerOrderStatus, type OrderSnapshot,
} from './orderHistorySupport';
import {
  accentColour, encodedForms, expectError, ProfileApi, syntheticFullName, syntheticMobile, urlScanText,
} from './profileSupport';
import { word } from './searchSupport';
import { storedOrderOf } from './staffOrdersSupport';
import { completeLogLines, hasStatusLog, openStorefront, storefront, taka } from './storefrontSupport';
import { register, registerThroughApi, syntheticCustomer } from './support';
import { apiLogPath, apiUrl } from './testApi';

/**
 * The signed-in Customer's Order history and Order details (E2E-33-*) against the real jar, PostgreSQL and the built
 * Next server. Each case creates its own Products, Customers and Orders. No Tracking Number, Order id, password, contact
 * or recipient is written to a title, log or assertion message.
 */

const expiredStatus = 'Your session has expired. Please sign in again.';
const widths = [375, 1280] as const;

/** My orders shows "Ordered as a guest? **Track it here**" with the link to `/track`. */
async function expectGuestPrompt(page: Page): Promise<void> {
  await expect(historyUi(page).main, 'the guest prompt line').toContainText(guestTrackingCopy.guestPrompt);
  await expect(guestPromptLink(page)).toHaveAttribute('href', guestTrackingRoutes.formPage);
}

/** Ends the browser's session on the server as a sign-out elsewhere. */
async function endSessionElsewhere(page: Page): Promise<void> {
  // The account link renders only after the session restore finished, so the refresh cookie is no longer being rotated.
  await expect(page.getByRole('banner').locator('a[href="/account"]')).toBeVisible();
  const { csrfToken } = await (await page.request.get(`${apiUrl}/api/auth/csrf`)).json() as { csrfToken: string };
  expect((await page.request.post(`${apiUrl}/api/auth/logout`, { headers: { 'X-XSRF-TOKEN': csrfToken } })).status(),
    'the sign-out elsewhere').toBe(204);
}

/** The private values of stored Orders: Tracking Numbers, recipients, totals and product names. */
function orderValues(trackingNumbers: string[]): string[] {
  return storedOrders({ trackingNumbers }).flatMap((order) => [order.trackingNumber, order.recipientName, order.mobile,
    order.addressLine, order.originalTotal, ...order.lines.map((line) => line.name)]);
}

/** The computed outline colour of a focused control. */
function outlineColour(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).outlineColor);
}

/** How many distinct text lines the element's text occupies (by `Range.getClientRects`). */
function textLines(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return new Set(Array.from(range.getClientRects()).map((rect) => Math.round(rect.top))).size;
  });
}

async function expectNoOverflow(page: Page, what: string): Promise<void> {
  expect(await horizontalOverflow(page), `${what} has no horizontal overflow`).toBe(0);
}

/** Presses Shift+Tab until `target` has focus. */
async function shiftTabTo(page: Page, target: Locator, limit = 20): Promise<void> {
  for (let presses = 0; presses < limit; presses += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Shift+Tab');
  }
  throw new Error(`Not reachable with ${limit} Shift+Tab presses`);
}

test.describe('in a browser outside Asia/Dhaka', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('E2E-33-01 a Customer sees only the Orders placed while signed in, opens one, and it stays as placed after catalog edits', {
    tag: ['@t33', '@t33-T5', '@smoke', '@cross-02-33', '@cross-12-33', '@cross-14-33', '@cross-16-33', '@cross-25-33'],
  }, async ({ page, actors, api, playwright }) => {
    test.setTimeout(240_000);
    const admin = await actors('admin');
    const category = await createCategory(admin, `History ${token()}`);
    const { product: a, discountId } = await seedDiscountedProduct(admin, category.id, `${word()} Cetrizol`);
    const b = await seedCartProduct(admin, category.id, `${word()} Strips`, '135.00', null, { saleUnit: 'Box of 10 strips' });
    const lines = [{ productId: b.id, quantity: 1 }];
    const mobile = syntheticMobile();
    const customer = { ...syntheticCustomer(), mobile };
    const recorded = recordPage(page);
    const ui = checkoutUi(page);
    const history = historyUi(page);
    const details = detailUi(page);
    const pageTexts: string[] = [];
    const keepPageText = async () => { pageTexts.push(await page.locator('body').innerText()); };

    let g1 = '';
    let g1Password = '';
    let g1PlacedAt = '';
    let g1Snapshot: OrderSnapshot[] = [];
    await test.step('a guest places G1 with recipient mobile M; the guest view has no My orders link', async () => {
      await openStorefront(page, `/categories/${category.id}`);
      await addFromCard(storefront(page).card(b.name), b.name);
      await openCart(page);
      await openCheckoutByLink(page);
      await ready(ui, { items: '135.00' });
      await fillRecipient(ui, syntheticRecipient({ mobile }));
      const answered = placementResponseWhere(page);
      await ui.placeOrder.click();
      const placed = await expectPlacementResponse(await answered, { status: 201, guest: true });
      g1 = placed.order.trackingNumber;
      g1PlacedAt = placed.order.placedAt;
      await expect(ui.placedHeading).toBeVisible();
      g1Password = (await ui.passwordCode.innerText()).trim();
      await expect(ui.myOrders, 'the guest Order placed view has no My orders link').toHaveCount(0);
      g1Snapshot = orderSnapshot([g1]);
      expect(g1Snapshot).toHaveLength(1);
      expect(g1Snapshot[0].customerUsername, 'G1 is a guest Order').toBeNull();
    });

    let callsFrom = 0;
    let urlsFrom = 0;
    await test.step('K registers with M; My orders shows the empty state after a 200 with no Orders', async () => {
      await recorded.settled();
      callsFrom = recorded.calls.length;
      urlsFrom = recorded.urls.length;
      await register(page, customer);
      const body = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
      expect(body.totalItems, 'K has no Orders yet').toBe(0);
      expect(body.items).toEqual([]);
      await expect(history.heading).toBeVisible();
      await expect(history.empty).toBeVisible();
      await expect(history.startShopping).toHaveAttribute('href', '/');
      await expect(history.rows).toHaveCount(0);
      await expect(history.pager).toHaveCount(0);
      await expectGuestPrompt(page);
      await keepPageText();
    });

    const book = AddressApi.forUser(api, customer);
    const s = syntheticAddress({ isDefault: true });
    let a1 = '';
    let placedAt = '';
    await test.step('K places A1 to the saved address S and follows My orders from the Order placed view', async () => {
      expect((await book.create(s)).status(), 'the saved address S').toBe(201);
      await accountCartApi(api, customer).seed([{ productId: a.id, quantity: 2 }, { productId: b.id, quantity: 1 }]);
      await loadWithAccountCart(page, () => page.goto(checkoutPath));
      await ready(ui, { account: true, items: '189.00' });
      const answered = placementResponseWhere(page);
      await ui.placeOrder.click();
      const placed = await expectPlacementResponse(await answered, { status: 201, guest: false });
      a1 = placed.order.trackingNumber;
      placedAt = placed.order.placedAt;
      await expect(ui.placedHeading).toBeVisible();
      const listed = historyResponseWhere(page);
      await ui.myOrders.click();
      await expect(page).toHaveURL(orderHistoryRoutes.listPage);
      await expectHistoryResponse(await listed, { page: 0 });
      await expect(history.rowLink(a1), 'A1 is listed').toBeVisible();
      await expectGuestPrompt(page);
      await keepPageText();
    });
    const [stored] = storedOrders({ trackingNumbers: [a1] });
    expect(stored, 'A1 was delivered to S').toMatchObject(recipientOf(s));

    let g2 = '';
    let g2Snapshot: OrderSnapshot[] = [];
    let a2 = '';
    await test.step('a signed-out context places guest G2 with M; K places A2 through the API', async () => {
      g2 = (await placeGuestOrderThroughApi(playwright, lines, syntheticRecipient({ mobile }))).trackingNumber;
      g2Snapshot = orderSnapshot([g2]);
      expect(g2Snapshot[0].customerUsername, 'G2 is a guest Order').toBeNull();
      a2 = (await placeAccountOrderThroughApi(api, customer, lines, syntheticRecipient())).order.trackingNumber;
    });

    const renamed = `${a.name} renamed`;
    const edited = { recipientName: syntheticFullName(), mobile: syntheticMobile(), addressLine: `Edited ${word()}, Road 3` };
    await test.step('the Admin reprices and renames A, ends its Discount and deactivates B; K edits S', async () => {
      await repriceProduct(admin, a.id, '50.00', '60.00');
      await updateProduct(admin, await getProduct(admin, a.id), { name: renamed });
      const discount = (await allDiscounts(admin, 'ACTIVE')).find((item) => item.id === discountId);
      expect(discount, 'A\'s Discount is active').toBeDefined();
      await discountApi(admin).end(discount!);
      await deactivateProduct(admin, b.id);
      const saved = (await book.book()).items.find((item) => item.id === s.id)!;
      expect((await book.update(s.id, addressEdit(saved, edited))).status(), 'K edits S').toBe(200);
    });

    await test.step('the reloaded list shows A2 then A1 only; A1 shows the original snapshot in Dhaka time', async () => {
      const listed = historyResponseWhere(page);
      await page.reload();
      const body = await expectHistoryResponse(await listed, { page: 0 });
      expect(body.totalItems, 'two account Orders').toBe(2);
      expect(body.items.map((item) => item.trackingNumber), 'exactly A2 then A1').toEqual([a2, a1]);
      await expect.poll(() => history.trackingNumbers(), 'the rows are A2 then A1').toEqual([a2, a1]);
      await expect(history.pager, 'no pager for two Orders').toHaveCount(0);
      await expect(history.row(a1)).toContainText(taka(stored.originalTotal));
      await expect(history.row(a1)).toContainText(orderHistoryCopy.statusPlaced);
      await keepPageText();
      const a1Id = body.items[1].id;
      expect(a1Id === orderIdOf(a1), 'the list carries A1\'s Order id').toBe(true);

      expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'the browser runs in Los Angeles')
        .toBe('America/Los_Angeles');
      const opened = detailResponseWhere(page);
      await history.rowLink(a1).click();
      await expect(page).toHaveURL(orderHistoryRoutes.detailPage(a1Id));
      const detail = await expectDetailResponse(await opened, stored, { id: a1Id, placedAt });
      expect(detail.summary.saving, 'saving is the stored saving').toBe(stored.savingTotal);
      expect(Number(detail.summary.saving), 'the Order had a saving').toBeGreaterThan(0);
      expect(orderSnapshot([a1])[0], 'the stored Order is unchanged').toMatchObject(recipientOf(s));

      await expect(details.trackingHeading(a1)).toBeVisible();
      // Dhaka is 13–14 hours ahead of Los Angeles, so the Dhaka text cannot equal the Los Angeles one.
      await expect(details.dateLine).toHaveText(orderHistoryCopy.placedLine(formatDateTime(placedAt)));
      await expect(details.chip).toHaveText(orderHistoryCopy.statusPlaced);
      await expect(details.lines).toHaveCount(stored.lines.length);
      for (const line of stored.lines) {
        const row = details.line(line.name);
        await expect(row).toContainText(orderHistoryCopy.lineMeta(line.saleUnit, line.quantity, taka(line.unitPrice)));
        await expect(row).toContainText(taka(line.lineTotal));
      }
      await expect(details.line(a.name)).toContainText(orderHistoryCopy.lineMeta(a.saleUnit, 2, taka('27.00')));
      await expect(details.main, 'the original name, not the rename').not.toContainText(renamed);
      await expect(details.totals).toHaveText(summaryRow(orderHistoryCopy.delivery, illustrativeDeliveryFee));
      await expect(details.totals).toHaveText(summaryRow(orderHistoryCopy.total, stored.originalTotal));

      await expect(details.disclosureSummary).toHaveText(orderHistoryCopy.deliveryAndHistory);
      expect(await details.disclosure.evaluate((element) => (element as HTMLDetailsElement).open), 'closed on arrival')
        .toBe(false);
      await expect(details.disclosure.getByText(s.addressLine, { exact: false })).toBeHidden();
      await details.disclosureSummary.click();
      expect(await details.disclosure.evaluate((element) => (element as HTMLDetailsElement).open), 'opened').toBe(true);
      await expect(details.disclosure).toContainText(`${s.recipientName} · ${s.mobile}`);
      await expect(details.disclosure).toContainText(`${s.addressLine}, ${s.city}`);
      for (const value of Object.values(edited)) await expect(details.disclosure).not.toContainText(value);
      await expect(details.disclosure).toContainText(orderHistoryCopy.placedEvent);
      await expect(details.placedTime).toHaveAttribute('datetime', placedAt);
      await expect(details.disclosure).toContainText(formatDateTime(placedAt));
      await keepPageText();

      // A Placed Order under the default cutoff is self-service: Cancel order is the details' only button.
      await expect(details.main.getByRole('button'), 'only Cancel order on the details').toHaveCount(1);
      await expect(cancelUi(page).action).toBeVisible();
      await expect(details.main).not.toContainText(/refund|payment|originally ৳/i);
      await expectTracker(page, stored.status as CustomerOrderStatus);
      await expect(details.totals).not.toContainText(/save/i);

      const detailText = await details.main.innerText();
      const reread = detailResponseWhere(page);
      await page.reload();
      expect((await reread).status(), 'the detail read after the reload').toBe(200);
      await expect(page).toHaveURL(orderHistoryRoutes.detailPage(a1Id));
      await expect(details.trackingHeading(a1)).toBeVisible();
      // The reload closed the disclosure that was open when the text was read.
      await details.disclosureSummary.click();
      await expect.poll(async () => await details.main.innerText() === detailText,
        { message: 'the details are unchanged after the reload' }).toBe(true);
      await page.goBack();
      await expect(page).toHaveURL(orderHistoryRoutes.listPage);
      await expect(history.rowLink(a1)).toBeVisible();
      await expect(history.row(a1)).toContainText(taka(stored.originalTotal));
    });

    const later = { ...syntheticCustomer(), mobile };
    await test.step('K changes the mobile and N registers with the old one; neither sees another Order', async () => {
      const kAuth = ProfileApi.forUser(api, customer);
      const m2 = syntheticMobile();
      expect((await kAuth.save({ mobile: m2 })).mobile, 'K\'s mobile is M2').toBe(m2);
      await registerThroughApi(api, later);
      // The mobile change ended the session of this page, so K signs in again.
      await recorded.settled();
      await signInWithCart(page, customer);
      await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
      await expect.poll(() => history.trackingNumbers(), 'K still sees exactly A2 and A1').toEqual([a2, a1]);

      await recorded.settled();
      await signOutOfAccount(page);
      await signInWithCart(page, later);
      const empty = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
      expect(empty.totalItems, 'N has no Orders').toBe(0);
      await expect(history.empty).toBeVisible();
      await expect(history.rows).toHaveCount(0);
      await keepPageText();
    });

    await test.step('no guest Order reached K or N; the guest rows are unchanged and K owns exactly A1 and A2', async () => {
      await recorded.settled();
      const surfaces = (calls: typeof recorded.calls, urls: string[]) => [
        // The page discards the registration answer unread, so it cannot be recorded; RegistrationIT proves that it holds
        // the username, mobile and email only.
        ...calls.filter((call) => call.path !== '/api/auth/register').map((call) => call.text),
        ...calls.map((call) => urlScanText(`${apiUrl}${call.path}${call.query}`)),
        ...urls.map(urlScanText),
      ];
      const afterRegistration = [...surfaces(recorded.calls.slice(callsFrom), recorded.urls.slice(urlsFrom)), ...pageTexts];
      expect(afterRegistration.some((text) => text.includes(a1)), 'positive control: A1 was recorded').toBe(true);
      expect(afterRegistration.some((text) => text.includes(g1)), 'G1 appears in nothing after registration').toBe(false);
      const wholeRun = [...surfaces(recorded.calls, recorded.urls), ...pageTexts];
      expect(wholeRun.some((text) => text.includes(g2)), 'G2 appears nowhere in the run').toBe(false);
      expectSame(orderSnapshot([g1]), g1Snapshot, 'G1 is unchanged');
      expectSame(orderSnapshot([g2]), g2Snapshot, 'G2 is unchanged');
      expect(storedOrders({ customer: customer.username }).map((order) => order.trackingNumber).sort(), 'K owns A1 and A2')
        .toEqual([a1, a2].sort());
    });

    await test.step('tracking G1 while signed in as N links nothing: My orders stays empty and G1 unclaimed', async () => {
      const tracking = trackingUi(page);
      await page.goto(guestTrackingRoutes.formPage);
      await expectTracked(await trackOrder(page, g1, g1Password), storedOrderOf(g1), g1PlacedAt);
      await page.goto('/account');
      await expect(page.getByText(later.mobile, { exact: true }), 'N is still signed in').toBeVisible();

      const first = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
      expect(first.totalItems, 'N has no Orders').toBe(0);
      await expect(history.empty).toBeVisible();
      await expectGuestPrompt(page);
      await guestPromptLink(page).click();
      await expectEmptyForm(page);
      await expect(tracking.main, 'the /track prompt for account Orders').toContainText(guestTrackingCopy.signedInPrompt);
      const listed = historyResponseWhere(page);
      await tracking.myOrders.click();
      await expect(page).toHaveURL(orderHistoryRoutes.listPage);
      const second = await expectHistoryResponse(await listed, { page: 0 });
      expect(second.totalItems, 'still no Orders').toBe(0);
      await expect(history.empty, 'still empty on the second visit').toBeVisible();
      await expectGuestPrompt(page);
      await recorded.settled();
      expect(recorded.calls.filter((call) => call.path.startsWith(orderHistoryRoutes.list))
        .some((call) => call.text.includes(g1)), 'G1 is in no history response').toBe(false);
      expect(storedOrders({ trackingNumbers: [g1] })[0].customerUsername === null, 'G1 is unclaimed').toBe(true);
      expectSame(orderSnapshot([g1]), g1Snapshot, 'G1 is unchanged');
    });
  });
});

test('E2E-33-15 another account, guest or unknown Order gives one Order not found page, and Order data stays out of URLs, storage and the log', {
  tag: ['@t33', '@t33-T6', '@regression', '@security', '@cross-02-33', '@cross-11-33', '@cross-25-33'],
}, async ({ page, actors, api, playwright }) => {
  test.setTimeout(240_000);
  const logOffset = statSync(apiLogPath).size;
  const recorded = recordPage(page);
  const admin = await actors('admin');
  const category = await createCategory(admin, `Private ${token()}`);
  const p1 = await seedCartProduct(admin, category.id, `${word()} private one`, '13.00');
  const p2 = await seedCartProduct(admin, category.id, `${word()} private two`, '15.00');
  const pb = await seedCartProduct(admin, category.id, `${word()} private other`, '17.00');
  const pg = await seedCartProduct(admin, category.id, `${word()} private guest`, '16.00');
  const k = await registerThroughApi(api);
  const l = await registerThroughApi(api);
  const r1 = syntheticRecipient();
  const r2 = syntheticRecipient();
  const t1 = (await placeAccountOrderThroughApi(api, k, [{ productId: p1.id, quantity: 1 }], r1)).order.trackingNumber;
  const t2 = (await placeAccountOrderThroughApi(api, k, [{ productId: p2.id, quantity: 1 }], r2)).order.trackingNumber;
  const [b] = await seedAccountOrders(api, l, 1, pb);
  const bId = (await expectHistoryResponse(await historyApi(ProfileApi.forUser(api, l)).list(), { page: 0 })).items[0].id;
  const g = (await placeGuestOrderThroughApi(playwright, [{ productId: pg.id, quantity: 1 }],
    syntheticRecipient({ mobile: k.mobile }))).trackingNumber;
  const gId = orderIdOf(g);
  const unknown = randomUUID();
  const foreign = [...orderValues([b, g]), bId, gId];
  const history = historyUi(page);
  const details = detailUi(page);
  const titles: string[] = [];
  const stored: string[] = [];
  const keep = async () => { titles.push(await page.title()); stored.push(await storedText(page)); };
  const ids: string[] = [];
  let notFoundText = '';
  let signOutId = '';

  await test.step('at the API another account\'s, a guest, an unknown and a malformed id answer one 404; userId is refused', async () => {
    const kHistory = historyApi(ProfileApi.forUser(api, k));
    await expectSameNotFound([await kHistory.detail(bId), await kHistory.detail(gId), await kHistory.detail(unknown),
      await kHistory.detail('not-a-uuid')], foreign);
    await expectError(await kHistory.list(`?userId=${randomUUID()}`), 400, 'INVALID_REQUEST');
  });

  await test.step('browse the list, both details and disclosures, and reload', async () => {
    await signInWithCart(page, k);
    const listed = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
    ids.push(...listed.items.map((item) => item.id));
    await expect.poll(() => history.trackingNumbers()).toEqual([t2, t1]);
    await keep();
    for (const trackingNumber of [t2, t1]) {
      const opened = detailResponseWhere(page);
      await history.rowLink(trackingNumber).click();
      expect((await opened).status(), 'a detail read').toBe(200);
      await expect(details.trackingHeading(trackingNumber)).toBeVisible();
      await expect(page, 'the details title').toHaveTitle(new RegExp(orderHistoryCopy.detailTitle));
      await details.disclosureSummary.click();
      await expect(details.placedTime).toBeVisible();
      await keep();
      const reread = detailResponseWhere(page);
      await page.reload();
      expect((await reread).status(), 'the detail read after a reload').toBe(200);
      await keep();
      const relisted = historyResponseWhere(page);
      await details.backLink.click();
      await relisted;
    }
  });

  await test.step('another account\'s, the guest and an unknown id show the same Order not found page', async () => {
    const texts: string[] = [];
    const visit = async (id: string, load: () => Promise<unknown>) => {
      const missing = detailResponseWhere(page);
      await load();
      const response = await missing;
      expect(response.status(), 'the tampered detail read answers 404').toBe(404);
      if (id === bId) notFoundText = await response.text();
      await expect(details.notFoundHeading).toBeVisible();
      await expect(details.notFoundHeading, 'the not-found heading has focus').toBeFocused();
      await expect(details.notFoundText).toBeVisible();
      await expect(details.backLink).toHaveAttribute('href', orderHistoryRoutes.listPage);
      texts.push(await details.main.innerText());
      await keep();
    };
    for (const id of [bId, gId, unknown]) await visit(id, () => page.goto(orderHistoryRoutes.detailPage(id)));
    await visit(unknown, () => page.reload());
    expect(texts.every((text) => text === texts[0]), 'the not-found views are identical').toBe(true);
    expect(holdsAny(texts.join('\n'), foreign), 'no foreign or guest value is shown').toBe(false);

    const signedOut = page.waitForResponse((answer) => new URL(answer.url()).pathname === '/api/auth/logout');
    await signOutOfAccount(page);
    signOutId = (await signedOut).headers()['x-request-id'] ?? '';
    expect(signOutId, 'the sign-out carried an X-Request-ID').not.toBe('');
    await keep();
  });

  await recorded.settled();
  const trackingNumbers = [t1, t2, b, g];
  const recipients = [r1, r2].flatMap((recipient) => [recipient.recipientName, recipient.mobile, recipient.addressLine]);
  const productNames = [p1.name, p2.name, pb.name, pg.name];
  const tokens = recorded.calls.filter((call) => ['/api/auth/login', '/api/auth/refresh'].includes(call.path)
    && call.status === 200 && call.text !== '').map((call) => (JSON.parse(call.text) as { accessToken: string }).accessToken);
  expect(tokens.length, 'positive control: an access token was issued to the page').toBeGreaterThan(0);
  const pageUrls = recorded.urls.map(urlScanText);
  const apiUrls = recorded.calls.map((call) => urlScanText(`${apiUrl}${call.path}${call.query}`));
  const urls = [...pageUrls, ...apiUrls].join('\n');
  const storage = stored.join('\n');
  const consoleText = recorded.console.join('\n');

  await test.step('Tracking Numbers appear in no URL, title, storage or console message', async () => {
    expect(pageUrls.some((url) => url.includes(orderHistoryRoutes.listPage)), 'positive control: URLs were recorded')
      .toBe(true);
    expect(titles.length, 'positive control: titles were read').toBeGreaterThan(0);
    for (const [what, text] of Object.entries({ URLs: urls, titles: titles.join('\n'), storage, console: consoleText })) {
      expect(holdsAny(text, trackingNumbers), `no Tracking Number in ${what}`).toBe(false);
    }
  });

  await test.step('Order ids appear only as the last path segment of the history routes', async () => {
    const all = [...recorded.urls, ...recorded.calls.map((call) => `${apiUrl}${call.path}${call.query}`)];
    expect(all.some((url) => holdsAny(url, ids)), 'positive control: an Order id was in a path').toBe(true);
    for (const url of all) {
      const parsed = new URL(url);
      for (const id of [...ids, bId, gId]) {
        if (!url.includes(id)) continue;
        expect([orderHistoryRoutes.detailPage(id), orderHistoryRoutes.detail(id)], 'an id is only a last path segment')
          .toContain(parsed.pathname);
        expect(parsed.search.includes(id), 'an id is never in a query').toBe(false);
      }
    }
  });

  await test.step('recipients, contacts, the password, the token and product names stay out of URLs, storage and console', async () => {
    const secrets = [...recipients, k.email, k.password, ...tokens, ...productNames].flatMap(encodedForms);
    for (const [what, text] of Object.entries({ URLs: urls, storage, console: consoleText })) {
      expect(holdsAny(text, secrets), `no private value in ${what}`).toBe(false);
    }
    expect(holdsAny(storage, ids), 'web storage holds no history or details').toBe(false);
  });

  await test.step('responses: the list holds no delivery or line data; the foreign 404 holds none of B\'s values', async () => {
    const lists = recorded.calls.filter((call) => call.path === orderHistoryRoutes.list && call.status === 200);
    expect(lists.length, 'positive control: a list answer was recorded').toBeGreaterThan(0);
    expect(lists.some((call) => holdsAny(call.text, [...recipients, ...productNames])), 'no list holds line or delivery data')
      .toBe(false);
    expect(holdsAny(notFoundText, [...orderValues([b]), bId]), 'the 404 holds none of B\'s values').toBe(false);
  });

  await test.step('the API log after the offset holds the sign-out status line and none of the values', async () => {
    let slice = '';
    await expect.poll(() => {
      const log = readFileSync(apiLogPath);
      slice = completeLogLines(log.subarray(logOffset).toString('utf8'));
      return hasStatusLog(log.toString('utf8'), signOutId, 204);
    }, { message: 'the API log has the sign-out\'s correlated status line', timeout: 10_000 }).toBe(true);
    expect(hasStatusLog(slice, signOutId, 204), 'positive control: the slice holds the sign-out status line').toBe(true);
    expect(holdsAny(slice, [...trackingNumbers, ...ids, bId, gId, ...recipients, ...productNames]),
      'the log holds no Order value').toBe(false);
  });
});

test('E2E-33-12 signed out or ended elsewhere: sign-in opens and no Order detail stays on the page', {
  tag: ['@chrome-only', '@t33', '@t33-T6', '@security', '@cross-03-33', '@cross-11-33', '@cross-25-33'],
}, async ({ page, actors, api }) => {
  test.setTimeout(240_000);
  const admin = await actors('admin');
  const category = await createCategory(admin, `Sessions ${token()}`);
  const p = await seedCartProduct(admin, category.id, `${word()} session`, '19.00');
  const k = await registerThroughApi(api);
  const recipient = syntheticRecipient();
  const a = (await placeAccountOrderThroughApi(api, k, [{ productId: p.id, quantity: 1 }], recipient)).order.trackingNumber;
  const listed = await expectHistoryResponse(await historyApi(ProfileApi.forUser(api, k)).list(), { page: 0 });
  const aId = listed.items.find((item) => item.trackingNumber === a)!.id;
  const history = historyUi(page);
  const details = detailUi(page);
  const recorded = recordPage(page);

  await test.step('signed out, both pages go to sign-in; the API answers 401 without or with a bad Bearer', async () => {
    for (const path of [orderHistoryRoutes.listPage, orderHistoryRoutes.detailPage(aId)]) {
      await page.goto(path);
      await expect(page, 'a signed-out history page goes to sign-in').toHaveURL('/sign-in');
    }
    await recorded.settled();
    expect(recorded.calls.filter((call) => call.path.startsWith(orderHistoryRoutes.list)), 'no history request')
      .toEqual([]);
    for (const path of [orderHistoryRoutes.list, orderHistoryRoutes.detail(aId)]) {
      for (const headers of [{}, { Authorization: 'Bearer not-a-token' }] as Record<string, string>[]) {
        const refused = await api.get(`${apiUrl}${path}`, { headers });
        await expectError(refused, 401, 'AUTHENTICATION_REQUIRED');
      }
    }
  });

  await test.step('K opens A; after a sign-out elsewhere My orders ends on sign-in with the expiry status', async () => {
    await signInWithCart(page, k);
    await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
    const opened = detailResponseWhere(page);
    await history.rowLink(a).click();
    expect((await opened).status(), 'A\'s details read').toBe(200);
    await expect(details.trackingHeading(a)).toBeVisible();
    await details.disclosureSummary.click();
    await expect(details.main, 'positive control: the address is in the page').toContainText(recipient.addressLine);
    await endSessionElsewhere(page);
    await details.backLink.click();
    await expect(page).toHaveURL('/sign-in');
    await expect(page.getByRole('status').filter({ hasText: expiredStatus })).toBeVisible();
    await expect(details.trackingHeading(a), 'A\'s details are gone').toHaveCount(0);
    await expect(page.locator('body'), 'no address stays on the page').not.toContainText(recipient.addressLine);
  });
});

test('E2E-33-21 history and detail work by keyboard at 375 and 1280 px in every state', {
  tag: ['@t33', '@t33-T7', '@a11y', '@compat'],
}, async ({ page, actors, api }) => {
  test.setTimeout(240_000);
  const admin = await actors('admin');
  const category = await createCategory(admin, `Access ${token()}`);
  const p = await seedCartProduct(admin, category.id, `${word()} access`, '23.00');
  const k = await registerThroughApi(api);
  const e = await registerThroughApi(api);
  const recipient = syntheticRecipient();
  const trackingNumber = (await placeAccountOrderThroughApi(api, k, [{ productId: p.id, quantity: 1 }], recipient))
    .order.trackingNumber;
  const history = historyUi(page);
  const details = detailUi(page);

  await page.setViewportSize({ width: 375, height: 812 });
  await signInWithCart(page, k);
  const accent = await accentColour(page);

  await test.step('375 px keyboard: Tab to My orders on /account and press Enter; the table is labelled', async () => {
    await tabTo(page, accountOrdersLink(page));
    expect(await outlineColour(accountOrdersLink(page)), 'amber focus ring on My orders').toBe(accent);
    const listed = historyResponseWhere(page);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(orderHistoryRoutes.listPage);
    await expectHistoryResponse(await listed, { page: 0 });
    await expect(history.caption, 'the table has a caption').toHaveCount(1);
    await expect(history.caption).not.toHaveText('');
    await expect(history.columnHeaders).toHaveText([orderHistoryCopy.colOrder, orderHistoryCopy.colStatus,
      orderHistoryCopy.colTotal]);
    await expect(history.rowLink(trackingNumber)).toHaveAccessibleName(trackingNumber);
    await expect(history.row(trackingNumber).locator('.chip'), 'status is text, not colour alone')
      .toHaveText(orderHistoryCopy.statusPlaced);
  });

  await test.step('375 px keyboard: Tab to the row, open it, open the disclosure, Shift+Tab back to My orders', async () => {
    await tabTo(page, history.rowLink(trackingNumber));
    expect(await outlineColour(history.rowLink(trackingNumber)), 'amber focus ring on the row link').toBe(accent);
    const opened = detailResponseWhere(page);
    await page.keyboard.press('Enter');
    expect((await opened).status(), 'the detail read').toBe(200);
    await expect(details.trackingHeading(trackingNumber)).toBeVisible();
    await tabTo(page, details.disclosureSummary);
    expect(await outlineColour(details.disclosureSummary), 'amber focus ring on the disclosure').toBe(accent);
    await page.keyboard.press('Enter');
    expect(await details.disclosure.evaluate((element) => (element as HTMLDetailsElement).open), 'opened by keyboard')
      .toBe(true);
    await expect(details.disclosure).toContainText(recipient.recipientName);
    await expect(details.disclosure).toContainText(recipient.addressLine);
    await shiftTabTo(page, details.backLink);
    expect(await outlineColour(details.backLink), 'amber focus ring on the back link').toBe(accent);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(orderHistoryRoutes.listPage);
    await expect(history.rowLink(trackingNumber)).toBeVisible();
  });

  for (const width of widths) {
    await test.step(`${width} px: targets and overflow for the list, the details, the not-found view and a failed load`, async () => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/account');
      await expectTargets([accountOrdersLink(page)]);
      await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
      await expectTargets([history.rowLink(trackingNumber)]);
      await expectNoOverflow(page, 'the list');
      if (width === 375) expect(await textLines(history.rowLink(trackingNumber)), 'the row Tracking Number on one line').toBe(1);

      const opened = detailResponseWhere(page);
      await history.rowLink(trackingNumber).click();
      expect((await opened).status(), 'the detail read').toBe(200);
      await details.disclosureSummary.click();
      await expect(details.placedTime).toBeVisible();
      await expectTargets([details.backLink, details.disclosureSummary]);
      await expectNoOverflow(page, 'the details with the disclosure open');
      if (width === 375) {
        expect(await textLines(details.trackingHeading(trackingNumber)), 'the details Tracking Number on one line').toBe(1);
      }

      const missing = detailResponseWhere(page);
      await page.goto(orderHistoryRoutes.detailPage(randomUUID()));
      expect((await missing).status(), 'an unknown id answers 404').toBe(404);
      await expect(details.notFoundHeading).toBeFocused();
      await expectTargets([details.backLink]);
      await expectNoOverflow(page, 'the not-found view');

      const release = await holdNext(page, isHistoryRequest);
      const requested = page.waitForRequest((request) => isHistoryRequest(new URL(request.url()), request.method()));
      await page.goto(orderHistoryRoutes.listPage);
      await requested;
      release(true);
      await expect(history.alert, 'the failure is announced by role="alert"').toBeVisible();
      await expectTargets([history.tryAgain]);
      await expectNoOverflow(page, 'the failure state');
    });
  }

  await test.step('E\'s empty state at 375 and 1280 px', async () => {
    await signOutOfAccount(page);
    await signInWithCart(page, e);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      const body = await expectHistoryResponse(await openOrdersFromAccount(page), { page: 0 });
      expect(body.totalItems, 'E has no Orders').toBe(0);
      await expect(history.empty).toBeVisible();
      await expectTargets([history.startShopping]);
      await expectNoOverflow(page, `the empty state at ${width} px`);
      await page.goto('/account');
    }
  });
});
