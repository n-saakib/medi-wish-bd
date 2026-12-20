// Node environment: the real loaders import `server-only`, which only the server transform can mock. The section is
// rendered to HTML on the server path, as Next renders it, and parsed with jsdom (untyped here) for the assertions.
import { createRequire } from 'node:module';
import { NextIntlClientProvider } from 'next-intl';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import type { PublicCard } from '../src/lib/storefront';
import { HomeOffers } from '../src/storefront/HomeOffers';

const { JSDOM } = createRequire(import.meta.url)('jsdom') as { JSDOM: new (html: string) => { window: Window } };
const offers = vi.hoisted(() => ({ discountedProducts: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('../src/lib/storefront', () => ({ createStorefrontClient: () => offers }));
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

/** An offer on a 100.00 selling price saving `percent` %; `n` (1–9) sets the last id digit. */
const offer = (n: number, name: string, percent = 30, image: PublicCard['image'] = {
  url: '/api/public/product-images/2e7a9c11-5b3d-4f8e-a0c2-9d8e7f6a5b01.jpg', altText: null, width: 800, height: 800,
}): PublicCard => ({
  id: `7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e0${n}`, name, genericName: 'Paracetamol 500 mg', saleUnit: 'Strip of 10 tablets',
  image,
  price: {
    sellingPrice: '100.00', mrp: null, price: `${100 - percent}.00`, saving: `${percent}.00`,
    discount: { targetType: 'PRODUCT', kind: 'PERCENTAGE', value: String(percent) },
  },
});
/** API order that is neither by id, by name nor by saving, so any re-sort changes it. */
const apiOrder = () => [offer(3, 'Zed', 10), offer(1, 'Alpha', 30), offer(2, 'Mid', 20)];

async function renderOffers(): Promise<HTMLElement> {
  const element = await HomeOffers();
  if (!element) throw new Error('Expected the Offers section');
  // React 19's createElement typing requires the provider's children as a prop.
  // eslint-disable-next-line react/no-children-prop
  const html = renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: 'en', messages, children: element }));
  return new JSDOM(`<main>${html}</main>`).window.document.body;
}

beforeEach(() => { offers.discountedProducts.mockReset(); });

describe('HomeOffers', () => {
  // FU-08
  it('renders a labelled Offers region with one shared card per offer in API order', async () => {
    offers.discountedProducts.mockResolvedValue(apiOrder());
    const view = await renderOffers();
    const region = view.querySelector('section[aria-labelledby="home-offers-title"]');
    expect(region?.querySelector('#home-offers-title')?.textContent).toBe('Offers');
    expect(region?.querySelectorAll('article.product-card')).toHaveLength(3);
    expect(Array.from(view.querySelectorAll('article a.name'), (link) => link.textContent)).toEqual(['Zed', 'Alpha', 'Mid']);
    expect(Array.from(view.querySelectorAll('article a.name'), (link) => link.getAttribute('href')))
      .toEqual(apiOrder().map((card) => `/products/${card.id}`));
    expect(offers.discountedProducts).toHaveBeenCalledTimes(1);
  });

  // FU-09
  it('uses the externalized h2 and section id with no See all link and only the Add button of each card', async () => {
    offers.discountedProducts.mockResolvedValue(apiOrder());
    const view = await renderOffers();
    const headings = view.querySelectorAll('h2');
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent).toBe(messages.storefront.offers);
    expect(messages.storefront.offers).toBe('Offers');
    expect(view.querySelector('section')?.id).toBe('offers');
    expect(view.querySelector('.section-title + .product-grid')).not.toBeNull();
    expect(Array.from(view.querySelectorAll('a'), (link) => link.textContent)).not.toContain(messages.storefront.seeAll);
    // Ticket 23: the only buttons are each offer card's Add, in the card order.
    expect(Array.from(view.querySelectorAll('button'), (button) => button.getAttribute('aria-label')))
      .toEqual(apiOrder().map((card) => `Add ${card.name} to cart`));
  });

  // FU-10
  it('renders nothing when there are no offers', async () => {
    offers.discountedProducts.mockResolvedValue([]);
    await expect(HomeOffers()).resolves.toBeNull();
  });

  // FU-11
  it('renders nothing instead of throwing when the offers read fails', async () => {
    offers.discountedProducts.mockRejectedValue(new Error('boom'));
    await expect(HomeOffers()).resolves.toBeNull();
  });

  // FU-12
  it('renders nothing when the offers read resolves to null', async () => {
    offers.discountedProducts.mockResolvedValue(null);
    await expect(HomeOffers()).resolves.toBeNull();
  });

  // FU-13
  it('renders an offer without an image through the shared card placeholder', async () => {
    offers.discountedProducts.mockResolvedValue([offer(1, 'Bare', 30, null)]);
    const view = await renderOffers();
    expect(view.querySelectorAll('article.product-card')).toHaveLength(1);
    expect(Array.from(view.querySelectorAll('article a.name'), (link) => link.textContent)).toEqual(['Bare']);
    expect(view.querySelector('article img')).toBeNull();
    expect(view.querySelector('article .image-placeholder[role="img"]')?.getAttribute('aria-label')).toBe('Bare');
  });
});
