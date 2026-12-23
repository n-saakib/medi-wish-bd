import { expect, type APIRequestContext, type APIResponse, type Locator, type Page } from '@playwright/test';
import { bumpCatalogVersion } from './catalogCacheSupport';
import { activeProduct, medicineDraft, type ApiActor, type Product } from './catalogSupport';
import { allDiscounts, assertAwayFromDhakaMidnight, discountApi } from './discountSupport';
import { expectPublicCard, expectPublicJson, paisa, type PublicCard, type PublicPriceView } from './storefrontSupport';

/**
 * Ticket 18 (homepage Offers) end-to-end helpers: the test-owned contract of `GET /api/discounted-products`, a reset to
 * zero active Discounts through the Admin API, Offers locators and card facts. No price calculator: specs hold expected prices as literals. Not a spec.
 */

export const offersPath = '/api/discounted-products';
/** U-1: at most five cards. */
const offersLimit = 5;
const offersHeading = 'Offers';
type DiscountedProducts = { items: PublicCard[] };

/** Negative when `a` saves the bigger share of its selling price (D-5); exact integer cross-multiplication. */
export function savingCompare(a: PublicPriceView, b: PublicPriceView): number {
  const left = paisa(b.saving) * paisa(a.sellingPrice);
  const right = paisa(a.saving) * paisa(b.sellingPrice);
  return left < right ? -1 : left > right ? 1 : 0;
}

/** U-2 without the id key: every neighbour pair by saving share, then by lower-case name (equal names count as ordered). */
export function inOffersOrder(items: PublicCard[]): boolean {
  return items.every((item, index) => {
    if (index === 0) return true;
    const previous = items[index - 1];
    const share = savingCompare(previous.price, item.price);
    return share < 0 || (share === 0 && previous.name.toLowerCase() <= item.name.toLowerCase());
  });
}

/** The raw offers read, without assertions; `suffix` is appended to the path (query strings). */
export function offersRead(http: APIRequestContext, suffix = '', headers: Record<string, string> = {}): Promise<APIResponse> {
  return http.get(offersPath + suffix, { headers });
}

/** A validated offers read: public headers, `{items}` only, at most five public cards, all discounted, unique, in order. */
export async function discountedProducts(http: APIRequestContext): Promise<PublicCard[]> {
  const body = await expectPublicJson<DiscountedProducts>(await offersRead(http));
  expect(Object.keys(body)).toEqual(['items']);
  expect(Array.isArray(body.items)).toBe(true);
  expect(body.items.length).toBeLessThanOrEqual(offersLimit);
  body.items.forEach(expectPublicCard);
  for (const item of body.items) expect(item.price.discount, `a discount on ${item.id}`).not.toBeNull();
  expect(new Set(body.items.map((item) => item.id)).size).toBe(body.items.length);
  expect(inOffersOrder(body.items), 'offers in saving-share, then name order').toBe(true);
  return body.items;
}

/**
 * Starts a test from zero active offers: ends every date-active Discount through the Admin API (the real "End now"),
 * then always bumps the catalog version (`bumpCatalogVersion`, SQL; a no-op before Ticket 20's table exists) so no
 * store page keeps offers cached from before the reset. Does not read the offers route, so it works before the
 * feature exists.
 */
export async function resetOffers(admin: ApiActor): Promise<void> {
  assertAwayFromDhakaMidnight();
  for (const discount of await allDiscounts(admin, 'ACTIVE')) await discountApi(admin).end(discount);
  expect((await discountApi(admin).list('ACTIVE', 0, 1)).counts.active, 'no active Discount after the reset').toBe(0);
  // Always, not only when a Discount was ended: earlier SQL writes by other specs may have changed
  // offers without a bump. A no-op before the `catalog_version` table exists (Ticket 20).
  bumpCatalogVersion();
}

/** An active, priced Medicine (generic `Paracetamol`, Sale Unit `Strip of 10 tablets`) named `name`. */
export function offerProduct(admin: ApiActor, categoryId: string, name: string, sellingPrice: string,
                             mrp: string | null = null): Promise<Product> {
  return activeProduct(admin, medicineDraft(categoryId, { name }), sellingPrice, mrp);
}

/** The homepage Offers section (contract: `section#offers` named by its "Offers" h2). */
export function homeOffers(page: Page) {
  const section = page.locator('main section#offers');
  const cards = section.getByRole('article');
  return {
    section,
    region: page.getByRole('main').getByRole('region', { name: offersHeading, exact: true }),
    heading: section.getByRole('heading', { level: 2, name: offersHeading, exact: true }),
    cards,
    card: (name: string) => cards.filter({ has: page.getByRole('link', { name, exact: true }) }),
    nameLinks: section.locator('article a.name'),
    imageLinks: section.locator('article a.product-card-image-link'),
  };
}

/** What a Customer reads on one product card; `null` where the element is absent. */
export type CardFacts = {
  name: string; href: string; generic: string | null; unit: string; price: string; was: string | null;
  badge: string | null; mrp: string | null;
};

/** The facts of one card (home or category page); whitespace collapsed, the struck price without its sr-only prefix. */
export function cardFacts(card: Locator): Promise<CardFacts> {
  return card.evaluate((article) => {
    const text = (selector: string) => {
      const element = article.querySelector(selector);
      return element ? (element.textContent ?? '').replace(/\s+/g, ' ').trim() : null;
    };
    return {
      name: text('a.name') ?? '',
      href: article.querySelector('a.name')?.getAttribute('href') ?? '',
      generic: text('.generic'),
      unit: text('.unit') ?? '',
      price: text('.price') ?? '',
      was: /৳[\d,.]+$/.exec(text('s.price-was') ?? '')?.[0] ?? null,
      badge: text('.badge-sale'),
      mrp: text('.mrp-label'),
    };
  });
}

/** Exactly `expected.length` Offers cards with these facts, in DOM order. */
export async function expectOffers(page: Page, expected: CardFacts[]): Promise<void> {
  const { cards } = homeOffers(page);
  await expect(cards).toHaveCount(expected.length);
  const facts: CardFacts[] = [];
  for (let index = 0; index < expected.length; index += 1) facts.push(await cardFacts(cards.nth(index)));
  expect(facts).toEqual(expected);
}
