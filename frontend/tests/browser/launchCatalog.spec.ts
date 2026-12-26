import type { Locator } from '@playwright/test';
import { addFromProductPage, cartCopy, cartUi, openCart, productCart, repriceProduct, summaryRow, test, waitForHydration }
  from './cartSupport';
import {
  createCategory, expect, getProduct, priceProduct, productList, staffContext, updateProduct,
} from './catalogSupport';
import { csv } from './catalogImportFixtures';
import {
  expectTiles, importCopy, importPage, newMedicineRow, onlyProduct, openImport, previewFile,
} from './catalogImportSupport';
import { asRecords, expect20 } from './catalogExportDerivedSupport';
import { derivedOf, downloadFrom, exportCopy, exportDialog, fileRows } from './catalogExportSupport';
import {
  checkoutUi, expectPlacementResponse, fillRecipient, openCheckoutByLink, placementResponseWhere, ready, syntheticRecipient,
} from './checkoutSupport';
import { discountApi, discountDraft } from './discountSupport';
import { settledGoto } from './dispatchSupport';
import { expectTextHolds, expectTracked, expectTrackedView, guestTrackingRoutes, trackingUi, trackOrder }
  from './guestTrackingSupport';
import { validPng } from './imageFixtures';
import { expectSame, holdsAny, orderHistoryCopy } from './orderHistorySupport';
import { publicImage, uploadImage, type ImageView } from './productImageSupport';
import { openSearch, searchUi, typeQuery, word } from './searchSupport';
import { storedOrderOf } from './staffOrdersSupport';
import { badgeText, openStorefront, storefront, taka } from './storefrontSupport';
import { frontendUrl } from './testApi';

/** `image` shows exactly this public picture through the built optimizer. */
async function expectPicture(image: Locator, picture: ImageView): Promise<void> {
  await expect(image).toHaveAttribute('src', /\/_next\/image\?/);
  const optimized = new URL(await image.getAttribute('src') as string, frontendUrl);
  expect(optimized.searchParams.get('url')).toBe(publicImage(picture.url));
}

async function expectDecoded(image: Locator): Promise<void> {
  await image.scrollIntoViewIfNeeded();
  await expect.poll(() => image.evaluate(async (element) => {
    const displayed = element as HTMLImageElement;
    try {
      await displayed.decode();
      return displayed.naturalWidth > 0;
    } catch { return false; }
  })).toBe(true);
}

test('E2E-56-03 an imported, priced, illustrated and discounted Product is ordered by a guest, and the Order keeps what was accepted after the catalog changes', {
  tag: ['@chrome-only', '@t56', '@t56-T3', '@regression', '@cross-14-56', '@cross-15-56', '@cross-16-56', '@cross-17-56',
    '@cross-19-56', '@cross-20-56', '@cross-21-56', '@cross-22-56', '@cross-23-56', '@cross-25-56', '@cross-30-56'],
}, async ({ page, browser, actors, api }) => {
  test.setTimeout(240_000);
  const admin = await actors('admin');
  const moderator = await actors('moderator');
  const mark = word();
  const oldName = `${mark} first tablet`;
  const newName = `${mark} second capsule`;
  const category = await createCategory(admin);
  const { context, page: staff, user } = await staffContext(browser, 'moderator');

  try {
    const id = await test.step('a Moderator imports the file; its price is not applied', async () => {
      await openImport(staff);
      await previewFile(staff, 'launch.csv', csv([newMedicineRow(category.name, { name: oldName, sellingPrice: '5.00' })]));
      await expectTiles(staff, 1, 0, 0);
      await expect(importPage(staff).notice).toContainText(importCopy.moderatorNotice(1));
      await importPage(staff).importButton.click();
      await expect(importPage(staff).result).toHaveText(importCopy.success(1, 0));
      const imported = await getProduct(admin, (await onlyProduct(admin, oldName)).id);
      expect(imported).toMatchObject({ sellingPrice: null, active: false });
      return imported.id;
    });

    const { picture, productDiscount, categoryDiscount } = await test.step('staff prepare it for sale', async () => {
      await updateProduct(admin, await priceProduct(admin, await getProduct(admin, id), '200.00', '250.00'), { active: true });
      const uploaded = await uploadImage(api, moderator, id, validPng());
      expect(uploaded.status()).toBe(201);
      const picture = await uploaded.json() as ImageView;
      // Discounts never add up: the flat 35.00 beats 10 % (20.00), so the price is 165.00.
      const productDiscount = await discountApi(admin).create(discountDraft('PRODUCT', id, { value: '10' }));
      const categoryDiscount = await discountApi(admin)
        .create(discountDraft('CATEGORY', category.id, { kind: 'FLAT', value: '35.00' }));
      return { picture, productDiscount, categoryDiscount };
    });

    await test.step('a guest finds it by search and adds two to the cart', async () => {
      await openSearch(page);
      await waitForHydration(searchUi(page).input);
      await typeQuery(page, oldName);
      await searchUi(page).submit.click();
      await expect(page).toHaveURL(`${frontendUrl}/search`);
      const card = searchUi(page).card(oldName);
      await expect(card.locator('.price')).toHaveText(taka('165.00'));
      await expect(card.locator('.badge-sale'))
        .toHaveText(badgeText({ targetType: 'CATEGORY', kind: 'FLAT', value: '35.00' }));
      await expectPicture(card.locator('img'), picture);

      await searchUi(page).cardLink(oldName).click();
      await expect(page).toHaveURL(`${frontendUrl}/products/${id}`);
      const view = storefront(page);
      await expect(view.heading).toHaveText(oldName);
      await expect(view.price).toHaveText([taka('165.00')]);
      await expect(view.wasPrice).toContainText(taka('200.00'));
      const large = view.main.locator('.gallery-main img');
      await expectPicture(large, picture);
      await expectDecoded(large);
      await addFromProductPage(page, oldName, 2);
      await expect(productCart(page, oldName).message(cartCopy.added)).toBeVisible();

      await openCart(page);
      const cart = cartUi(page);
      await expect.poll(() => cart.count(oldName)).toBe(2);
      await expectPicture(cart.lineImage(oldName), picture);
      await expect(cart.summary).toHaveText(summaryRow(cartCopy.youSave, '70.00'));
    });

    const recipient = syntheticRecipient();
    const order = await test.step('the guest places the Order at the discounted price', async () => {
      await openCheckoutByLink(page);
      const ui = checkoutUi(page);
      await ready(ui, { items: '330.00' });
      await fillRecipient(ui, recipient);
      const answered = placementResponseWhere(page);
      await ui.placeOrder.click();
      const placed = await expectPlacementResponse(await answered, { status: 201, guest: true });
      await expect(ui.placedHeading).toBeVisible();
      expect(placed.order.summary).toEqual({ items: '330.00', saving: '70.00', deliveryFee: '17.25', total: '347.25' });
      const trackingNumber = placed.order.trackingNumber;
      const stored = storedOrderOf(trackingNumber);
      expect(stored.lines).toHaveLength(1);
      expect(stored.lines[0]).toMatchObject({
        itemId: id, name: oldName, saleUnit: 'Strip of 10 tablets', quantity: 2, sellingPrice: '200.00', mrp: '250.00',
        unitPrice: '165.00', unitSaving: '35.00', discountId: categoryDiscount.id, discountTargetType: 'CATEGORY',
        discountKind: 'FLAT', discountValue: '35.00', lineTotal: '330.00',
      });
      return { trackingNumber, password: placed.guestPassword!, placedAt: placed.order.placedAt, stored };
    });

    await test.step('staff change the price, Discounts, name and Sale Unit, and deactivate it', async () => {
      await repriceProduct(admin, id, '260.00', '300.00');
      await discountApi(admin).end(categoryDiscount);
      await discountApi(admin).update(productDiscount, { value: '12' });
      await updateProduct(admin, await getProduct(admin, id), { name: newName, saleUnit: 'Box of 3 strips', active: false });
      await openStorefront(page, `/products/${id}`, 404);
    });

    await test.step('the guest tracking page keeps what was accepted', async () => {
      await page.goto(guestTrackingRoutes.formPage);
      const answer = await trackOrder(page, order.trackingNumber, order.password);
      await expectTracked(answer, order.stored, order.placedAt);
      await expectTrackedView(page, order.stored, order.placedAt);
      const tracked = trackingUi(page);
      await expect(tracked.line(oldName))
        .toContainText(orderHistoryCopy.lineMeta('Strip of 10 tablets', 2, taka('165.00')));
      await expect(tracked.line(oldName)).toContainText(taka('330.00'));
      await expectTextHolds(tracked.totals, taka('347.25'), 'the accepted total is shown');
      await expectTextHolds(tracked.main, newName, 'the new name is not shown', false);
      await expectTextHolds(tracked.main, 'Box of 3 strips', 'the new Sale Unit is not shown', false);
      expectSame(storedOrderOf(order.trackingNumber), order.stored, 'the stored Order is unchanged');
    });

    await test.step('a Moderator export shows the new catalog state and nothing from the Order', async () => {
      await settledGoto(staff, '/staff/products');
      const list = productList(staff);
      await expect(list.rows.first()).toBeVisible();
      await list.search.fill(mark);
      await list.apply.click();
      await expect(list.rows).toHaveCount(1);
      const exporter = exportDialog(staff);
      await exporter.open.click();
      await exporter.csv.check();
      await expect(exporter.dialog).toContainText(exportCopy.scope(1));
      const { bytes } = await downloadFrom(staff, () => exporter.download.click());
      const parsed = fileRows(bytes, 'csv');
      expect20(parsed);
      expect(parsed.rows.map((row) => row[0])).toEqual([id]);
      expect(asRecords(parsed.header, parsed.rows)[0]).toMatchObject({
        name: newName, saleUnit: 'Box of 3 strips', active: 'false', sellingPrice: '260.00', mrp: '300.00',
      });
      expect(derivedOf(parsed.rows[0])).toEqual(['228.80', 'PRODUCT', 'PERCENTAGE', '12', '31.20']);
      const text = bytes.toString('utf8');
      expect(text.includes(newName), 'the file holds the Product').toBe(true);
      expect(holdsAny(text, [order.trackingNumber, order.password, recipient.recipientName, recipient.mobile,
        recipient.addressLine, user.username, user.email, user.mobile, admin.username, moderator.username]),
      'the file holds no Order or User data').toBe(false);
    });
  } finally {
    await context.close();
  }
});
