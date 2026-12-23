// Node environment: the real loaders import `server-only`, which only the server transform can mock. Each home section
// is rendered to HTML on the server path, as Next renders it, and parsed with jsdom (untyped here) for the assertions.
import { createRequire } from 'node:module';
import { NextIntlClientProvider } from 'next-intl';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import type { PublicCard } from '../src/lib/storefront';
import { HomeMostSold } from '../src/storefront/HomeMostSold';
import { HomeOffers } from '../src/storefront/HomeOffers';

const { JSDOM } = createRequire(import.meta.url)('jsdom') as { JSDOM: new (html: string) => { window: Window } };
const client = vi.hoisted(() => ({ mostSoldProducts: vi.fn(), discountedProducts: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('../src/lib/storefront', () => ({ createStorefrontClient: () => client }));
vi.mock('next-intl/server', () => ({
  getLocale: async () => 'en',
  getFormatter: async () => ({ number: (value: number) => String(value) }),
  getTranslations: async (namespace: keyof typeof messages) =>
    (key: string) => (messages[namespace] as Record<string, string>)[key] ?? key,
}));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));
vi.mock('next/image', () => ({ default: ({ preload, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { preload?: boolean }) =>
  createElement('img', { ...props, 'data-preload': preload ? 'true' : undefined }) }));

const image: PublicCard['image'] = {
  url: '/api/public/product-images/2e7a9c11-5b3d-4f8e-a0c2-9d8e7f6a5b01.jpg', altText: null, width: 800, height: 800,
};
/** A Most Sold card; `n` (0–99) sets the last two id digits. */
const seller = (n: number, name = `Seller ${n}`): PublicCard => ({
  id: `7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e${String(n).padStart(2, '0')}`, name, genericName: 'Paracetamol 500 mg',
  saleUnit: 'Strip of 10 tablets', image,
  price: { sellingPrice: '100.00', mrp: null, price: '100.00', saving: '0.00', discount: null },
});
/** An offer on a 100.00 selling price saving `percent` %; `n` (1–9) sets the last id digit. */
const offer = (n: number, name: string, percent: number): PublicCard => ({
  id: `7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e0${n}`, name, genericName: 'Paracetamol 500 mg', saleUnit: 'Strip of 10 tablets',
  image,
  price: {
    sellingPrice: '100.00', mrp: null, price: `${100 - percent}.00`, saving: `${percent}.00`,
    discount: { targetType: 'PRODUCT', kind: 'PERCENTAGE', value: String(percent) },
  },
});
/** An element's text with its whitespace collapsed, so the rank may be written with or without a space around its parts. */
const spoken = (element: Element | null | undefined) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
/** API order that is neither by id nor by name, so any re-sort changes it. */
const sellersInApiOrder = () => [seller(3, 'Zed'), seller(1, 'Alpha'), seller(2, 'Mid')];
/** API order that is neither by id, by name nor by saving, so any re-sort changes it. */
const offersInApiOrder = () => [offer(3, 'Zed', 10), offer(1, 'Alpha', 30), offer(2, 'Mid', 20)];

async function render(section: () => Promise<React.ReactElement | null>): Promise<HTMLElement> {
  const element = await section();
  if (!element) throw new Error('Expected a home section');
  // React 19's createElement typing requires the provider's children as a prop.
  // eslint-disable-next-line react/no-children-prop
  const html = renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: 'en', messages, children: element }));
  return new JSDOM(`<main>${html}</main>`).window.document.body;
}
const linkTexts = (view: HTMLElement) => Array.from(view.querySelectorAll('a'), (link) => link.textContent);
const buttonNames = (view: HTMLElement) => Array.from(view.querySelectorAll('button'), (button) => button.getAttribute('aria-label'));
const addButtonsOf = (cards: PublicCard[]) => cards.map((card) => `Add ${card.name} to cart`);

beforeEach(() => {
  client.mostSoldProducts.mockReset();
  client.discountedProducts.mockReset();
});

describe('HomeMostSold (U-49-F3)', () => {
  it('renders a labelled region with the externalized h2 and the muted window, then one card per Product in API order', async () => {
    client.mostSoldProducts.mockResolvedValue(sellersInApiOrder());
    const view = await render(HomeMostSold);
    const region = view.querySelector('section#most-sold');
    expect(region).not.toBeNull();
    const labelledBy = region?.getAttribute('aria-labelledby') ?? '';
    expect(labelledBy).not.toBe('');
    expect(view.querySelector(`#${labelledBy}`)?.tagName).toBe('H2');
    expect(view.querySelector(`#${labelledBy}`)?.textContent).toBe('Most Sold');
    expect(messages.storefront.mostSold).toBe('Most Sold');
    expect(messages.storefront.mostSoldWindow).toBe('Last 30 days');
    expect(region?.querySelector('.section-title')?.textContent).toContain('Last 30 days');
    expect(view.querySelectorAll('h2')).toHaveLength(1);
    expect(region?.querySelector('.section-title + .product-grid')).not.toBeNull();
    expect(Array.from(view.querySelectorAll('article a.name'), (link) => link.textContent)).toEqual(['Zed', 'Alpha', 'Mid']);
    expect(Array.from(view.querySelectorAll('article a.name'), (link) => link.getAttribute('href')))
      .toEqual(sellersInApiOrder().map((card) => `/products/${card.id}`));
    expect(linkTexts(view)).not.toContain(messages.storefront.seeAll);
    expect(client.mostSoldProducts).toHaveBeenCalledTimes(1);
    // Each card carries its rank in API order, spoken as "Rank #n" with "Rank" for screen readers only.
    const cards = Array.from(view.querySelectorAll('article.product-card'));
    expect(cards).toHaveLength(3);
    expect(cards.map((card) => spoken(card.querySelector('.rank')))).toEqual(['Rank #1', 'Rank #2', 'Rank #3']);
    expect(cards.map((card) => card.querySelector('.rank .sr-only')?.textContent?.trim())).toEqual(['Rank', 'Rank', 'Rank']);
    expect(messages.storefront.rankLabel).toBe('Rank');

    const ten = Array.from({ length: 10 }, (_, index) => seller(index + 1));
    client.mostSoldProducts.mockResolvedValue(ten);
    const full = await render(HomeMostSold);
    expect(full.querySelectorAll('article.product-card')).toHaveLength(10);
    expect(Array.from(full.querySelectorAll('.rank'), spoken)[9]).toBe('Rank #10');
    expect(linkTexts(full)).not.toContain(messages.storefront.seeAll);
    expect(buttonNames(full)).toEqual(addButtonsOf(ten));
  });

  it('renders nothing when there are no sales', async () => {
    client.mostSoldProducts.mockResolvedValue([]);
    await expect(HomeMostSold()).resolves.toBeNull();
  });

  it('renders nothing instead of throwing when the read fails', async () => {
    client.mostSoldProducts.mockRejectedValue(new Error('boom'));
    await expect(HomeMostSold()).resolves.toBeNull();
  });
});

describe('HomeOffers', () => {
  // FU-08, FU-09
  it('renders a labelled Offers region with one shared card per offer in API order', async () => {
    client.discountedProducts.mockResolvedValue(offersInApiOrder());
    const view = await render(HomeOffers);
    const region = view.querySelector('section[aria-labelledby="home-offers-title"]');
    expect(region?.id).toBe('offers');
    expect(region?.querySelector('#home-offers-title')?.textContent).toBe('Offers');
    const headings = view.querySelectorAll('h2');
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent).toBe(messages.storefront.offers);
    expect(messages.storefront.offers).toBe('Offers');
    expect(view.querySelector('.section-title + .product-grid')).not.toBeNull();
    expect(region?.querySelectorAll('article.product-card')).toHaveLength(3);
    expect(Array.from(view.querySelectorAll('article a.name'), (link) => link.textContent)).toEqual(['Zed', 'Alpha', 'Mid']);
    expect(Array.from(view.querySelectorAll('article a.name'), (link) => link.getAttribute('href')))
      .toEqual(offersInApiOrder().map((card) => `/products/${card.id}`));
    expect(linkTexts(view)).not.toContain(messages.storefront.seeAll);
    // Ticket 23: the only buttons are each offer card's Add, in the card order.
    expect(buttonNames(view)).toEqual(addButtonsOf(offersInApiOrder()));
    expect(client.discountedProducts).toHaveBeenCalledTimes(1);
  });

  // FU-10
  it('renders nothing when there are no offers', async () => {
    client.discountedProducts.mockResolvedValue([]);
    await expect(HomeOffers()).resolves.toBeNull();
  });

  // FU-11
  it('renders nothing instead of throwing when the offers read fails', async () => {
    client.discountedProducts.mockRejectedValue(new Error('boom'));
    await expect(HomeOffers()).resolves.toBeNull();
  });
});
