import type { Locator, Page } from '@playwright/test';
import { createCategory, expect, tabTo, token, type ApiActor } from './catalogSupport';
import {
  addFromCard, blockSessionStorage, cardCart, cartCopy, cartUi, expectHeaderCount, expectTargets, failQuote,
  horizontalOverflow, isInside, openCart, productCart, quoteResponseWhere, seedCartProduct, storedQuantities,
  watchPageErrors, test, waitForHydration,
} from './cartSupport';
import { cartCheckout } from './checkoutSupport';
import { assertAwayFromDhakaMidnight, discountApi, discountDraft } from './discountSupport';
import { homeOffers, resetOffers } from './homeOffersSupport';
import { copyText, expectTallTargets, hasFocusRing, openSearch, searchResponse, searchUi, typeQuery, word } from './searchSupport';
import { openStorefront, storefront } from './storefrontSupport';

/**
 * Ticket 23 T7 accessibility and compatibility: the card stepper at 320 px, keyboard-only adding on every surface,
 * focus after Add, − and Remove, the card's polite live region, the error alert, focus rings, 44 px targets, the
 * narrow and wide `/cart` layouts, the never-icon-only header link and a browser that blocks `sessionStorage`. The
 * project has no axe helper. Written test-first: fails on the missing Add button or header cart link.
 */
const t7 = (...extra: string[]) => ({ tag: ['@t23', '@t23-T7', '@a11y', ...extra] });

test.beforeEach(() => assertAwayFromDhakaMidnight());

type Surfaces = { home: { id: string; name: string }; listed: { id: string; name: string };
  found: { id: string; name: string }; detail: { id: string; name: string }; categoryId: string; searchWord: string };

/** One Product per surface: a discounted home offer, a category card, a search result and a Product page. */
async function seedSurfaces(admin: ApiActor): Promise<Surfaces> {
  await resetOffers(admin);
  const category = await createCategory(admin, `A11y ${token()}`);
  const home = await seedCartProduct(admin, category.id, `${word()} offer`, '50.00');
  await discountApi(admin).create(discountDraft('PRODUCT', home.id, { kind: 'PERCENTAGE', value: '10' }));
  const listed = await seedCartProduct(admin, category.id, `${word()} listed`, '30.00');
  const searchWord = word();
  const found = await seedCartProduct(admin, category.id, `${searchWord} found`, '40.00');
  const detail = await seedCartProduct(admin, category.id, `${word()} detail`, '20.00');
  return { home, listed, found, detail, categoryId: category.id, searchWord };
}

async function searchFor(page: Page, text: string): Promise<void> {
  const response = searchResponse(page, text);
  await typeQuery(page, text);
  await response;
}

/** Opens each card surface and returns the card of its Product. */
function cardSurfaces(page: Page, s: Surfaces): [string, () => Promise<Locator>, string][] {
  return [
    ['home', async () => { await openStorefront(page, '/'); return homeOffers(page).card(s.home.name); }, s.home.name],
    ['category', async () => {
      await openStorefront(page, `/categories/${s.categoryId}`);
      return storefront(page).card(s.listed.name);
    }, s.listed.name],
    ['search', async () => {
      await openSearch(page, '/search');
      await searchFor(page, s.searchWord);
      return searchUi(page).card(s.found.name);
    }, s.found.name],
  ];
}

test('the card stepper fits a 320 px card with 44×44 targets on home, category and search', t7('@t23-ui'),
  async ({ page, actors }) => {
    const s = await seedSurfaces(await actors('admin'));
    await page.setViewportSize({ width: 320, height: 800 });
    for (const [surface, open, name] of cardSurfaces(page, s)) {
      const card = await open();
      await addFromCard(card, name);
      const controls = cardCart(card, name);
      expect(await horizontalOverflow(page), `${surface}: no horizontal scroll at 320 px`).toBeLessThanOrEqual(0);
      expect(await isInside(controls.stepper, card), `${surface}: the stepper stays inside its card`).toBe(true);
      await expectTargets([controls.decrease, controls.increase]);
    }
  });

test('Add works by keyboard alone on every surface; focus goes to Increase, and back to Add when − removes the line',
  t7('@t23-ui'), async ({ page, actors }) => {
    const s = await seedSurfaces(await actors('admin'));
    for (const [surface, open, name] of cardSurfaces(page, s)) {
      const card = await open();
      const controls = cardCart(card, name);
      await expect(controls.add, `${surface}: the card has an Add button`).toBeVisible();
      await tabTo(page, controls.add);
      expect(await hasFocusRing(controls.add), `${surface}: Add shows the focus ring`).toBe(true);
      await page.keyboard.press('Enter');
      await expect(controls.increase, `${surface}: focus moves to Increase`).toBeFocused();
      expect(await hasFocusRing(controls.increase)).toBe(true);
      await expect.poll(controls.count).toBe(1);
      await expect(controls.live, `${surface}: the card announces the add`).toContainText('Added to cart');
      await expect(card.locator('[role="status"]'), `${surface}: the live region has no status role`).toHaveCount(0);
      await page.keyboard.press('Shift+Tab');
      await expect(controls.decrease).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(controls.add, `${surface}: − at 1 removes the line and returns focus to Add`).toBeFocused();
      await expect(controls.stepper).toHaveCount(0);
    }
    expect(await storedQuantities(page)).toEqual({});

    await openStorefront(page, `/products/${s.detail.id}`);
    const form = productCart(page, s.detail.name);
    await waitForHydration(form.quantity);
    await tabTo(page, form.quantity);
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('2');
    await tabTo(page, form.add);
    expect(await hasFocusRing(form.add)).toBe(true);
    await page.keyboard.press('Enter');
    await expect(form.message(cartCopy.added)).toBeVisible();
    await expect.poll(() => storedQuantities(page)).toEqual({ [s.detail.id]: 2 });
  });

test('focus after Remove goes to the next Remove, else the previous one, else the empty heading', t7('@t23-ui'),
  async ({ page, actors }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Focus ${token()}`);
    const names = [`${word()} one`, `${word()} two`, `${word()} three`];
    for (const [index, name] of names.entries()) await seedCartProduct(admin, category.id, name, `${10 + index}.00`);
    await openStorefront(page, `/categories/${category.id}`);
    for (const name of names) await addFromCard(storefront(page).card(name), name);
    const ui = cartUi(page);
    await openCart(page);
    await expect(ui.lines).toHaveCount(3);
    const [one, two, three] = names;

    await tabTo(page, ui.remove(two));
    expect(await hasFocusRing(ui.remove(two)), 'Remove shows the focus ring').toBe(true);
    await expectTargets([ui.remove(two)]);
    await page.keyboard.press('Enter');
    await expect(ui.remove(three), 'the next line').toBeFocused();
    await page.keyboard.press('Enter');
    await expect(ui.remove(one), 'else the previous line').toBeFocused();
    await page.keyboard.press('Enter');
    await expect(ui.empty, 'else the empty-state heading').toBeFocused();
    await expect(ui.startShopping).toBeVisible();
  });

test('a failed quote is announced as an alert and Try again is reachable with a focus ring', t7('@t23-ui'),
  async ({ page, actors }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Alert ${token()}`);
    const p = await seedCartProduct(admin, category.id, `${word()} alert`, '30.00');
    await openStorefront(page, `/categories/${category.id}`);
    await addFromCard(storefront(page).card(p.name), p.name);
    await failQuote(page, 1);
    const ui = cartUi(page);
    await openCart(page);
    await expect(ui.alert).toHaveText(copyText(cartCopy.quoteFailed));
    await tabTo(page, ui.tryAgain);
    expect(await hasFocusRing(ui.tryAgain)).toBe(true);
    const retried = quoteResponseWhere(page);
    await page.keyboard.press('Enter');
    expect((await retried).status()).toBe(200);
    await expect(ui.alert).toHaveCount(0);
    await expectTallTargets([ui.main]);
    await expectTargets([ui.headerLink]);
  });

test('/cart puts the summary below the lines at 320 px and beside them at 1280 px', t7('@t23-ui', '@cross-23-25'),
  async ({ page, actors }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Layout ${token()}`);
    const a = await seedCartProduct(admin, category.id, `${word()} layout`, '30.00');
    const b = await seedCartProduct(admin, category.id, `${word()} second`, '1150.00', null,
      { saleUnit: 'Box of 50 strips' });
    await openStorefront(page, `/categories/${category.id}`);
    await addFromCard(storefront(page).card(a.name), a.name);
    await addFromCard(storefront(page).card(b.name), b.name);
    const ui = cartUi(page);
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await openCart(page);
      await expect(ui.summary).toContainText(cartCopy.items);
      const last = await ui.lines.last().boundingBox();
      const summary = await ui.summary.boundingBox();
      expect(last && summary, 'measurable lines and summary').toBeTruthy();
      if (width === 320) {
        expect(summary!.y, 'the summary is below the lines').toBeGreaterThanOrEqual(last!.y + last!.height - 1);
        expect(await horizontalOverflow(page), 'no horizontal scroll at 320 px').toBeLessThanOrEqual(0);
      } else {
        expect(summary!.x, 'the summary is beside the lines').toBeGreaterThanOrEqual(last!.x + last!.width - 1);
      }
      await expectTallTargets([ui.main]);
      await expectTargets([ui.remove(a.name), ui.decrease(b.name), ui.increase(b.name)]);
      // Ticket 25 (plan 7.1): the Checkout link is a 44 px target, reachable by Tab, with the amber focus ring.
      const checkout = cartCheckout(page).checkout;
      await expectTargets([checkout]);
      await tabTo(page, checkout);
      expect(await hasFocusRing(checkout), 'amber focus ring on Checkout').toBe(true);
    }
  });

test('the header cart link always shows its "Cart" text and the Account navigation keeps its name', t7(),
  async ({ page }) => {
    const ui = cartUi(page);
    for (const [path, status] of [['/', 200], ['/cart', 200], [`/no-such-page-${word()}`, 404]] as const) {
      await openStorefront(page, path, status);
      await expectHeaderCount(page, 0);
      await expect(ui.headerLink.getByText(cartCopy.headerLink, { exact: true }), `${path}: visible Cart text`)
        .toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Account' }), `${path}: Account navigation`).toBeVisible();
      await tabTo(page, ui.headerLink);
      expect(await hasFocusRing(ui.headerLink), `${path}: the cart link shows the focus ring`).toBe(true);
      await expectTargets([ui.headerLink]);
    }
    // Never icon-only (E2E-17-14, plan §4.6): on a phone the "Cart" text must be laid out, not clipped to 1×1 px.
    await page.setViewportSize({ width: 320, height: 800 });
    await openStorefront(page, '/');
    const label = await ui.headerLink.getByText(cartCopy.headerLink, { exact: true }).boundingBox();
    expect(label?.width ?? 0, 'the Cart text is visible at 320 px').toBeGreaterThan(8);
  });

test('the header cart link is on the Product page and counts lines', t7('@t23-ui'), async ({ page, actors }) => {
  const admin = await actors('admin');
  const category = await createCategory(admin, `Header ${token()}`);
  const p = await seedCartProduct(admin, category.id, `${word()} header`, '30.00');
  await openStorefront(page, `/products/${p.id}`);
  await expectHeaderCount(page, 0);
  const add = productCart(page, p.name).add;
  await expect(add, 'the Product page has an Add to cart button').toBeVisible();
  await waitForHydration(add);
  await add.click();
  await expectHeaderCount(page, 1);
  await expect(cartUi(page).headerLink.getByText(cartCopy.headerLink, { exact: true })).toBeVisible();
});

test('a browser that blocks sessionStorage can still add within the page, without a page error', t7('@compat'),
  async ({ page, actors }) => {
    const admin = await actors('admin');
    const category = await createCategory(admin, `Blocked ${token()}`);
    const p = await seedCartProduct(admin, category.id, `${word()} blocked`, '30.00');
    const errors = watchPageErrors(page);
    await blockSessionStorage(page);
    await openStorefront(page, `/categories/${category.id}`);
    const card = storefront(page).card(p.name);
    await addFromCard(card, p.name);
    await expect(cardCart(card, p.name).live).toContainText('Added to cart');
    await expectHeaderCount(page, 1);
    expect(errors, 'no uncaught page error').toEqual([]);
  });
